import {
  BrowserActionRequest,
  BrowserNavigateRequest,
  CreateAgentProfileRequest,
  CreateBrowserRequest,
  CreateTerminalRequest,
  ExecTerminalRequest,
  StartProcessRequest,
  UpdateAgentProfileRequest,
} from '@skills/contracts';
import { type Context, Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { z } from 'zod';
import type { AppEnv } from '../../../../platform/http/env.ts';
import { invalidRequest, unwrap } from '../../../../platform/http/errors.ts';
import type { AgentsDeps } from '../../application/ports.ts';
import {
  captureBrowserScreenshot,
  clearTerminalOutput,
  closeBrowserSession,
  closeTerminalSession,
  createAgentProfile,
  createTerminalSession,
  deleteAgentProfile,
  execTerminalCommand,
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
} from '../../application/use-cases.ts';
import type { AgentProfile } from '../../domain/agent-profile.ts';

function serializeProfile(profile: AgentProfile) {
  return {
    slug: profile.slug,
    name: profile.name,
    description: profile.description,
    workspacePath: profile.workspacePath,
    capabilities: profile.capabilities,
    defaultTimeoutSec: profile.defaultTimeoutSec,
    skills: profile.skills,
    subagents: profile.subagents,
    createdAt: profile.createdAt.toISOString(),
    updatedAt: profile.updatedAt.toISOString(),
  };
}

async function parseJson<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw invalidRequest('request body must be valid JSON');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw invalidRequest(parsed.error.issues[0]?.message ?? 'invalid request body');
  }
  return parsed.data;
}

/** HTTP routes under `/api/agents` (mounted in localhost mode only). */
export function agentRoutes(deps: AgentsDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get('/workspace', async (c) => {
    const snap = await getWorkspaceSnapshot(deps);
    return c.json({
      workspaceRoot: snap.workspaceRoot,
      browserAvailable: snap.browserAvailable,
      profiles: snap.profiles.map(serializeProfile),
      terminals: snap.terminals,
      processes: snap.processes,
      browsers: snap.browsers,
    });
  });

  app.get('/events', (c) =>
    streamSSE(c, async (stream) => {
      await stream.writeSSE({
        event: 'ready',
        data: JSON.stringify({ timestamp: new Date().toISOString() }),
      });

      const unsubscribe = deps.events.subscribe((event) => {
        void stream
          .writeSSE({
            event: 'agent',
            data: JSON.stringify(event),
          })
          .catch(() => undefined);
      });

      const heartbeat = setInterval(() => {
        void stream
          .writeSSE({
            event: 'ping',
            data: JSON.stringify({ timestamp: new Date().toISOString() }),
          })
          .catch(() => undefined);
      }, 25_000);
      heartbeat.unref();

      await new Promise<void>((resolveDone) => {
        stream.onAbort(() => {
          clearInterval(heartbeat);
          unsubscribe();
          resolveDone();
        });
      });
    }),
  );

  // Agent profiles
  app.get('/profiles', async (c) => {
    const items = await listAgentProfiles(deps);
    return c.json(items.map(serializeProfile));
  });

  app.post('/profiles', async (c) => {
    const body = await parseJson(c, CreateAgentProfileRequest);
    const created = unwrap(await createAgentProfile(deps, body));
    return c.json(serializeProfile(created), 201);
  });

  app.put('/profiles/:slug', async (c) => {
    const body = await parseJson(c, UpdateAgentProfileRequest);
    const updated = unwrap(
      await updateAgentProfile(deps, {
        slug: c.req.param('slug'),
        ...body,
      }),
    );
    return c.json(serializeProfile(updated));
  });

  app.delete('/profiles/:slug', async (c) => {
    unwrap(await deleteAgentProfile(deps, c.req.param('slug')));
    return c.body(null, 204);
  });

  // Persistent terminal sessions
  app.get('/terminals', (c) => c.json(listTerminals(deps)));

  app.post('/terminals', async (c) => {
    const body = await parseJson(c, CreateTerminalRequest);
    const session = unwrap(await createTerminalSession(deps, body));
    return c.json(session, 201);
  });

  app.get('/terminals/:id', (c) => {
    const session = unwrap(getTerminal(deps, c.req.param('id')));
    return c.json(session);
  });

  app.post('/terminals/:id/exec', async (c) => {
    const body = await parseJson(c, ExecTerminalRequest);
    const result = unwrap(await execTerminalCommand(deps, c.req.param('id'), body));
    return c.json(result);
  });

  app.post('/terminals/:id/clear', (c) => {
    const session = unwrap(clearTerminalOutput(deps, c.req.param('id')));
    return c.json(session);
  });

  app.delete('/terminals/:id', async (c) => {
    unwrap(await closeTerminalSession(deps, c.req.param('id')));
    return c.body(null, 204);
  });

  // Background processes
  app.get('/processes', (c) => c.json(listBackgroundProcesses(deps)));

  app.post('/processes', async (c) => {
    const body = await parseJson(c, StartProcessRequest);
    const proc = unwrap(await startBackgroundProcess(deps, body));
    return c.json(proc, 201);
  });

  app.get('/processes/:id', (c) => {
    const proc = unwrap(getBackgroundProcess(deps, c.req.param('id')));
    return c.json(proc);
  });

  app.post('/processes/:id/stop', async (c) => {
    const proc = unwrap(await stopBackgroundProcess(deps, c.req.param('id')));
    return c.json(proc);
  });

  app.post('/processes/:id/restart', async (c) => {
    const proc = unwrap(await restartBackgroundProcess(deps, c.req.param('id')));
    return c.json(proc);
  });

  app.delete('/processes/:id', async (c) => {
    unwrap(await removeBackgroundProcess(deps, c.req.param('id')));
    return c.body(null, 204);
  });

  // Browser automation sessions
  app.get('/browsers', (c) => c.json(listBrowserSessions(deps)));

  app.post('/browsers', async (c) => {
    const body = await parseJson(c, CreateBrowserRequest);
    const session = unwrap(await openBrowserSession(deps, body));
    return c.json(session, 201);
  });

  app.get('/browsers/:id', (c) => {
    const session = unwrap(getBrowserSession(deps, c.req.param('id')));
    return c.json(session);
  });

  app.post('/browsers/:id/navigate', async (c) => {
    const body = await parseJson(c, BrowserNavigateRequest);
    const session = unwrap(await navigateBrowserSession(deps, c.req.param('id'), body));
    return c.json(session);
  });

  app.post('/browsers/:id/action', async (c) => {
    const body = await parseJson(c, BrowserActionRequest);
    const res = unwrap(await runBrowserAction(deps, c.req.param('id'), body));
    return c.json(res);
  });

  app.get('/browsers/:id/read', async (c) => {
    const snap = unwrap(await readBrowserPage(deps, c.req.param('id')));
    return c.json(snap);
  });

  app.post('/browsers/:id/screenshot', async (c) => {
    const fullPage = c.req.query('fullPage') === 'true';
    const { session } = unwrap(await captureBrowserScreenshot(deps, c.req.param('id'), { fullPage }));
    return c.json(session);
  });

  app.delete('/browsers/:id', async (c) => {
    unwrap(await closeBrowserSession(deps, c.req.param('id')));
    return c.body(null, 204);
  });

  return app;
}
