import { z } from 'zod';

const isoDate = z.iso.datetime({ offset: true });

export const PluginSlug = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, 'slug must be kebab-case');
export type PluginSlug = z.infer<typeof PluginSlug>;

export const PluginKind = z.enum(['mcp-server', 'custom-tools', 'bundle']);
export type PluginKind = z.infer<typeof PluginKind>;

export const PluginSource = z.enum(['template', 'manual', 'manifest', 'github']);
export type PluginSource = z.infer<typeof PluginSource>;

export const PluginRuntimeStatus = z.enum(['idle', 'connecting', 'connected', 'error']);
export type PluginRuntimeStatus = z.infer<typeof PluginRuntimeStatus>;

export const PluginEnvVarInput = z.object({
  key: z
    .string()
    .min(1)
    .max(80)
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'env key must be alphanumeric with underscores'),
  value: z.string().max(4096).optional(),
  description: z.string().max(240).default(''),
  isSecret: z.boolean().default(false),
  clear: z.boolean().optional(),
});
export type PluginEnvVarInput = z.infer<typeof PluginEnvVarInput>;

export const PluginEnvVarView = z.object({
  key: z.string(),
  description: z.string(),
  isSecret: z.boolean(),
  hasValue: z.boolean(),
  /** Present only when isSecret is false. */
  value: z.string().optional(),
  /** Present only when isSecret is true and a value is stored (e.g. "••••••abcd"). */
  maskedPreview: z.string().optional(),
});
export type PluginEnvVarView = z.infer<typeof PluginEnvVarView>;

export const McpTransportKind = z.enum(['stdio', 'http']);
export type McpTransportKind = z.infer<typeof McpTransportKind>;

export const McpServerConfig = z.object({
  transport: McpTransportKind,
  command: z.string().max(240).optional(),
  args: z.array(z.string().max(512)).max(64).default([]),
  cwd: z.string().max(240).optional(),
  url: z.string().max(2048).optional(),
  headers: z.record(z.string().min(1).max(120), z.string().max(2048)).default({}),
});
export type McpServerConfig = z.infer<typeof McpServerConfig>;

export const CustomToolParamType = z.enum(['string', 'number', 'boolean']);
export type CustomToolParamType = z.infer<typeof CustomToolParamType>;

export const CustomToolParam = z.object({
  name: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z_][a-zA-Z0-9_-]*$/, 'parameter name must be a valid identifier'),
  type: CustomToolParamType.default('string'),
  description: z.string().max(240).default(''),
  required: z.boolean().default(false),
  defaultValue: z.union([z.string(), z.number(), z.boolean()]).optional(),
  enumValues: z.array(z.string().max(120)).max(32).optional(),
});
export type CustomToolParam = z.infer<typeof CustomToolParam>;

export const CustomToolRunner = z.enum(['cli', 'http']);
export type CustomToolRunner = z.infer<typeof CustomToolRunner>;

export const HttpMethod = z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
export type HttpMethod = z.infer<typeof HttpMethod>;

export const CustomToolDef = z.object({
  name: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z][a-z0-9_-]*$/, 'tool name must start with a lowercase letter'),
  description: z.string().min(1).max(400),
  runner: CustomToolRunner,
  params: z.array(CustomToolParam).max(24).default([]),
  command: z.string().max(240).optional(),
  args: z.array(z.string().max(1000)).max(64).default([]),
  cwd: z.string().max(240).optional(),
  method: HttpMethod.optional(),
  url: z.string().max(2048).optional(),
  headers: z.record(z.string().min(1).max(120), z.string().max(2048)).default({}),
  bodyTemplate: z.string().max(16_000).optional(),
  timeoutSec: z.number().int().min(1).max(120).default(30),
});
export type CustomToolDef = z.infer<typeof CustomToolDef>;

export const PluginSlashCommand = z.object({
  name: z.string().min(1).max(64),
  description: z.string().max(280).default(''),
  prompt: z.string().min(1).max(16_000),
  argumentHint: z.string().max(120).optional(),
});
export type PluginSlashCommand = z.infer<typeof PluginSlashCommand>;

export const PluginHookEvent = z.enum([
  'pre-tool',
  'post-tool',
  'pre-commit',
  'post-edit',
  'session-start',
  'on-test',
]);
export type PluginHookEvent = z.infer<typeof PluginHookEvent>;

export const PluginHookDef = z.object({
  event: PluginHookEvent,
  matcher: z.string().max(120).default('*'),
  command: z.string().min(1).max(1000),
  description: z.string().max(240).default(''),
});
export type PluginHookDef = z.infer<typeof PluginHookDef>;

export const PluginBundleConfig = z.object({
  commands: z.array(PluginSlashCommand).max(40).default([]),
  hooks: z.array(PluginHookDef).max(40).default([]),
  skillSlugs: z.array(z.string().min(1).max(64)).max(50).default([]),
  subagentSlugs: z.array(z.string().min(1).max(64)).max(50).default([]),
  mcpServers: z.record(z.string().min(1).max(64), McpServerConfig).default({}),
});
export type PluginBundleConfig = z.infer<typeof PluginBundleConfig>;

export const DiscoveredPluginTool = z.object({
  name: z.string(),
  gatewayName: z.string(),
  description: z.string(),
  inputSchema: z.record(z.string(), z.unknown()),
  source: z.enum(['mcp', 'custom', 'command']),
  serverKey: z.string().optional(),
});
export type DiscoveredPluginTool = z.infer<typeof DiscoveredPluginTool>;

export const PluginLogEntry = z.object({
  id: z.string(),
  timestamp: isoDate,
  level: z.enum(['info', 'warn', 'error', 'stderr']),
  message: z.string(),
});
export type PluginLogEntry = z.infer<typeof PluginLogEntry>;

export const PluginRuntimeView = z.object({
  status: PluginRuntimeStatus,
  lastSyncedAt: isoDate.nullable(),
  lastError: z.string().nullable(),
  toolCount: z.number().int().nonnegative(),
  logs: z.array(PluginLogEntry),
});
export type PluginRuntimeView = z.infer<typeof PluginRuntimeView>;

export const PluginView = z.object({
  slug: PluginSlug,
  name: z.string(),
  description: z.string(),
  version: z.string(),
  kind: PluginKind,
  enabled: z.boolean(),
  source: PluginSource,
  sourceRef: z.string().nullable(),
  tags: z.array(z.string()),
  env: z.array(PluginEnvVarView),
  mcpConfig: McpServerConfig.nullable(),
  customTools: z.array(CustomToolDef),
  bundle: PluginBundleConfig.nullable(),
  discoveredTools: z.array(DiscoveredPluginTool),
  runtime: PluginRuntimeView,
  createdAt: isoDate,
  updatedAt: isoDate,
});
export type PluginView = z.infer<typeof PluginView>;

export const CreatePluginRequest = z.object({
  slug: PluginSlug,
  name: z.string().min(1).max(80),
  description: z.string().max(400).default(''),
  version: z.string().min(1).max(32).default('1.0.0'),
  kind: PluginKind,
  enabled: z.boolean().default(true),
  source: PluginSource.default('manual'),
  sourceRef: z.string().max(400).nullable().optional(),
  tags: z.array(z.string().min(1).max(40)).max(16).default([]),
  env: z.array(PluginEnvVarInput).max(40).default([]),
  mcpConfig: McpServerConfig.nullable().optional(),
  customTools: z.array(CustomToolDef).max(32).default([]),
  bundle: PluginBundleConfig.nullable().optional(),
});
export type CreatePluginRequest = z.infer<typeof CreatePluginRequest>;

export const UpdatePluginRequest = z.object({
  name: z.string().min(1).max(80).optional(),
  description: z.string().max(400).optional(),
  version: z.string().min(1).max(32).optional(),
  enabled: z.boolean().optional(),
  tags: z.array(z.string().min(1).max(40)).max(16).optional(),
  env: z.array(PluginEnvVarInput).max(40).optional(),
  mcpConfig: McpServerConfig.nullable().optional(),
  customTools: z.array(CustomToolDef).max(32).optional(),
  bundle: PluginBundleConfig.nullable().optional(),
});
export type UpdatePluginRequest = z.infer<typeof UpdatePluginRequest>;

export const TogglePluginRequest = z.object({
  enabled: z.boolean(),
});
export type TogglePluginRequest = z.infer<typeof TogglePluginRequest>;

export const InvokePluginToolRequest = z.object({
  toolName: z.string().min(1).max(120),
  arguments: z.record(z.string(), z.unknown()).default({}),
});
export type InvokePluginToolRequest = z.infer<typeof InvokePluginToolRequest>;

export const InvokePluginToolResponse = z.object({
  pluginSlug: PluginSlug,
  toolName: z.string(),
  ok: z.boolean(),
  durationMs: z.number().int().nonnegative(),
  outputText: z.string(),
  structuredContent: z.unknown().optional(),
  error: z.string().nullable(),
});
export type InvokePluginToolResponse = z.infer<typeof InvokePluginToolResponse>;

export const PluginTemplate = z.object({
  id: z.string(),
  slug: PluginSlug,
  name: z.string(),
  description: z.string(),
  kind: PluginKind,
  category: z.string(),
  tags: z.array(z.string()),
  requiresConfig: z.boolean(),
  envHints: z.array(
    z.object({
      key: z.string(),
      description: z.string(),
      isSecret: z.boolean(),
      defaultValue: z.string().optional(),
    }),
  ),
  mcpConfig: McpServerConfig.nullable(),
  customTools: z.array(CustomToolDef),
  bundle: PluginBundleConfig.nullable(),
});
export type PluginTemplate = z.infer<typeof PluginTemplate>;

export const InstallTemplateRequest = z.object({
  slug: PluginSlug.optional(),
  name: z.string().min(1).max(80).optional(),
  enabled: z.boolean().default(true),
  env: z.array(PluginEnvVarInput).max(40).default([]),
  mcpConfig: McpServerConfig.nullable().optional(),
});
export type InstallTemplateRequest = z.infer<typeof InstallTemplateRequest>;

export const ImportPluginManifestRequest = z.object({
  raw: z.string().min(1).max(200_000),
  enabled: z.boolean().default(true),
  overwrite: z.boolean().default(false),
});
export type ImportPluginManifestRequest = z.infer<typeof ImportPluginManifestRequest>;

export const ImportGitHubPluginRequest = z.object({
  repo: z.string().min(1).max(300),
  ref: z.string().min(1).max(120).optional(),
  enabled: z.boolean().default(true),
  syncCatalog: z.boolean().default(true),
  overwrite: z.boolean().default(false),
});
export type ImportGitHubPluginRequest = z.infer<typeof ImportGitHubPluginRequest>;

export const ImportPluginsResponse = z.object({
  format: z.enum(['mcp-json', 'claude-plugin', 'registry-plugin', 'github-repo']),
  imported: z.array(PluginView),
  skipped: z.array(z.object({ slug: z.string(), reason: z.string() })),
  syncedSkills: z.array(z.string()),
  syncedSubagents: z.array(z.string()),
});
export type ImportPluginsResponse = z.infer<typeof ImportPluginsResponse>;

export const PluginExportResponse = z.object({
  gatewayUrl: z.string(),
  gatewayConfig: z.record(z.string(), z.unknown()),
  standaloneMcpJson: z.record(z.string(), z.unknown()),
  claudePluginJson: z.record(z.string(), z.unknown()),
  enabledCount: z.number().int().nonnegative(),
  federatedToolCount: z.number().int().nonnegative(),
});
export type PluginExportResponse = z.infer<typeof PluginExportResponse>;

export const PluginsHubSnapshot = z.object({
  workspaceRoot: z.string(),
  gatewayUrl: z.string(),
  plugins: z.array(PluginView),
  templates: z.array(PluginTemplate),
});
export type PluginsHubSnapshot = z.infer<typeof PluginsHubSnapshot>;

export const PluginEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('plugin.changed'), slug: z.string() }),
  z.object({ type: z.literal('plugin.removed'), slug: z.string() }),
  z.object({ type: z.literal('plugin.status'), slug: z.string(), status: PluginRuntimeStatus }),
  z.object({ type: z.literal('plugin.log'), slug: z.string(), entry: PluginLogEntry }),
  z.object({ type: z.literal('plugin.invoked'), slug: z.string(), toolName: z.string(), ok: z.boolean() }),
]);
export type PluginEvent = z.infer<typeof PluginEvent>;
