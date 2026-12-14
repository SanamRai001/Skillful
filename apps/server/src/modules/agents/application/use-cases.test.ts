import { describe, expect, it } from 'vite-plus/test';
import { err, ok } from '../../../shared-kernel/index.ts';
import type { AgentProfile } from '../domain/agent-profile.ts';
import {
  actionFailed,
  browserNotFound,
  processNotFound,
  runtimeUnavailable,
  sessionLimitReached,
  terminalNotFound,
} from '../domain/errors.ts';
import type {
  AgentEvent,
  BackgroundProcessDetail,
  BrowserSessionDetail,
  TerminalSessionDetail,
} from '../domain/runtime-types.ts';
import type {
  AgentEventBus,
  AgentProfileRepository,
  AgentsDeps,
  BrowserRuntime,
  TerminalRuntime,
} from './ports.ts';
import {
  captureBrowserScreenshot,
  clearTerminalOutput,
  closeBrowserSession,
  closeTerminalSession,
  createAgentProfile,
  createTerminalSession,
  deleteAgentProfile,
  execTerminalCommand,
  getAgentProfile,
  getBackgroundProcess,
  getBrowserSession,
  getTerminal,
  getWorkspaceSnapshot,
  listAgentProfiles,
  listBackgroundProcesses,
  listBrowserSessions,
  listTerminals,
  navigateBrowserSession,
  openBrowserSession,
  readBrowserPage,
  removeBackgroundProcess,
  restartBackgroundProcess,
  runBrowserAction,
  startBackgroundProcess,
  stopBackgroundProcess,
  updateAgentProfile,
} from './use-cases.ts';

function makeFakeDeps() {
  const now = new Date('2026-06-01T12:00:00.000Z');
  const profilesMap = new Map<string, AgentProfile>();
  const emitted: AgentEvent[] = [];
  const terminalsMap = new Map<string, TerminalSessionDetail>();
  const processesMap = new Map<string, BackgroundProcessDetail>();
  const browsersMap = new Map<string, BrowserSessionDetail>();

  const profiles: AgentProfileRepository = {
    list: async () => [...profilesMap.values()],
    findBySlug: async (slug) => profilesMap.get(slug) ?? null,
    save: async (p) => {
      profilesMap.set(p.slug, p);
    },
    delete: async (slug) => profilesMap.delete(slug),
  };

  const events: AgentEventBus = {
    emit: (e) => emitted.push(e),
    subscribe: () => () => undefined,
  };

  const terminals: TerminalRuntime = {
    workspaceRoot: '/workspace',
    listTerminals: () => [...terminalsMap.values()],
    getTerminal: (id) => terminalsMap.get(id) ?? null,
    createTerminal: async ({ name, cwd, profileSlug }) => {
      const detail: TerminalSessionDetail = {
        id: `term_${terminalsMap.size + 1}`,
        name: name ?? 'Shell 1',
        profileSlug: profileSlug ?? null,
        cwd: cwd ?? '.',
        status: 'idle',
        entryCount: 0,
        lastCommand: null,
        lastExitCode: null,
        createdAt: now.toISOString(),
        lastActivityAt: now.toISOString(),
        entries: [],
      };
      terminalsMap.set(detail.id, detail);
      return ok(detail);
    },
    execCommand: async (id, { command }) => {
      const found = terminalsMap.get(id);
      if (!found) return err(terminalNotFound(id));
      const entry = {
        id: 'e1',
        command,
        cwd: found.cwd,
        stdout: 'ok\n',
        stderr: '',
        exitCode: 0,
        timedOut: false,
        durationMs: 12,
        startedAt: now.toISOString(),
        completedAt: now.toISOString(),
      };
      found.entries.push(entry);
      return ok({ sessionId: id, cwd: found.cwd, entry });
    },
    clearTerminal: (id) => {
      const found = terminalsMap.get(id);
      if (!found) return err(terminalNotFound(id));
      found.entries = [];
      return ok(found);
    },
    closeTerminal: async (id) => {
      if (!terminalsMap.delete(id)) return err(terminalNotFound(id));
      return ok(undefined);
    },
    listProcesses: () => [...processesMap.values()],
    getProcess: (id) => processesMap.get(id) ?? null,
    startProcess: async ({ name, command, cwd, profileSlug }) => {
      const proc: BackgroundProcessDetail = {
        id: `proc_${processesMap.size + 1}`,
        name,
        profileSlug: profileSlug ?? null,
        command,
        cwd: cwd ?? '.',
        pid: 1234,
        status: 'running',
        exitCode: null,
        logCount: 0,
        startedAt: now.toISOString(),
        endedAt: null,
        logs: [],
      };
      processesMap.set(proc.id, proc);
      return ok(proc);
    },
    stopProcess: async (id) => {
      const found = processesMap.get(id);
      if (!found) return err(processNotFound(id));
      found.status = 'stopped';
      return ok(found);
    },
    restartProcess: async (id) => {
      const found = processesMap.get(id);
      if (!found) return err(processNotFound(id));
      found.status = 'running';
      return ok(found);
    },
    removeProcess: async (id) => {
      if (!processesMap.delete(id)) return err(processNotFound(id));
      return ok(undefined);
    },
    closeAll: async () => undefined,
  };

  const browsers: BrowserRuntime = {
    isAvailable: () => true,
    listBrowsers: () => [...browsersMap.values()],
    getBrowser: (id) => browsersMap.get(id) ?? null,
    createBrowser: async ({ name, url, profileSlug, viewport }) => {
      const detail: BrowserSessionDetail = {
        id: `brw_${browsersMap.size + 1}`,
        name: name ?? 'Browser 1',
        profileSlug: profileSlug ?? null,
        url: url ?? 'about:blank',
        title: 'Test Page',
        viewport: viewport ?? { width: 1280, height: 800 },
        status: 'ready',
        screenshotSeq: 1,
        actionCount: 0,
        consoleCount: 0,
        errorCount: 0,
        createdAt: now.toISOString(),
        lastActivityAt: now.toISOString(),
        lastScreenshotBase64: 'AAAA',
        consoleLogs: [],
        pageErrors: [],
        actionHistory: [],
        textExcerpt: 'hello',
        elements: [],
      };
      browsersMap.set(detail.id, detail);
      return ok(detail);
    },
    navigate: async (id, { url }) => {
      const found = browsersMap.get(id);
      if (!found) return err(browserNotFound(id));
      found.url = url;
      return ok(found);
    },
    performAction: async (id) => {
      const found = browsersMap.get(id);
      if (!found) return err(browserNotFound(id));
      return ok({ session: found, result: 'clicked' });
    },
    readPage: async (id) => {
      const found = browsersMap.get(id);
      if (!found) return err(browserNotFound(id));
      return ok({
        url: found.url,
        title: found.title,
        text: found.textExcerpt,
        elements: [],
        consoleLogs: [],
        pageErrors: [],
      });
    },
    screenshot: async (id) => {
      const found = browsersMap.get(id);
      if (!found) return err(browserNotFound(id));
      return ok({ session: found, base64: 'AAAA' });
    },
    closeBrowser: async (id) => {
      if (!browsersMap.delete(id)) return err(browserNotFound(id));
      return ok(undefined);
    },
    closeAll: async () => undefined,
  };

  const deps: AgentsDeps = {
    profiles,
    terminals,
    browsers,
    events,
    clock: { now: () => now },
  };
  return { deps, emitted };
}

describe('agents application use cases', () => {
  it('creates, updates, lists, gets, and deletes agent profiles', async () => {
    const { deps, emitted } = makeFakeDeps();
    const base = {
      slug: 'builder',
      name: 'Builder',
      description: 'Dev agent',
      workspacePath: 'apps/web',
      capabilities: { terminal: true, processes: true, browser: true },
      defaultTimeoutSec: 30,
      skills: ['code-review'],
      subagents: [],
    };

    const created = await createAgentProfile(deps, base);
    expect(created.ok).toBe(true);
    expect(await listAgentProfiles(deps)).toHaveLength(1);
    expect((await getAgentProfile(deps, 'builder')).ok).toBe(true);
    expect(await getAgentProfile(deps, 'missing')).toMatchObject({
      ok: false,
      error: { code: 'agent_not_found' },
    });
    expect(await getAgentProfile(deps, 'BAD')).toMatchObject({
      ok: false,
      error: { code: 'invalid_slug' },
    });

    // Duplicate slug rejected
    expect(await createAgentProfile(deps, base)).toMatchObject({
      ok: false,
      error: { code: 'agent_exists' },
    });
    // Invalid draft rejected
    expect(await createAgentProfile(deps, { ...base, slug: 'BAD' })).toMatchObject({
      ok: false,
      error: { code: 'invalid_slug' },
    });

    // Update
    const updated = await updateAgentProfile(deps, { ...base, name: 'Builder v2' });
    expect(updated.ok && updated.value.name).toBe('Builder v2');
    expect(await updateAgentProfile(deps, { ...base, slug: 'missing' })).toMatchObject({
      ok: false,
      error: { code: 'agent_not_found' },
    });
    expect(await updateAgentProfile(deps, { ...base, name: '' })).toMatchObject({
      ok: false,
      error: { code: 'invalid_agent' },
    });

    // Delete
    expect((await deleteAgentProfile(deps, 'builder')).ok).toBe(true);
    expect(await deleteAgentProfile(deps, 'builder')).toMatchObject({
      ok: false,
      error: { code: 'agent_not_found' },
    });
    expect(await deleteAgentProfile(deps, 'BAD')).toMatchObject({
      ok: false,
      error: { code: 'invalid_slug' },
    });
    expect(emitted.map((e) => e.type)).toEqual([
      'profiles_changed',
      'profiles_changed',
      'profiles_changed',
    ]);
  });

  it('manages terminals, background processes, and inherits profile workspacePath', async () => {
    const { deps } = makeFakeDeps();
    await createAgentProfile(deps, {
      slug: 'web-dev',
      name: 'Web Dev',
      description: '',
      workspacePath: 'apps/web',
      capabilities: { terminal: true, processes: true, browser: true },
      defaultTimeoutSec: 30,
      skills: [],
      subagents: [],
    });

    const term = await createTerminalSession(deps, { profileSlug: 'web-dev' });
    expect(term.ok && term.value.cwd).toBe('apps/web');
    if (!term.ok) return;

    expect(listTerminals(deps)).toHaveLength(1);
    expect(getTerminal(deps, term.value.id).ok).toBe(true);
    expect(getTerminal(deps, 'unknown')).toMatchObject({
      ok: false,
      error: { code: 'terminal_not_found' },
    });

    expect((await execTerminalCommand(deps, term.value.id, { command: 'ls' })).ok).toBe(true);
    expect(clearTerminalOutput(deps, term.value.id).ok).toBe(true);
    expect((await closeTerminalSession(deps, term.value.id)).ok).toBe(true);

    // Invalid cwd or profile slug
    expect(await createTerminalSession(deps, { cwd: '../bad' })).toMatchObject({
      ok: false,
      error: { code: 'invalid_workspace_path' },
    });
    expect(await createTerminalSession(deps, { profileSlug: 'BAD' })).toMatchObject({
      ok: false,
      error: { code: 'invalid_slug' },
    });
    expect((await createTerminalSession(deps, { profileSlug: 'unknown-profile' })).ok).toBe(true);

    // Background processes
    const proc = await startBackgroundProcess(deps, {
      name: 'dev',
      command: 'npm run dev',
      cwd: 'apps/web',
    });
    expect(proc.ok).toBe(true);
    if (!proc.ok) return;
    expect(listBackgroundProcesses(deps)).toHaveLength(1);
    expect(getBackgroundProcess(deps, proc.value.id).ok).toBe(true);
    expect(getBackgroundProcess(deps, 'missing')).toMatchObject({
      ok: false,
      error: { code: 'process_not_found' },
    });
    expect((await stopBackgroundProcess(deps, proc.value.id)).ok).toBe(true);
    expect((await restartBackgroundProcess(deps, proc.value.id)).ok).toBe(true);
    expect((await removeBackgroundProcess(deps, proc.value.id)).ok).toBe(true);
    expect(
      await startBackgroundProcess(deps, { name: 'bad', command: 'x', cwd: '../bad' }),
    ).toMatchObject({ ok: false, error: { code: 'invalid_workspace_path' } });
  });

  it('manages browser sessions and workspace snapshot', async () => {
    const { deps } = makeFakeDeps();
    expect(await openBrowserSession(deps, { url: 'file:///etc/passwd' })).toMatchObject({
      ok: false,
      error: { code: 'invalid_url' },
    });

    const brw = await openBrowserSession(deps, { url: 'http://localhost:3000' });
    expect(brw.ok).toBe(true);
    if (!brw.ok) return;

    expect(listBrowserSessions(deps)).toHaveLength(1);
    expect(getBrowserSession(deps, brw.value.id).ok).toBe(true);
    expect(getBrowserSession(deps, 'missing')).toMatchObject({
      ok: false,
      error: { code: 'browser_not_found' },
    });

    expect(
      await navigateBrowserSession(deps, brw.value.id, { url: 'javascript:alert(1)' }),
    ).toMatchObject({ ok: false, error: { code: 'invalid_url' } });
    expect(
      (await navigateBrowserSession(deps, brw.value.id, { url: 'http://localhost:3000/skills' }))
        .ok,
    ).toBe(true);
    expect((await runBrowserAction(deps, brw.value.id, { action: 'click', text: 'New' })).ok).toBe(
      true,
    );
    expect((await readBrowserPage(deps, brw.value.id)).ok).toBe(true);
    expect((await captureBrowserScreenshot(deps, brw.value.id)).ok).toBe(true);

    const snap = await getWorkspaceSnapshot(deps);
    expect(snap.workspaceRoot).toBe('/workspace');
    expect(snap.browserAvailable).toBe(true);
    expect(snap.browsers).toHaveLength(1);

    expect((await closeBrowserSession(deps, brw.value.id)).ok).toBe(true);

    // Ensure domain error helper coverage
    expect(sessionLimitReached('terminal', 12).code).toBe('session_limit_reached');
    expect(runtimeUnavailable('no browser').code).toBe('runtime_unavailable');
    expect(actionFailed('boom').code).toBe('action_failed');
  });
});
