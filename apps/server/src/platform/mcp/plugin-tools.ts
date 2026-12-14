import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  createPlugin,
  getPlugin,
  invokePluginTool,
  listFederatedPluginToolsSync,
  listPlugins,
  type PluginsDeps,
  syncPlugin,
  togglePlugin,
} from '../../modules/plugins/index.ts';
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
      logger.error({ tool, err: errorFields(error) }, 'mcp plugin tool failed');
      return failure('Internal error.');
    }
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Converts a JSON Schema object from a discovered plugin tool into a permissive Zod object schema
 * so coding agents get typed parameter hints directly on federated gateway tools.
 */
function zodShapeFromJsonSchema(schema: Record<string, unknown>) {
  const properties = isRecord(schema['properties']) ? schema['properties'] : {};
  const required = new Set(
    Array.isArray(schema['required'])
      ? schema['required'].filter((v): v is string => typeof v === 'string')
      : [],
  );

  const shape: Record<string, z.ZodTypeAny> = {};
  for (const [key, rawProp] of Object.entries(properties)) {
    const prop = isRecord(rawProp) ? rawProp : {};
    let field: z.ZodTypeAny;
    if (prop['type'] === 'number' || prop['type'] === 'integer') {
      field = z.number();
    } else if (prop['type'] === 'boolean') {
      field = z.boolean();
    } else if (prop['type'] === 'array') {
      field = z.array(z.unknown());
    } else if (prop['type'] === 'object') {
      field = z.record(z.string(), z.unknown());
    } else {
      field = z.string();
    }
    if (typeof prop['description'] === 'string' && prop['description']) {
      field = field.describe(prop['description']);
    }
    shape[key] = required.has(key) ? field : field.optional();
  }
  return z.object(shape).passthrough();
}

/**
 * Registers localhost-only MCP tools for the Plugins Hub:
 * 1. Six management & generic invocation tools (`list_plugins`, `get_plugin`, `call_plugin_tool`,
 *    `sync_plugin`, `install_plugin`, `toggle_plugin`).
 * 2. Live federated gateway tools (`plugin_<slug>__<tool>`) for every enabled plugin's tools.
 */
export function registerPluginTools(server: McpServer, deps: PluginsDeps, logger: Logger): void {
  server.registerTool(
    'list_plugins',
    {
      description:
        'List installed local plugins (external MCP servers, custom CLI/HTTP tools, and agent plugin bundles) with enabled state, runtime status, discovered tool names, slash commands, and hooks.',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    guarded(logger, 'list_plugins', async () => {
      const plugins = await listPlugins(deps);
      return structured({
        plugins: plugins.map((p) => ({
          slug: p.slug,
          name: p.name,
          description: p.description,
          kind: p.kind,
          enabled: p.enabled,
          status: p.runtime.status,
          tools: p.discoveredTools.map((t) => ({
            name: t.name,
            gatewayName: t.gatewayName,
            description: t.description,
          })),
          commands: p.bundle?.commands.map((c) => c.name) ?? [],
          hooksCount: p.bundle?.hooks.length ?? 0,
        })),
      });
    }),
  );

  server.registerTool(
    'get_plugin',
    {
      description:
        'Inspect a plugin in detail, including its discovered tool parameter schemas, slash commands, hooks, linked skills/subagents, and non-secret env variable keys (secret values are never exposed).',
      inputSchema: z.object({ slug: z.string().min(1).max(64) }),
      annotations: { readOnlyHint: true },
    },
    guarded(logger, 'get_plugin', async ({ slug }: { slug: string }) => {
      const found = await getPlugin(deps, slug);
      if (!found.ok) return failure(`${found.error.code}: ${found.error.message}`);
      const p = found.value;
      return structured({
        slug: p.slug,
        name: p.name,
        description: p.description,
        version: p.version,
        kind: p.kind,
        enabled: p.enabled,
        status: p.runtime.status,
        lastError: p.runtime.lastError,
        tools: p.discoveredTools,
        commands: p.bundle?.commands ?? [],
        hooks: p.bundle?.hooks ?? [],
        skillSlugs: p.bundle?.skillSlugs ?? [],
        subagentSlugs: p.bundle?.subagentSlugs ?? [],
        env: p.env.map((e) =>
          e.isSecret
            ? {
                key: e.key,
                description: e.description,
                isSecret: true,
                hasValue: e.hasValue,
              }
            : {
                key: e.key,
                description: e.description,
                isSecret: false,
                hasValue: e.hasValue,
                value: e.value,
              },
        ),
      });
    }),
  );

  server.registerTool(
    'call_plugin_tool',
    {
      description:
        'Invoke any tool provided by an enabled plugin (custom CLI/HTTP tool, external MCP server tool, or bundle slash command). Use list_plugins or get_plugin first to discover tool names and parameters.',
      inputSchema: z.object({
        pluginSlug: z.string().min(1).max(64),
        toolName: z.string().min(1).max(120),
        arguments: z.record(z.string(), z.unknown()).default({}),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    guarded(
      logger,
      'call_plugin_tool',
      async ({
        pluginSlug,
        toolName,
        arguments: toolArgs,
      }: {
        pluginSlug: string;
        toolName: string;
        arguments: Record<string, unknown>;
      }) => {
        const res = await invokePluginTool(deps, pluginSlug, toolName, toolArgs);
        if (!res.ok) return failure(`${res.error.code}: ${res.error.message}`);
        if (!res.value.ok) return failure(res.value.error ?? 'Plugin tool failed.');
        return structured({
          pluginSlug: res.value.pluginSlug,
          toolName: res.value.toolName,
          durationMs: res.value.durationMs,
          outputText: res.value.outputText,
          ...(res.value.structuredContent !== undefined
            ? { structuredContent: res.value.structuredContent }
            : {}),
        });
      },
    ),
  );

  server.registerTool(
    'sync_plugin',
    {
      description:
        'Connect to or refresh an enabled MCP server plugin so its latest tools become available through the gateway and call_plugin_tool.',
      inputSchema: z.object({ slug: z.string().min(1).max(64) }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    guarded(logger, 'sync_plugin', async ({ slug }: { slug: string }) => {
      const res = await syncPlugin(deps, slug);
      if (!res.ok) return failure(`${res.error.code}: ${res.error.message}`);
      return structured({
        slug: res.value.slug,
        status: res.value.runtime.status,
        toolCount: res.value.discoveredTools.length,
        tools: res.value.discoveredTools.map((t) => ({
          name: t.name,
          gatewayName: t.gatewayName,
          description: t.description,
        })),
      });
    }),
  );

  server.registerTool(
    'install_plugin',
    {
      description:
        'Install a new local plugin (external stdio/HTTP MCP server, custom CLI/HTTP tool plugin, or agent bundle) into the Plugins Hub.',
      inputSchema: z.object({
        slug: z.string().min(1).max(64),
        name: z.string().min(1).max(80),
        description: z.string().max(400).default(''),
        kind: z.enum(['mcp-server', 'custom-tools', 'bundle']),
        enabled: z.boolean().default(true),
        mcpConfig: z
          .object({
            transport: z.enum(['stdio', 'http']),
            command: z.string().optional(),
            args: z.array(z.string()).default([]),
            cwd: z.string().optional(),
            url: z.string().optional(),
            headers: z.record(z.string(), z.string()).default({}),
          })
          .optional(),
        customTools: z
          .array(
            z.object({
              name: z.string().min(1).max(64),
              description: z.string().min(1).max(400),
              runner: z.enum(['cli', 'http']),
              params: z
                .array(
                  z.object({
                    name: z.string().min(1).max(64),
                    type: z.enum(['string', 'number', 'boolean']).default('string'),
                    description: z.string().default(''),
                    required: z.boolean().default(false),
                  }),
                )
                .default([]),
              command: z.string().optional(),
              args: z.array(z.string()).default([]),
              cwd: z.string().optional(),
              method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).optional(),
              url: z.string().optional(),
              headers: z.record(z.string(), z.string()).default({}),
              bodyTemplate: z.string().optional(),
              timeoutSec: z.number().int().min(1).max(120).default(30),
            }),
          )
          .default([]),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    guarded(logger, 'install_plugin', async (input) => {
      const res = await createPlugin(deps, {
        ...input,
        source: 'manual',
      });
      if (!res.ok) return failure(`${res.error.code}: ${res.error.message}`);
      return structured({
        slug: res.value.slug,
        name: res.value.name,
        kind: res.value.kind,
        enabled: res.value.enabled,
        toolCount: res.value.discoveredTools.length,
      });
    }),
  );

  server.registerTool(
    'toggle_plugin',
    {
      description: 'Enable or disable an installed local plugin.',
      inputSchema: z.object({
        slug: z.string().min(1).max(64),
        enabled: z.boolean(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    guarded(
      logger,
      'toggle_plugin',
      async ({ slug, enabled }: { slug: string; enabled: boolean }) => {
        const res = await togglePlugin(deps, slug, enabled);
        if (!res.ok) return failure(`${res.error.code}: ${res.error.message}`);
        return structured({
          slug: res.value.slug,
          enabled: res.value.enabled,
          status: res.value.runtime.status,
        });
      },
    ),
  );

  // Live federated gateway tools: expose every enabled plugin's tools directly on `/mcp`.
  const federated = listFederatedPluginToolsSync(deps);
  const seenNames = new Set<string>();
  for (const { plugin, tool } of federated) {
    if (seenNames.has(tool.gatewayName)) continue;
    seenNames.add(tool.gatewayName);

    server.registerTool(
      tool.gatewayName,
      {
        description: `[Plugin: ${plugin.name}] ${tool.description}`,
        inputSchema: zodShapeFromJsonSchema(tool.inputSchema),
        annotations: { readOnlyHint: false, destructiveHint: false },
      },
      guarded(logger, tool.gatewayName, async (args: Record<string, unknown>) => {
        const res = await invokePluginTool(deps, plugin.slug, tool.name, args);
        if (!res.ok) return failure(`${res.error.code}: ${res.error.message}`);
        if (!res.value.ok) return failure(res.value.error ?? 'Plugin tool failed.');
        if (isRecord(res.value.structuredContent)) {
          return structured({
            outputText: res.value.outputText,
            ...res.value.structuredContent,
          });
        }
        return text(res.value.outputText);
      }),
    );
  }
}
