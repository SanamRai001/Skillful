import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  type AgentsDeps,
  captureBrowserScreenshot,
  closeBrowserSession,
  closeTerminalSession,
  createTerminalSession,
  execTerminalCommand,
  getBackgroundProcess,
  getTerminal,
  listAgentProfiles,
  listBackgroundProcesses,
  listBrowserSessions,
  listTerminals,
  navigateBrowserSession,
  openBrowserSession,
  readBrowserPage,
  runBrowserAction,
  startBackgroundProcess,
  stopBackgroundProcess,
} from '../../modules/agents/index.ts';
import { errorFields } from '../../shared-kernel/index.ts';
import type { Logger } from '../logger.ts';

const text = (t: string): CallToolResult => ({ content: [{ type: 'text', text: t }] });
const failure = (t: string): CallToolResult => ({ ...text(t), isError: true });
const structured = (value: Record<string, unknown>): CallToolResult => ({
  ...text(JSON.stringify(value)),
  structuredContent: value,
});

function guarded<A>(
  logger: Logger,
  tool: string,
  fn: (args: A) => Promise<CallToolResult>,
): (args: A) => Promise<CallToolResult> {
  return async (args) => {
    try {
      return await fn(args);
    } catch (error) {
      logger.error({ tool, err: errorFields(error) }, 'mcp agent tool failed');
      return failure('Internal error.');
    }
  };
}

/**
 * Registers localhost-only MCP tools for agent profiles, persistent terminal sessions,
 * background processes, and full headless browser automation.
 */
export function registerAgentTools(server: McpServer, deps: AgentsDeps, logger: Logger): void {
  server.registerTool(
    'list_agents',
    {
      description:
        'List configured local agent workspace profiles (workspace path, enabled tools, linked skills and subagents) plus active runtime counts.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    guarded(logger, 'list_agents', async () => {
      const profiles = await listAgentProfiles(deps);
      return structured({
        workspaceRoot: deps.terminals.workspaceRoot,
        browserAvailable: deps.browsers.isAvailable(),
        profiles: profiles.map((p) => ({
          slug: p.slug,
          name: p.name,
          description: p.description,
          workspacePath: p.workspacePath,
          capabilities: p.capabilities,
          defaultTimeoutSec: p.defaultTimeoutSec,
          skills: p.skills,
          subagents: p.subagents,
        })),
        activeCounts: {
          terminals: listTerminals(deps).length,
          processes: listBackgroundProcesses(deps).filter((p) => p.status === 'running').length,
          browsers: listBrowserSessions(deps).length,
        },
      });
    }),
  );

  // Persistent terminal sessions
  server.registerTool(
    'terminal_create',
    {
      description:
        'Create a persistent local shell session that remembers its working directory across commands. Visible live in the Agents UI.',
      inputSchema: z.object({
        name: z.string().min(1).max(80).optional(),
        cwd: z.string().max(240).optional(),
        profileSlug: z.string().min(1).max(64).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    guarded(
      logger,
      'terminal_create',
      async ({
        name,
        cwd,
        profileSlug,
      }: {
        name?: string | undefined;
        cwd?: string | undefined;
        profileSlug?: string | undefined;
      }) => {
        const res = await createTerminalSession(deps, { name, cwd, profileSlug });
        if (!res.ok) return failure(`${res.error.code}: ${res.error.message}`);
        return structured({
          id: res.value.id,
          name: res.value.name,
          cwd: res.value.cwd,
          status: res.value.status,
          profileSlug: res.value.profileSlug,
        });
      },
    ),
  );

  server.registerTool(
    'terminal_list',
    {
      description: 'List active persistent terminal sessions with their working directories and last exit codes.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    guarded(logger, 'terminal_list', async () =>
      structured({ terminals: listTerminals(deps) }),
    ),
  );

  server.registerTool(
    'terminal_exec',
    {
      description:
        'Run a shell command inside an existing persistent terminal session. Preserves cwd changes (cd) inside the workspace and returns stdout, stderr, exitCode, and durationMs.',
      inputSchema: z.object({
        sessionId: z.string().min(1).max(64),
        command: z.string().min(1).max(8000),
        timeoutSec: z.number().int().min(1).max(300).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    guarded(
      logger,
      'terminal_exec',
      async ({
        sessionId,
        command,
        timeoutSec,
      }: {
        sessionId: string;
        command: string;
        timeoutSec?: number | undefined;
      }) => {
        const res = await execTerminalCommand(deps, sessionId, { command, timeoutSec });
        if (!res.ok) return failure(`${res.error.code}: ${res.error.message}`);
        return structured({
          sessionId: res.value.sessionId,
          cwd: res.value.cwd,
          exitCode: res.value.entry.exitCode,
          timedOut: res.value.entry.timedOut,
          durationMs: res.value.entry.durationMs,
          stdout: res.value.entry.stdout,
          stderr: res.value.entry.stderr,
        });
      },
    ),
  );

  server.registerTool(
    'terminal_read',
    {
      description: 'Read the recent command history and output buffer of a persistent terminal session.',
      inputSchema: z.object({
        sessionId: z.string().min(1).max(64),
        limit: z.number().int().min(1).max(50).default(10),
      }),
      annotations: { readOnlyHint: true },
    },
    guarded(
      logger,
      'terminal_read',
      async ({ sessionId, limit }: { sessionId: string; limit: number }) => {
        const res = getTerminal(deps, sessionId);
        if (!res.ok) return failure(`${res.error.code}: ${res.error.message}`);
        return structured({
          id: res.value.id,
          name: res.value.name,
          cwd: res.value.cwd,
          status: res.value.status,
          entries: res.value.entries.slice(-limit),
        });
      },
    ),
  );

  server.registerTool(
    'terminal_close',
    {
      description: 'Close a persistent terminal session and terminate any running command inside it.',
      inputSchema: z.object({ sessionId: z.string().min(1).max(64) }),
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    guarded(logger, 'terminal_close', async ({ sessionId }: { sessionId: string }) => {
      const res = await closeTerminalSession(deps, sessionId);
      if (!res.ok) return failure(`${res.error.code}: ${res.error.message}`);
      return structured({ closed: true, sessionId });
    }),
  );

  // Background processes
  server.registerTool(
    'process_start',
    {
      description:
        'Start a long-running background process (such as a dev server or test watcher) with live log streaming in the Agents UI.',
      inputSchema: z.object({
        name: z.string().min(1).max(80),
        command: z.string().min(1).max(4000),
        cwd: z.string().max(240).optional(),
        profileSlug: z.string().min(1).max(64).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    guarded(
      logger,
      'process_start',
      async ({
        name,
        command,
        cwd,
        profileSlug,
      }: {
        name: string;
        command: string;
        cwd?: string | undefined;
        profileSlug?: string | undefined;
      }) => {
        const res = await startBackgroundProcess(deps, { name, command, cwd, profileSlug });
        if (!res.ok) return failure(`${res.error.code}: ${res.error.message}`);
        return structured({
          id: res.value.id,
          name: res.value.name,
          command: res.value.command,
          cwd: res.value.cwd,
          pid: res.value.pid,
          status: res.value.status,
        });
      },
    ),
  );

  server.registerTool(
    'process_list',
    {
      description: 'List managed background processes with PID, status, exit code, and log counts.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    guarded(logger, 'process_list', async () =>
      structured({ processes: listBackgroundProcesses(deps) }),
    ),
  );

  server.registerTool(
    'process_read',
    {
      description: 'Read recent stdout/stderr log lines from a background process.',
      inputSchema: z.object({
        processId: z.string().min(1).max(64),
        tail: z.number().int().min(1).max(200).default(50),
      }),
      annotations: { readOnlyHint: true },
    },
    guarded(
      logger,
      'process_read',
      async ({ processId, tail }: { processId: string; tail: number }) => {
        const res = getBackgroundProcess(deps, processId);
        if (!res.ok) return failure(`${res.error.code}: ${res.error.message}`);
        return structured({
          id: res.value.id,
          name: res.value.name,
          status: res.value.status,
          pid: res.value.pid,
          exitCode: res.value.exitCode,
          logs: res.value.logs.slice(-tail),
        });
      },
    ),
  );

  server.registerTool(
    'process_stop',
    {
      description: 'Stop a running background process cleanly.',
      inputSchema: z.object({ processId: z.string().min(1).max(64) }),
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    guarded(logger, 'process_stop', async ({ processId }: { processId: string }) => {
      const res = await stopBackgroundProcess(deps, processId);
      if (!res.ok) return failure(`${res.error.code}: ${res.error.message}`);
      return structured({
        id: res.value.id,
        status: res.value.status,
        exitCode: res.value.exitCode,
      });
    }),
  );

  // Headless browser automation
  server.registerTool(
    'browser_open',
    {
      description:
        'Open an isolated headless Chromium browser session and optionally navigate to a URL (including localhost dev servers). Live viewport and logs appear in the Agents UI.',
      inputSchema: z.object({
        name: z.string().min(1).max(80).optional(),
        url: z.string().max(2048).optional(),
        profileSlug: z.string().min(1).max(64).optional(),
        width: z.number().int().min(320).max(2560).optional(),
        height: z.number().int().min(240).max(1600).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    guarded(
      logger,
      'browser_open',
      async ({
        name,
        url,
        profileSlug,
        width,
        height,
      }: {
        name?: string | undefined;
        url?: string | undefined;
        profileSlug?: string | undefined;
        width?: number | undefined;
        height?: number | undefined;
      }) => {
        const viewport =
          width !== undefined || height !== undefined
            ? { width: width ?? 1280, height: height ?? 800 }
            : undefined;
        const res = await openBrowserSession(deps, { name, url, profileSlug, viewport });
        if (!res.ok) return failure(`${res.error.code}: ${res.error.message}`);
        return structured({
          id: res.value.id,
          name: res.value.name,
          url: res.value.url,
          title: res.value.title,
          viewport: res.value.viewport,
          elementCount: res.value.elements.length,
          textExcerpt: res.value.textExcerpt.slice(0, 1500),
        });
      },
    ),
  );

  server.registerTool(
    'browser_list',
    {
      description: 'List active browser automation sessions with current URL, title, and console error counts.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    guarded(logger, 'browser_list', async () =>
      structured({ browsers: listBrowserSessions(deps) }),
    ),
  );

  server.registerTool(
    'browser_navigate',
    {
      description: 'Navigate an existing browser session to a new http:// or https:// URL.',
      inputSchema: z.object({
        sessionId: z.string().min(1).max(64),
        url: z.string().min(1).max(2048),
        waitUntil: z.enum(['load', 'domcontentloaded', 'networkidle']).default('domcontentloaded'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    guarded(
      logger,
      'browser_navigate',
      async ({
        sessionId,
        url,
        waitUntil,
      }: {
        sessionId: string;
        url: string;
        waitUntil: 'load' | 'domcontentloaded' | 'networkidle';
      }) => {
        const res = await navigateBrowserSession(deps, sessionId, { url, waitUntil });
        if (!res.ok) return failure(`${res.error.code}: ${res.error.message}`);
        return structured({
          id: res.value.id,
          url: res.value.url,
          title: res.value.title,
          textExcerpt: res.value.textExcerpt.slice(0, 1500),
          elements: res.value.elements.slice(0, 25),
        });
      },
    ),
  );

  server.registerTool(
    'browser_action',
    {
      description:
        'Interact with the current page: click (by selector or text), fill, type, press key, scroll, wait, back, reload, or evaluate JS.',
      inputSchema: z.object({
        sessionId: z.string().min(1).max(64),
        action: z.enum([
          'click',
          'fill',
          'type',
          'press',
          'scroll',
          'wait',
          'back',
          'reload',
          'evaluate',
        ]),
        selector: z.string().max(500).optional(),
        text: z.string().max(4000).optional(),
        value: z.string().max(10000).optional(),
        key: z.string().max(64).optional(),
        deltaY: z.number().int().min(-5000).max(5000).optional(),
        timeoutMs: z.number().int().min(200).max(30000).optional(),
        expression: z.string().max(4000).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    guarded(
      logger,
      'browser_action',
      async ({
        sessionId,
        ...input
      }: {
        sessionId: string;
        action:
          | 'click'
          | 'fill'
          | 'type'
          | 'press'
          | 'scroll'
          | 'wait'
          | 'back'
          | 'reload'
          | 'evaluate';
        selector?: string | undefined;
        text?: string | undefined;
        value?: string | undefined;
        key?: string | undefined;
        deltaY?: number | undefined;
        timeoutMs?: number | undefined;
        expression?: string | undefined;
      }) => {
        const res = await runBrowserAction(deps, sessionId, input);
        if (!res.ok) return failure(`${res.error.code}: ${res.error.message}`);
        return structured({
          id: res.value.session.id,
          url: res.value.session.url,
          title: res.value.session.title,
          ...(res.value.result !== undefined ? { result: res.value.result } : {}),
          textExcerpt: res.value.session.textExcerpt.slice(0, 1200),
        });
      },
    ),
  );

  server.registerTool(
    'browser_read',
    {
      description:
        'Read the current page title, URL, extracted text, interactive elements with CSS selectors, browser console logs, and page errors.',
      inputSchema: z.object({ sessionId: z.string().min(1).max(64) }),
      annotations: { readOnlyHint: true },
    },
    guarded(logger, 'browser_read', async ({ sessionId }: { sessionId: string }) => {
      const res = await readBrowserPage(deps, sessionId);
      if (!res.ok) return failure(`${res.error.code}: ${res.error.message}`);
      return structured(res.value);
    }),
  );

  server.registerTool(
    'browser_screenshot',
    {
      description: 'Capture a live PNG screenshot of the browser session and return it as an image.',
      inputSchema: z.object({
        sessionId: z.string().min(1).max(64),
        fullPage: z.boolean().default(false),
      }),
      annotations: { readOnlyHint: true },
    },
    guarded(
      logger,
      'browser_screenshot',
      async ({ sessionId, fullPage }: { sessionId: string; fullPage: boolean }) => {
        const res = await captureBrowserScreenshot(deps, sessionId, { fullPage });
        if (!res.ok) return failure(`${res.error.code}: ${res.error.message}`);
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                id: res.value.session.id,
                url: res.value.session.url,
                title: res.value.session.title,
                viewport: res.value.session.viewport,
                screenshotSeq: res.value.session.screenshotSeq,
              }),
            },
            {
              type: 'image',
              data: res.value.base64,
              mimeType: 'image/png',
            },
          ],
        };
      },
    ),
  );

  server.registerTool(
    'browser_close',
    {
      description: 'Close a headless browser session and free its Chromium context.',
      inputSchema: z.object({ sessionId: z.string().min(1).max(64) }),
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
    guarded(logger, 'browser_close', async ({ sessionId }: { sessionId: string }) => {
      const res = await closeBrowserSession(deps, sessionId);
      if (!res.ok) return failure(`${res.error.code}: ${res.error.message}`);
      return structured({ closed: true, sessionId });
    }),
  );
}
