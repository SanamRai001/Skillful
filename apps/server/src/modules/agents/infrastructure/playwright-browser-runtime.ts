import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { type Browser, type BrowserContext, chromium, type Page } from 'playwright-core';
import { err, ok, type Result } from '../../../shared-kernel/index.ts';
import type { AgentEventBus, BrowserRuntime } from '../application/ports.ts';
import {
  type AgentsError,
  actionFailed,
  browserNotFound,
  runtimeUnavailable,
  sessionLimitReached,
} from '../domain/errors.ts';
import type {
  BrowserActionInput,
  BrowserActionLogEntry,
  BrowserConsoleEntry,
  BrowserElementSummary,
  BrowserPageSnapshot,
  BrowserSessionDetail,
  BrowserSessionSummary,
  BrowserStatus,
  BrowserViewport,
} from '../domain/runtime-types.ts';

const MAX_BROWSERS = 5;
const MAX_CONSOLE_LOGS = 200;
const MAX_PAGE_ERRORS = 50;
const MAX_ACTION_HISTORY = 100;
const DEFAULT_VIEWPORT: BrowserViewport = { width: 1280, height: 800 };
const DEFAULT_ACTION_TIMEOUT_MS = 10_000;

type InternalBrowserSession = {
  id: string;
  name: string;
  profileSlug: string | null;
  context: BrowserContext;
  page: Page;
  url: string;
  title: string;
  viewport: BrowserViewport;
  status: BrowserStatus;
  lastScreenshotBase64: string | null;
  screenshotSeq: number;
  consoleLogs: BrowserConsoleEntry[];
  nextConsoleId: number;
  pageErrors: string[];
  actionHistory: BrowserActionLogEntry[];
  nextActionId: number;
  textExcerpt: string;
  elements: BrowserElementSummary[];
  createdAt: string;
  lastActivityAt: string;
};

type ExtractedDom = {
  text: string;
  elements: BrowserElementSummary[];
};

function scanMsPlaywrightDir(baseDir: string): string | null {
  if (!existsSync(baseDir)) return null;
  const direct = join(baseDir, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
  if (existsSync(direct)) return direct;
  try {
    const entries = readdirSync(baseDir);
    for (const entry of entries) {
      if (entry.startsWith('chromium_headless_shell-')) {
        const candidate = join(
          baseDir,
          entry,
          'chrome-headless-shell-linux64',
          'chrome-headless-shell',
        );
        if (existsSync(candidate)) return candidate;
      }
      if (entry.startsWith('chromium-')) {
        const candidate = join(baseDir, entry, 'chrome-linux64', 'chrome');
        if (existsSync(candidate)) return candidate;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/** Finds an installed Chromium / chrome-headless-shell executable on the local machine. */
export function detectChromiumExecutable(): string | null {
  const fromEnv = process.env['PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH']?.trim();
  if (fromEnv && existsSync(fromEnv)) return fromEnv;

  const defaultPath = chromium.executablePath();
  if (defaultPath && existsSync(defaultPath)) return defaultPath;

  const msRoots = ['/ms-playwright', `${process.env['HOME'] ?? '/root'}/.cache/ms-playwright`];
  for (const root of msRoots) {
    const found = scanMsPlaywrightDir(root);
    if (found) return found;
  }

  const systemCandidates = [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
  ];
  for (const candidate of systemCandidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function isExtractedDom(value: unknown): value is ExtractedDom {
  return (
    typeof value === 'object' &&
    value !== null &&
    'text' in value &&
    typeof value.text === 'string' &&
    'elements' in value &&
    Array.isArray(value.elements)
  );
}

/**
 * Full headless browser automation runtime powered by `playwright-core`.
 * Launches Chromium lazily on first session and isolates each session in its own BrowserContext.
 */
export class PlaywrightBrowserRuntime implements BrowserRuntime {
  private readonly sessions = new Map<string, InternalBrowserSession>();
  private readonly events: AgentEventBus;
  private browser: Browser | null = null;
  private launchPromise: Promise<Browser> | null = null;
  private sessionCounter = 0;

  constructor(opts: { events: AgentEventBus }) {
    this.events = opts.events;
  }

  isAvailable(): boolean {
    return detectChromiumExecutable() !== null;
  }

  private async ensureBrowser(): Promise<Result<Browser, AgentsError>> {
    if (this.browser?.isConnected()) return ok(this.browser);
    const executablePath = detectChromiumExecutable();
    if (!executablePath) {
      return err(
        runtimeUnavailable(
          'No Chromium binary found. Install Playwright Chromium or set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH.',
        ),
      );
    }
    try {
      this.launchPromise ??= chromium.launch({
        executablePath,
        headless: true,
        args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
      });
      this.browser = await this.launchPromise;
      this.browser.once('disconnected', () => {
        this.browser = null;
        this.launchPromise = null;
      });
      return ok(this.browser);
    } catch (error) {
      this.launchPromise = null;
      const msg = error instanceof Error ? error.message : 'failed to launch Chromium';
      return err(runtimeUnavailable(`Could not launch Chromium: ${msg}`));
    }
  }

  private summarize(s: InternalBrowserSession): BrowserSessionSummary {
    return {
      id: s.id,
      name: s.name,
      profileSlug: s.profileSlug,
      url: s.url,
      title: s.title,
      viewport: { ...s.viewport },
      status: s.status,
      screenshotSeq: s.screenshotSeq,
      actionCount: s.actionHistory.length,
      consoleCount: s.consoleLogs.length,
      errorCount: s.pageErrors.length,
      createdAt: s.createdAt,
      lastActivityAt: s.lastActivityAt,
    };
  }

  private detail(s: InternalBrowserSession): BrowserSessionDetail {
    return {
      ...this.summarize(s),
      lastScreenshotBase64: s.lastScreenshotBase64,
      consoleLogs: s.consoleLogs.map((c) => ({ ...c })),
      pageErrors: [...s.pageErrors],
      actionHistory: s.actionHistory.map((a) => ({ ...a })),
      textExcerpt: s.textExcerpt,
      elements: s.elements.map((e) => ({ ...e })),
    };
  }

  private emitUpdated(id: string): void {
    this.events.emit({ type: 'browser_updated', id, timestamp: new Date().toISOString() });
  }

  private recordAction(
    session: InternalBrowserSession,
    action: string,
    target: string,
    okFlag: boolean,
    detail: string,
    startedMs: number,
  ): void {
    session.nextActionId += 1;
    const now = new Date().toISOString();
    session.actionHistory.push({
      id: session.nextActionId,
      action,
      target: target.slice(0, 200),
      ok: okFlag,
      detail: detail.slice(0, 400),
      durationMs: Math.max(0, Math.round(performance.now() - startedMs)),
      timestamp: now,
    });
    if (session.actionHistory.length > MAX_ACTION_HISTORY) {
      session.actionHistory.splice(0, session.actionHistory.length - MAX_ACTION_HISTORY);
    }
    session.lastActivityAt = now;
  }

  private async refreshSessionState(
    session: InternalBrowserSession,
    fullPage = false,
  ): Promise<void> {
    try {
      session.url = session.page.url();
      session.title = await session.page.title();
    } catch {
      // Keep prior metadata if page navigated mid-read.
    }

    try {
      const dom: unknown = await session.page.evaluate(`(() => {
        const text = (document.body?.innerText ?? '').replace(/\\s+/g, ' ').trim().slice(0, 12000);
        const nodes = document.querySelectorAll(
          'a[href], button, input, textarea, select, [role="button"], [role="link"]'
        );
        const elements = [];
        for (const el of nodes) {
          if (elements.length >= 60) break;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) continue;
          const tag = el.tagName.toLowerCase();
          const id = el.getAttribute('id');
          const testId = el.getAttribute('data-testid');
          const name = el.getAttribute('name');
          const ariaLabel = el.getAttribute('aria-label');
          let selector = tag;
          if (id) selector = '#' + CSS.escape(id);
          else if (testId) selector = '[data-testid="' + testId.replace(/"/g, '\\\\"') + '"]';
          else if (name) selector = tag + '[name="' + name.replace(/"/g, '\\\\"') + '"]';
          else if (ariaLabel) selector = tag + '[aria-label="' + ariaLabel.replace(/"/g, '\\\\"') + '"]';
          const labelText = (
            el.innerText ||
            ariaLabel ||
            el.getAttribute('placeholder') ||
            el.getAttribute('value') ||
            ''
          ).replace(/\\s+/g, ' ').trim().slice(0, 120);
          elements.push({
            tag,
            role: el.getAttribute('role') ?? tag,
            text: labelText,
            selector,
            href: el.getAttribute('href'),
          });
        }
        return { text, elements };
      })()`);
      if (isExtractedDom(dom)) {
        session.textExcerpt = dom.text;
        session.elements = dom.elements;
      }
    } catch {
      // Page may be blank or navigating.
    }

    try {
      const buf = await session.page.screenshot({ type: 'png', fullPage });
      session.lastScreenshotBase64 = buf.toString('base64');
      session.screenshotSeq += 1;
    } catch {
      // Screenshot can fail if page closed concurrently.
    }
    session.lastActivityAt = new Date().toISOString();
  }

  listBrowsers(): BrowserSessionSummary[] {
    return [...this.sessions.values()]
      .toSorted((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))
      .map((s) => this.summarize(s));
  }

  getBrowser(id: string): BrowserSessionDetail | null {
    const found = this.sessions.get(id);
    return found ? this.detail(found) : null;
  }

  async createBrowser(opts: {
    name?: string | undefined;
    url?: string | undefined;
    profileSlug?: string | null | undefined;
    viewport?: BrowserViewport | undefined;
  }): Promise<Result<BrowserSessionDetail, AgentsError>> {
    if (this.sessions.size >= MAX_BROWSERS) {
      return err(sessionLimitReached('browser', MAX_BROWSERS));
    }
    const launched = await this.ensureBrowser();
    if (!launched.ok) return launched;

    const viewport = opts.viewport ?? DEFAULT_VIEWPORT;
    const context = await launched.value.newContext({ viewport });
    const page = await context.newPage();

    this.sessionCounter += 1;
    const now = new Date().toISOString();
    const id = `brw_${randomBytes(4).toString('hex')}`;
    const session: InternalBrowserSession = {
      id,
      name: opts.name?.trim() || `Browser ${this.sessionCounter}`,
      profileSlug: opts.profileSlug ?? null,
      context,
      page,
      url: 'about:blank',
      title: 'New Tab',
      viewport,
      status: 'ready',
      lastScreenshotBase64: null,
      screenshotSeq: 0,
      consoleLogs: [],
      nextConsoleId: 0,
      pageErrors: [],
      actionHistory: [],
      nextActionId: 0,
      textExcerpt: '',
      elements: [],
      createdAt: now,
      lastActivityAt: now,
    };

    page.on('console', (msg) => {
      session.nextConsoleId += 1;
      session.consoleLogs.push({
        id: session.nextConsoleId,
        level: msg.type(),
        text: msg.text().slice(0, 2000),
        timestamp: new Date().toISOString(),
      });
      if (session.consoleLogs.length > MAX_CONSOLE_LOGS) {
        session.consoleLogs.splice(0, session.consoleLogs.length - MAX_CONSOLE_LOGS);
      }
      this.emitUpdated(id);
    });

    page.on('pageerror', (error) => {
      session.pageErrors.push(error.message.slice(0, 2000));
      if (session.pageErrors.length > MAX_PAGE_ERRORS) {
        session.pageErrors.splice(0, session.pageErrors.length - MAX_PAGE_ERRORS);
      }
      this.emitUpdated(id);
    });

    this.sessions.set(id, session);

    if (opts.url) {
      const nav = await this.navigate(id, { url: opts.url, waitUntil: 'domcontentloaded' });
      if (!nav.ok) {
        await this.refreshSessionState(session);
        this.emitUpdated(id);
        return nav;
      }
      return nav;
    }

    await this.refreshSessionState(session);
    this.emitUpdated(id);
    return ok(this.detail(session));
  }

  async navigate(
    id: string,
    opts: { url: string; waitUntil?: 'load' | 'domcontentloaded' | 'networkidle' | undefined },
  ): Promise<Result<BrowserSessionDetail, AgentsError>> {
    const session = this.sessions.get(id);
    if (!session || session.status === 'closed') return err(browserNotFound(id));

    const startedMs = performance.now();
    session.status = 'busy';
    this.emitUpdated(id);
    try {
      await session.page.goto(opts.url, {
        waitUntil: opts.waitUntil ?? 'domcontentloaded',
        timeout: 20_000,
      });
      await this.refreshSessionState(session);
      this.recordAction(session, 'navigate', opts.url, true, session.title || session.url, startedMs);
      session.status = 'ready';
      this.emitUpdated(id);
      return ok(this.detail(session));
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'navigation failed';
      await this.refreshSessionState(session);
      this.recordAction(session, 'navigate', opts.url, false, msg, startedMs);
      session.status = 'ready';
      this.emitUpdated(id);
      return err(actionFailed(msg));
    }
  }

  async performAction(
    id: string,
    input: BrowserActionInput,
  ): Promise<Result<{ session: BrowserSessionDetail; result?: unknown }, AgentsError>> {
    const session = this.sessions.get(id);
    if (!session || session.status === 'closed') return err(browserNotFound(id));

    const timeout = input.timeoutMs ?? DEFAULT_ACTION_TIMEOUT_MS;
    const startedMs = performance.now();
    const target = input.selector ?? input.text ?? input.key ?? input.expression ?? input.action;
    session.status = 'busy';
    this.emitUpdated(id);

    try {
      let evalResult: unknown;
      switch (input.action) {
        case 'click': {
          if (input.selector) {
            await session.page.locator(input.selector).first().click({ timeout });
          } else if (input.text) {
            await session.page.getByText(input.text, { exact: false }).first().click({ timeout });
          } else {
            throw new Error('click requires selector or text');
          }
          break;
        }
        case 'fill': {
          if (!input.selector) throw new Error('fill requires selector');
          await session.page.locator(input.selector).first().fill(input.value ?? '', { timeout });
          break;
        }
        case 'type': {
          if (input.selector) {
            await session.page
              .locator(input.selector)
              .first()
              .pressSequentially(input.value ?? input.text ?? '', { timeout });
          } else {
            await session.page.keyboard.type(input.value ?? input.text ?? '');
          }
          break;
        }
        case 'press': {
          const key = input.key?.trim();
          if (!key) throw new Error('press requires key');
          if (input.selector) {
            await session.page.locator(input.selector).first().press(key, { timeout });
          } else {
            await session.page.keyboard.press(key);
          }
          break;
        }
        case 'scroll': {
          const deltaY = input.deltaY ?? 500;
          await session.page.mouse.wheel(0, deltaY);
          break;
        }
        case 'wait': {
          if (input.selector) {
            await session.page.locator(input.selector).first().waitFor({ timeout });
          } else {
            await session.page.waitForTimeout(Math.min(timeout, 5000));
          }
          break;
        }
        case 'back': {
          await session.page.goBack({ timeout, waitUntil: 'domcontentloaded' });
          break;
        }
        case 'reload': {
          await session.page.reload({ timeout, waitUntil: 'domcontentloaded' });
          break;
        }
        case 'evaluate': {
          const expr = input.expression?.trim();
          if (!expr) throw new Error('evaluate requires expression');
          evalResult = await session.page.evaluate(expr);
          break;
        }
      }

      await this.refreshSessionState(session);
      this.recordAction(session, input.action, target, true, session.url, startedMs);
      session.status = 'ready';
      this.emitUpdated(id);
      return ok({
        session: this.detail(session),
        ...(evalResult !== undefined ? { result: evalResult } : {}),
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'browser action failed';
      await this.refreshSessionState(session);
      this.recordAction(session, input.action, target, false, msg, startedMs);
      session.status = 'ready';
      this.emitUpdated(id);
      return err(actionFailed(msg));
    }
  }

  async readPage(id: string): Promise<Result<BrowserPageSnapshot, AgentsError>> {
    const session = this.sessions.get(id);
    if (!session || session.status === 'closed') return err(browserNotFound(id));
    await this.refreshSessionState(session);
    this.emitUpdated(id);
    return ok({
      url: session.url,
      title: session.title,
      text: session.textExcerpt,
      elements: session.elements.map((e) => ({ ...e })),
      consoleLogs: session.consoleLogs.map((c) => ({ ...c })),
      pageErrors: [...session.pageErrors],
    });
  }

  async screenshot(
    id: string,
    opts?: { fullPage?: boolean | undefined },
  ): Promise<Result<{ session: BrowserSessionDetail; base64: string }, AgentsError>> {
    const session = this.sessions.get(id);
    if (!session || session.status === 'closed') return err(browserNotFound(id));
    await this.refreshSessionState(session, opts?.fullPage === true);
    this.emitUpdated(id);
    if (!session.lastScreenshotBase64) {
      return err(actionFailed('could not capture screenshot'));
    }
    return ok({ session: this.detail(session), base64: session.lastScreenshotBase64 });
  }

  async closeBrowser(id: string): Promise<Result<void, AgentsError>> {
    const session = this.sessions.get(id);
    if (!session) return err(browserNotFound(id));
    session.status = 'closed';
    this.sessions.delete(id);
    try {
      await session.context.close();
    } catch {
      // Context already closed.
    }
    this.events.emit({ type: 'browser_closed', id, timestamp: new Date().toISOString() });
    return ok(undefined);
  }

  async closeAll(): Promise<void> {
    const contexts = [...this.sessions.values()].map((s) => {
      s.status = 'closed';
      return s.context.close().catch(() => undefined);
    });
    this.sessions.clear();
    await Promise.all(contexts);
    if (this.browser) {
      const b = this.browser;
      this.browser = null;
      this.launchPromise = null;
      await b.close().catch(() => undefined);
    }
  }
}
