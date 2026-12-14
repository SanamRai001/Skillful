import {
  CreatePluginRequest,
  ImportGitHubPluginRequest,
  ImportPluginManifestRequest,
  InstallTemplateRequest,
  InvokePluginToolRequest,
  TogglePluginRequest,
  UpdatePluginRequest,
} from '@skills/contracts';
import { type Context, Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { z } from 'zod';
import type { AppEnv } from '../../../../platform/http/env.ts';
import { invalidRequest, unwrap } from '../../../../platform/http/errors.ts';
import type { PluginsDeps } from '../../application/ports.ts';
import {
  createPlugin,
  deletePlugin,
  exportPluginsConfig,
  getPlugin,
  getPluginsHubSnapshot,
  importPluginFromGitHub,
  importPluginManifest,
  installPluginTemplate,
  invokePluginTool,
  listPlugins,
  listPluginTemplates,
  syncPlugin,
  togglePlugin,
  updatePlugin,
} from '../../application/use-cases.ts';

async function parseJson<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw invalidRequest('Invalid JSON body.');
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw invalidRequest(parsed.error.issues[0]?.message ?? 'Invalid request body.');
  }
  return parsed.data;
}

function gatewayUrlFromRequest(c: Context, fallback: string): string {
  const host = c.req.header('x-forwarded-host') ?? c.req.header('host');
  if (!host) return fallback;
  const proto = c.req.header('x-forwarded-proto') ?? 'http';
  return `${proto}://${host}/mcp`;
}

/** Localhost-only HTTP routes for `/api/plugins`. */
export function pluginRoutes(deps: PluginsDeps): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  app.get('/hub', async (c) => {
    const gatewayUrl = gatewayUrlFromRequest(c, deps.gatewayUrl);
    return c.json(await getPluginsHubSnapshot(deps, gatewayUrl));
  });

  app.get('/events', (c) =>
    streamSSE(c, async (stream) => {
      await stream.writeSSE({
        event: 'ready',
        data: JSON.stringify({ type: 'ready' }),
      });

      const unsubscribe = deps.events.subscribe((event) => {
        void stream.writeSSE({
          event: event.type,
          data: JSON.stringify(event),
        });
      });

      const heartbeat = setInterval(() => {
        void stream.writeSSE({
          event: 'ping',
          data: '{}',
        });
      }, 25_000);

      await new Promise<void>((resolve) => {
        stream.onAbort(() => {
          clearInterval(heartbeat);
          unsubscribe();
          resolve();
        });
      });
    }),
  );

  app.get('/', async (c) => c.json(await listPlugins(deps)));

  app.get('/templates', (c) => c.json(listPluginTemplates()));

  app.get('/export', async (c) => {
    const gatewayUrl = gatewayUrlFromRequest(c, deps.gatewayUrl);
    return c.json(await exportPluginsConfig(deps, gatewayUrl));
  });

  app.post('/', async (c) => {
    const input = await parseJson(c, CreatePluginRequest);
    const created = unwrap(await createPlugin(deps, input));
    return c.json(created, 201);
  });

  app.post('/templates/:id/install', async (c) => {
    const rawBody = await c.req.text();
    const input = rawBody.trim()
      ? (() => {
          let parsedJson: unknown;
          try {
            parsedJson = JSON.parse(rawBody);
          } catch {
            throw invalidRequest('Invalid JSON body.');
          }
          const checked = InstallTemplateRequest.safeParse(parsedJson);
          if (!checked.success) {
            throw invalidRequest(checked.error.issues[0]?.message ?? 'Invalid request body.');
          }
          return checked.data;
        })()
      : {};
    const installed = unwrap(await installPluginTemplate(deps, c.req.param('id'), input));
    return c.json(installed, 201);
  });

  app.post('/import/manifest', async (c) => {
    const input = await parseJson(c, ImportPluginManifestRequest);
    const imported = unwrap(await importPluginManifest(deps, input));
    return c.json(imported, 201);
  });

  app.post('/import/github', async (c) => {
    const input = await parseJson(c, ImportGitHubPluginRequest);
    const imported = unwrap(await importPluginFromGitHub(deps, input));
    return c.json(imported, 201);
  });

  app.get('/:slug', async (c) => c.json(unwrap(await getPlugin(deps, c.req.param('slug')))));

  app.put('/:slug', async (c) => {
    const input = await parseJson(c, UpdatePluginRequest);
    return c.json(unwrap(await updatePlugin(deps, c.req.param('slug'), input)));
  });

  app.patch('/:slug', async (c) => {
    const input = await parseJson(c, UpdatePluginRequest);
    return c.json(unwrap(await updatePlugin(deps, c.req.param('slug'), input)));
  });

  app.post('/:slug/toggle', async (c) => {
    const input = await parseJson(c, TogglePluginRequest);
    return c.json(unwrap(await togglePlugin(deps, c.req.param('slug'), input.enabled)));
  });

  app.post('/:slug/sync', async (c) => {
    return c.json(unwrap(await syncPlugin(deps, c.req.param('slug'))));
  });

  app.post('/:slug/invoke', async (c) => {
    const input = await parseJson(c, InvokePluginToolRequest);
    return c.json(
      unwrap(await invokePluginTool(deps, c.req.param('slug'), input.toolName, input.arguments)),
    );
  });

  app.delete('/:slug', async (c) => {
    return c.json(unwrap(await deletePlugin(deps, c.req.param('slug'))));
  });

  return app;
}
