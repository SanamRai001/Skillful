import { err, ok, type Result } from '../../../shared-kernel/index.ts';
import { PluginsError } from './errors.ts';

export type PluginKind = 'mcp-server' | 'custom-tools' | 'bundle';
export type PluginSource = 'template' | 'manual' | 'manifest' | 'github';
export type PluginRuntimeStatus = 'idle' | 'connecting' | 'connected' | 'error';
export type McpTransportKind = 'stdio' | 'http';
export type CustomToolParamType = 'string' | 'number' | 'boolean';
export type CustomToolRunner = 'cli' | 'http';
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type PluginHookEvent =
  | 'pre-tool'
  | 'post-tool'
  | 'pre-commit'
  | 'post-edit'
  | 'session-start'
  | 'on-test';

export type PluginEnvVar = {
  key: string;
  value: string;
  description: string;
  isSecret: boolean;
};

export type PluginEnvVarPatch = {
  key: string;
  value?: string | undefined;
  description?: string | undefined;
  isSecret: boolean;
  clear?: boolean | undefined;
};

export type PluginEnvVarMasked = {
  key: string;
  description: string;
  isSecret: boolean;
  hasValue: boolean;
  value?: string | undefined;
  maskedPreview?: string | undefined;
};

export type McpServerConfig = {
  transport: McpTransportKind;
  command?: string | undefined;
  args: string[];
  cwd?: string | undefined;
  url?: string | undefined;
  headers: Record<string, string>;
};

export type CustomToolParam = {
  name: string;
  type: CustomToolParamType;
  description: string;
  required: boolean;
  defaultValue?: string | number | boolean | undefined;
  enumValues?: string[] | undefined;
};

export type CustomToolDef = {
  name: string;
  description: string;
  runner: CustomToolRunner;
  params: CustomToolParam[];
  command?: string | undefined;
  args: string[];
  cwd?: string | undefined;
  method?: HttpMethod | undefined;
  url?: string | undefined;
  headers: Record<string, string>;
  bodyTemplate?: string | undefined;
  timeoutSec: number;
};

export type PluginSlashCommand = {
  name: string;
  description: string;
  prompt: string;
  argumentHint?: string | undefined;
};

export type PluginHookDef = {
  event: PluginHookEvent;
  matcher: string;
  command: string;
  description: string;
};

export type PluginBundleConfig = {
  commands: PluginSlashCommand[];
  hooks: PluginHookDef[];
  skillSlugs: string[];
  subagentSlugs: string[];
  mcpServers: Record<string, McpServerConfig>;
};

export type DiscoveredPluginTool = {
  name: string;
  gatewayName: string;
  description: string;
  inputSchema: Record<string, unknown>;
  source: 'mcp' | 'custom' | 'command';
  serverKey?: string | undefined;
};

export type PluginLogEntry = {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'stderr';
  message: string;
};

export type PluginRuntimeState = {
  status: PluginRuntimeStatus;
  lastSyncedAt: string | null;
  lastError: string | null;
  discoveredTools: DiscoveredPluginTool[];
  logs: PluginLogEntry[];
};

export type PluginRecord = {
  slug: string;
  name: string;
  description: string;
  version: string;
  kind: PluginKind;
  enabled: boolean;
  source: PluginSource;
  sourceRef: string | null;
  tags: string[];
  env: PluginEnvVar[];
  mcpConfig: McpServerConfig | null;
  customTools: CustomToolDef[];
  bundle: PluginBundleConfig | null;
  createdAt: string;
  updatedAt: string;
};

export type PluginPublicView = Omit<PluginRecord, 'env'> & {
  env: PluginEnvVarMasked[];
  discoveredTools: DiscoveredPluginTool[];
  runtime: {
    status: PluginRuntimeStatus;
    lastSyncedAt: string | null;
    lastError: string | null;
    toolCount: number;
    logs: PluginLogEntry[];
  };
};

export type PluginTemplateDef = {
  id: string;
  slug: string;
  name: string;
  description: string;
  kind: PluginKind;
  category: string;
  tags: string[];
  requiresConfig: boolean;
  envHints: Array<{
    key: string;
    description: string;
    isSecret: boolean;
    defaultValue?: string | undefined;
  }>;
  mcpConfig: McpServerConfig | null;
  customTools: CustomToolDef[];
  bundle: PluginBundleConfig | null;
};

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const TOOL_NAME_RE = /^[a-z][a-z0-9_-]*$/;

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
  '100.100.100.200',
]);

export function validatePluginSlug(raw: string): Result<string, PluginsError> {
  const slug = raw.trim().toLowerCase();
  if (!slug || slug.length > 64 || !SLUG_RE.test(slug)) {
    return err(
      new PluginsError(
        'invalid_slug',
        'Plugin slug must be 1-64 characters of lowercase letters, digits, and hyphens.',
      ),
    );
  }
  return ok(slug);
}

export function slugifyName(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || 'plugin';
}

export function normalizeRelativeCwd(raw: string | undefined): Result<string | undefined, PluginsError> {
  if (raw === undefined) return ok(undefined);
  const trimmed = raw.trim().replaceAll('\\', '/');
  if (!trimmed || trimmed === '.' || trimmed === './') return ok('.');
  if (trimmed.startsWith('/') || /^[A-Za-z]:/.test(trimmed)) {
    return err(new PluginsError('invalid_cwd', 'Working directory must be relative to the workspace root.'));
  }
  const parts = trimmed.split('/').filter((p) => p && p !== '.');
  if (parts.some((p) => p === '..')) {
    return err(new PluginsError('invalid_cwd', 'Working directory cannot traverse outside the workspace.'));
  }
  return ok(parts.join('/') || '.');
}

export function validateOutboundUrl(raw: string): Result<string, PluginsError> {
  const trimmed = raw.trim();
  if (!trimmed) return err(new PluginsError('invalid_url', 'URL is required.'));
  // Allow template placeholders like {{env.BASE_URL}}/healthz or http://localhost/{{path}}
  const withLeadingScheme = trimmed.replace(/^\{\{[^}]+\}\}/, 'http://placeholder');
  const parseable = withLeadingScheme.replace(/\{\{[^}]+\}\}/g, 'placeholder');
  let parsed: URL;
  try {
    parsed = new URL(parseable);
  } catch {
    return err(new PluginsError('invalid_url', `Invalid URL "${trimmed}".`));
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return err(new PluginsError('invalid_url', 'Only http:// and https:// URLs are permitted.'));
  }
  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_METADATA_HOSTS.has(host) || host.startsWith('169.254.')) {
    return err(new PluginsError('invalid_url', 'Cloud metadata addresses are blocked.'));
  }
  return ok(trimmed);
}

export function validateMcpServerConfig(raw: McpServerConfig): Result<McpServerConfig, PluginsError> {
  if (raw.transport === 'stdio') {
    const command = raw.command?.trim();
    if (!command) {
      return err(new PluginsError('invalid_plugin', 'Stdio MCP server requires a command.'));
    }
    const cwd = normalizeRelativeCwd(raw.cwd);
    if (!cwd.ok) return cwd;
    return ok({
      transport: 'stdio',
      command,
      args: raw.args.map((a) => a.trim()).filter(Boolean),
      cwd: cwd.value,
      headers: {},
    });
  }

  const url = validateOutboundUrl(raw.url ?? '');
  if (!url.ok) return url;
  return ok({
    transport: 'http',
    url: url.value,
    args: [],
    headers: { ...raw.headers },
  });
}

export function validateCustomTools(tools: CustomToolDef[]): Result<CustomToolDef[], PluginsError> {
  const seen = new Set<string>();
  const normalized: CustomToolDef[] = [];
  for (const tool of tools) {
    const name = tool.name.trim().toLowerCase();
    if (!TOOL_NAME_RE.test(name)) {
      return err(
        new PluginsError(
          'invalid_plugin',
          `Invalid tool name "${tool.name}". Use lowercase letters, digits, underscores, or hyphens.`,
        ),
      );
    }
    if (seen.has(name)) {
      return err(new PluginsError('invalid_plugin', `Duplicate custom tool "${name}".`));
    }
    seen.add(name);

    const description = tool.description.trim();
    if (!description) {
      return err(new PluginsError('invalid_plugin', `Tool "${name}" requires a description.`));
    }

    if (tool.runner === 'cli') {
      const command = tool.command?.trim();
      if (!command) {
        return err(new PluginsError('invalid_plugin', `CLI tool "${name}" requires a command.`));
      }
      const cwd = normalizeRelativeCwd(tool.cwd);
      if (!cwd.ok) return cwd;
      normalized.push({
        name,
        description,
        runner: 'cli',
        params: tool.params.map((p) => ({ ...p, name: p.name.trim(), description: p.description.trim() })),
        command,
        args: [...tool.args],
        cwd: cwd.value,
        headers: {},
        timeoutSec: Math.min(120, Math.max(1, Math.round(tool.timeoutSec || 30))),
      });
    } else {
      const url = validateOutboundUrl(tool.url ?? '');
      if (!url.ok) return url;
      normalized.push({
        name,
        description,
        runner: 'http',
        params: tool.params.map((p) => ({ ...p, name: p.name.trim(), description: p.description.trim() })),
        args: [],
        method: tool.method ?? 'GET',
        url: url.value,
        headers: { ...tool.headers },
        bodyTemplate: tool.bodyTemplate,
        timeoutSec: Math.min(120, Math.max(1, Math.round(tool.timeoutSec || 30))),
      });
    }
  }
  return ok(normalized);
}

export function validateBundleConfig(raw: PluginBundleConfig): Result<PluginBundleConfig, PluginsError> {
  const mcpServers: Record<string, McpServerConfig> = {};
  for (const [serverKey, cfg] of Object.entries(raw.mcpServers)) {
    const cleanKey = slugifyName(serverKey);
    const validated = validateMcpServerConfig(cfg);
    if (!validated.ok) return validated;
    mcpServers[cleanKey] = validated.value;
  }
  return ok({
    commands: raw.commands.map((c) => ({
      name: c.name.trim(),
      description: c.description.trim(),
      prompt: c.prompt,
      argumentHint: c.argumentHint?.trim() || undefined,
    })),
    hooks: raw.hooks.map((h) => ({
      event: h.event,
      matcher: h.matcher.trim() || '*',
      command: h.command.trim(),
      description: h.description.trim(),
    })),
    skillSlugs: [...new Set(raw.skillSlugs.map((s) => s.trim()).filter(Boolean))],
    subagentSlugs: [...new Set(raw.subagentSlugs.map((s) => s.trim()).filter(Boolean))],
    mcpServers,
  });
}

export function mergeEnvVars(
  existing: PluginEnvVar[],
  patches: PluginEnvVarPatch[],
): Result<PluginEnvVar[], PluginsError> {
  const existingByKey = new Map(existing.map((e) => [e.key, e]));
  const result: PluginEnvVar[] = [];
  const seen = new Set<string>();

  for (const patch of patches) {
    const key = patch.key.trim();
    if (!ENV_KEY_RE.test(key)) {
      return err(new PluginsError('invalid_plugin', `Invalid environment variable key "${patch.key}".`));
    }
    if (seen.has(key)) continue;
    seen.add(key);

    const prev = existingByKey.get(key);
    let value: string;
    if (patch.clear) {
      value = '';
    } else if (patch.value !== undefined && (patch.value.length > 0 || !patch.isSecret)) {
      value = patch.value;
    } else if (prev) {
      value = prev.value;
    } else {
      value = '';
    }

    result.push({
      key,
      value,
      description: (patch.description ?? prev?.description ?? '').trim(),
      isSecret: patch.isSecret,
    });
  }
  return ok(result);
}

export function maskSecretPreview(value: string): string {
  if (!value) return '';
  if (value.length <= 4) return '••••';
  return `••••••${value.slice(-4)}`;
}

export function maskEnvVars(env: PluginEnvVar[]): PluginEnvVarMasked[] {
  return env.map((item) => {
    const hasValue = item.value.length > 0;
    if (item.isSecret) {
      return {
        key: item.key,
        description: item.description,
        isSecret: true,
        hasValue,
        ...(hasValue ? { maskedPreview: maskSecretPreview(item.value) } : {}),
      };
    }
    return {
      key: item.key,
      description: item.description,
      isSecret: false,
      hasValue,
      value: item.value,
    };
  });
}

/** Scrubs known secret values from log/error text so credentials never leak to UI or MCP. */
export function redactSecrets(input: string, env: PluginEnvVar[]): string {
  let out = input;
  for (const item of env) {
    if (item.isSecret && item.value.length >= 4) {
      out = out.replaceAll(item.value, `[REDACTED:${item.key}]`);
    }
  }
  return out;
}

/** Produces a safe MCP tool name unique to a plugin and tool (`plugin_<slug>__<tool>`). */
export function buildGatewayToolName(pluginSlug: string, toolName: string): string {
  const safeSlug = pluginSlug.replace(/[^a-z0-9_]/gi, '_');
  const safeTool = toolName.replace(/[^a-z0-9_]/gi, '_');
  return `plugin_${safeSlug}__${safeTool}`.slice(0, 64);
}

/** Converts custom tool parameter definitions into a standard JSON Schema object. */
export function customToolToJsonSchema(tool: CustomToolDef): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const param of tool.params) {
    properties[param.name] = {
      type: param.type,
      ...(param.description ? { description: param.description } : {}),
      ...(param.defaultValue !== undefined ? { default: param.defaultValue } : {}),
      ...(param.enumValues && param.enumValues.length > 0 ? { enum: param.enumValues } : {}),
    };
    if (param.required) required.push(param.name);
  }
  return {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
  };
}

/** Builds static tools derived directly from customTools or bundle slash commands. */
export function deriveStaticPluginTools(plugin: PluginRecord): DiscoveredPluginTool[] {
  const tools: DiscoveredPluginTool[] = [];
  if (plugin.kind === 'custom-tools') {
    for (const tool of plugin.customTools) {
      tools.push({
        name: tool.name,
        gatewayName: buildGatewayToolName(plugin.slug, tool.name),
        description: tool.description,
        inputSchema: customToolToJsonSchema(tool),
        source: 'custom',
      });
    }
  }
  if (plugin.kind === 'bundle' && plugin.bundle) {
    for (const cmd of plugin.bundle.commands) {
      const toolName = `command_${slugifyName(cmd.name).replaceAll('-', '_')}`;
      tools.push({
        name: toolName,
        gatewayName: buildGatewayToolName(plugin.slug, toolName),
        description: cmd.description || `Render slash command /${cmd.name}`,
        inputSchema: {
          type: 'object',
          properties: {
            arguments: {
              type: 'string',
              description: cmd.argumentHint ?? 'Optional arguments substituted into the command prompt.',
            },
          },
        },
        source: 'command',
      });
    }
  }
  return tools;
}

export function createPluginRecord(
  input: {
    slug: string;
    name: string;
    description?: string | undefined;
    version?: string | undefined;
    kind: PluginKind;
    enabled?: boolean | undefined;
    source?: PluginSource | undefined;
    sourceRef?: string | null | undefined;
    tags?: string[] | undefined;
    env?: PluginEnvVarPatch[] | undefined;
    mcpConfig?: McpServerConfig | null | undefined;
    customTools?: CustomToolDef[] | undefined;
    bundle?: PluginBundleConfig | null | undefined;
  },
  nowIso: string,
): Result<PluginRecord, PluginsError> {
  const slug = validatePluginSlug(input.slug);
  if (!slug.ok) return slug;

  const name = input.name.trim();
  if (!name || name.length > 80) {
    return err(new PluginsError('invalid_plugin', 'Plugin name must be 1-80 characters.'));
  }

  const env = mergeEnvVars([], input.env ?? []);
  if (!env.ok) return env;

  let mcpConfig: McpServerConfig | null = null;
  let customTools: CustomToolDef[] = [];
  let bundle: PluginBundleConfig | null = null;

  if (input.kind === 'mcp-server') {
    if (!input.mcpConfig) {
      return err(new PluginsError('invalid_plugin', 'MCP server plugin requires mcpConfig.'));
    }
    const validated = validateMcpServerConfig(input.mcpConfig);
    if (!validated.ok) return validated;
    mcpConfig = validated.value;
  } else if (input.kind === 'custom-tools') {
    const validated = validateCustomTools(input.customTools ?? []);
    if (!validated.ok) return validated;
    if (validated.value.length === 0) {
      return err(new PluginsError('invalid_plugin', 'Custom tools plugin requires at least one tool.'));
    }
    customTools = validated.value;
  } else {
    const validated = validateBundleConfig(
      input.bundle ?? {
        commands: [],
        hooks: [],
        skillSlugs: [],
        subagentSlugs: [],
        mcpServers: {},
      },
    );
    if (!validated.ok) return validated;
    bundle = validated.value;
  }

  return ok({
    slug: slug.value,
    name,
    description: (input.description ?? '').trim(),
    version: (input.version ?? '1.0.0').trim() || '1.0.0',
    kind: input.kind,
    enabled: input.enabled ?? true,
    source: input.source ?? 'manual',
    sourceRef: input.sourceRef ?? null,
    tags: [...new Set((input.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))],
    env: env.value,
    mcpConfig,
    customTools,
    bundle,
    createdAt: nowIso,
    updatedAt: nowIso,
  });
}

export function updatePluginRecord(
  current: PluginRecord,
  patch: {
    name?: string | undefined;
    description?: string | undefined;
    version?: string | undefined;
    enabled?: boolean | undefined;
    tags?: string[] | undefined;
    env?: PluginEnvVarPatch[] | undefined;
    mcpConfig?: McpServerConfig | null | undefined;
    customTools?: CustomToolDef[] | undefined;
    bundle?: PluginBundleConfig | null | undefined;
  },
  nowIso: string,
): Result<PluginRecord, PluginsError> {
  const name = patch.name !== undefined ? patch.name.trim() : current.name;
  if (!name || name.length > 80) {
    return err(new PluginsError('invalid_plugin', 'Plugin name must be 1-80 characters.'));
  }

  const env = patch.env !== undefined ? mergeEnvVars(current.env, patch.env) : ok(current.env);
  if (!env.ok) return env;

  let mcpConfig = current.mcpConfig;
  if (patch.mcpConfig !== undefined && current.kind === 'mcp-server') {
    if (!patch.mcpConfig) {
      return err(new PluginsError('invalid_plugin', 'MCP server plugin requires mcpConfig.'));
    }
    const validated = validateMcpServerConfig(patch.mcpConfig);
    if (!validated.ok) return validated;
    mcpConfig = validated.value;
  }

  let customTools = current.customTools;
  if (patch.customTools !== undefined && current.kind === 'custom-tools') {
    const validated = validateCustomTools(patch.customTools);
    if (!validated.ok) return validated;
    if (validated.value.length === 0) {
      return err(new PluginsError('invalid_plugin', 'Custom tools plugin requires at least one tool.'));
    }
    customTools = validated.value;
  }

  let bundle = current.bundle;
  if (patch.bundle !== undefined && current.kind === 'bundle') {
    const validated = validateBundleConfig(
      patch.bundle ?? {
        commands: [],
        hooks: [],
        skillSlugs: [],
        subagentSlugs: [],
        mcpServers: {},
      },
    );
    if (!validated.ok) return validated;
    bundle = validated.value;
  }

  return ok({
    ...current,
    name,
    description: patch.description !== undefined ? patch.description.trim() : current.description,
    version: patch.version !== undefined ? patch.version.trim() || current.version : current.version,
    enabled: patch.enabled ?? current.enabled,
    tags:
      patch.tags !== undefined
        ? [...new Set(patch.tags.map((t) => t.trim().toLowerCase()).filter(Boolean))]
        : current.tags,
    env: env.value,
    mcpConfig,
    customTools,
    bundle,
    updatedAt: nowIso,
  });
}

export function toPluginPublicView(
  plugin: PluginRecord,
  runtime?: PluginRuntimeState,
): PluginPublicView {
  const staticTools = deriveStaticPluginTools(plugin);
  const dynamicTools = runtime?.discoveredTools ?? [];
  const mergedTools = [...staticTools];
  const seen = new Set(mergedTools.map((t) => t.name));
  for (const tool of dynamicTools) {
    if (!seen.has(tool.name)) {
      mergedTools.push(tool);
      seen.add(tool.name);
    }
  }

  const status: PluginRuntimeStatus = !plugin.enabled
    ? 'idle'
    : runtime?.status ?? (plugin.kind === 'custom-tools' ? 'connected' : 'idle');

  return {
    slug: plugin.slug,
    name: plugin.name,
    description: plugin.description,
    version: plugin.version,
    kind: plugin.kind,
    enabled: plugin.enabled,
    source: plugin.source,
    sourceRef: plugin.sourceRef,
    tags: plugin.tags,
    env: maskEnvVars(plugin.env),
    mcpConfig: plugin.mcpConfig,
    customTools: plugin.customTools,
    bundle: plugin.bundle,
    discoveredTools: mergedTools,
    runtime: {
      status,
      lastSyncedAt: runtime?.lastSyncedAt ?? null,
      lastError: runtime?.lastError ?? null,
      toolCount: mergedTools.length,
      logs: runtime?.logs ?? [],
    },
    createdAt: plugin.createdAt,
    updatedAt: plugin.updatedAt,
  };
}

export type ParsedManifestDraft = {
  slug: string;
  name: string;
  description: string;
  version: string;
  kind: PluginKind;
  tags: string[];
  env: PluginEnvVarPatch[];
  mcpConfig: McpServerConfig | null;
  customTools: CustomToolDef[];
  bundle: PluginBundleConfig | null;
};

export type ParsedManifestResult = {
  format: 'mcp-json' | 'claude-plugin' | 'registry-plugin';
  plugins: ParsedManifestDraft[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

function asStringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}

function looksLikeSecretKey(key: string): boolean {
  return /token|secret|key|password|auth|credential|pat/i.test(key);
}

function parseMcpEntry(entry: Record<string, unknown>): {
  config: McpServerConfig;
  env: PluginEnvVarPatch[];
} | null {
  const envMap = asStringRecord(entry['env']);
  const env: PluginEnvVarPatch[] = Object.entries(envMap).map(([key, value]) => ({
    key,
    value: value.startsWith('${') && value.endsWith('}') ? '' : value,
    description: '',
    isSecret: looksLikeSecretKey(key),
  }));

  if (typeof entry['url'] === 'string' && entry['url'].trim()) {
    return {
      config: {
        transport: 'http',
        url: entry['url'].trim(),
        args: [],
        headers: asStringRecord(entry['headers']),
      },
      env,
    };
  }
  if (typeof entry['command'] === 'string' && entry['command'].trim()) {
    return {
      config: {
        transport: 'stdio',
        command: entry['command'].trim(),
        args: asStringArray(entry['args']),
        cwd: typeof entry['cwd'] === 'string' ? entry['cwd'] : undefined,
        headers: {},
      },
      env,
    };
  }
  return null;
}

/**
 * Parses `.mcp.json` (Claude Code / Cursor / Claude Desktop), Claude Code `plugin.json`,
 * or native Skills Registry plugin JSON into normalized drafts ready for installation.
 */
export function parsePluginManifest(raw: string): Result<ParsedManifestResult, PluginsError> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return err(new PluginsError('invalid_manifest', 'Manifest must be valid JSON.'));
  }
  if (!isRecord(parsed)) {
    return err(new PluginsError('invalid_manifest', 'Manifest root must be a JSON object.'));
  }

  // 1. Native Skills Registry plugin JSON (`kind` explicitly set)
  if (
    parsed['kind'] === 'mcp-server' ||
    parsed['kind'] === 'custom-tools' ||
    parsed['kind'] === 'bundle'
  ) {
    const slug = slugifyName(
      typeof parsed['slug'] === 'string'
        ? parsed['slug']
        : typeof parsed['name'] === 'string'
          ? parsed['name']
          : 'imported-plugin',
    );
    const name = typeof parsed['name'] === 'string' && parsed['name'].trim() ? parsed['name'].trim() : slug;
    const rawEnv = Array.isArray(parsed['env']) ? parsed['env'] : [];
    const env: PluginEnvVarPatch[] = [];
    for (const item of rawEnv) {
      if (!isRecord(item) || typeof item['key'] !== 'string') continue;
      env.push({
        key: item['key'],
        value: typeof item['value'] === 'string' ? item['value'] : '',
        description: typeof item['description'] === 'string' ? item['description'] : '',
        isSecret: Boolean(item['isSecret']),
      });
    }
    const rawMcp = parsed['mcpConfig'];
    const parsedMcp = isRecord(rawMcp) ? parseMcpEntry(rawMcp)?.config ?? null : null;

    const rawCustomTools = Array.isArray(parsed['customTools']) ? parsed['customTools'] : [];
    const customTools: CustomToolDef[] = [];
    for (const item of rawCustomTools) {
      if (!isRecord(item) || typeof item['name'] !== 'string' || typeof item['description'] !== 'string') {
        continue;
      }
      const runner: CustomToolRunner = item['runner'] === 'http' ? 'http' : 'cli';
      const rawMethod = item['method'];
      const method: HttpMethod =
        rawMethod === 'POST' ||
        rawMethod === 'PUT' ||
        rawMethod === 'PATCH' ||
        rawMethod === 'DELETE'
          ? rawMethod
          : 'GET';
      const rawParams = Array.isArray(item['params']) ? item['params'] : [];
      const params: CustomToolParam[] = [];
      for (const p of rawParams) {
        if (!isRecord(p) || typeof p['name'] !== 'string') continue;
        const pType: CustomToolParamType =
          p['type'] === 'number' || p['type'] === 'boolean' ? p['type'] : 'string';
        params.push({
          name: p['name'],
          type: pType,
          description: typeof p['description'] === 'string' ? p['description'] : '',
          required: Boolean(p['required']),
          defaultValue:
            typeof p['defaultValue'] === 'string' ||
            typeof p['defaultValue'] === 'number' ||
            typeof p['defaultValue'] === 'boolean'
              ? p['defaultValue']
              : undefined,
          enumValues: Array.isArray(p['enumValues']) ? asStringArray(p['enumValues']) : undefined,
        });
      }
      customTools.push({
        name: item['name'],
        description: item['description'],
        runner,
        params,
        command: typeof item['command'] === 'string' ? item['command'] : undefined,
        args: asStringArray(item['args']),
        cwd: typeof item['cwd'] === 'string' ? item['cwd'] : undefined,
        method,
        url: typeof item['url'] === 'string' ? item['url'] : undefined,
        headers: asStringRecord(item['headers']),
        bodyTemplate: typeof item['bodyTemplate'] === 'string' ? item['bodyTemplate'] : undefined,
        timeoutSec: typeof item['timeoutSec'] === 'number' ? item['timeoutSec'] : 30,
      });
    }

    const rawBundle = parsed['bundle'];
    let bundle: PluginBundleConfig | null = null;
    if (isRecord(rawBundle)) {
      const bundleMcp: Record<string, McpServerConfig> = {};
      if (isRecord(rawBundle['mcpServers'])) {
        for (const [k, v] of Object.entries(rawBundle['mcpServers'])) {
          if (!isRecord(v)) continue;
          const e = parseMcpEntry(v);
          if (e) bundleMcp[slugifyName(k)] = e.config;
        }
      }
      const bCmds: PluginSlashCommand[] = [];
      if (Array.isArray(rawBundle['commands'])) {
        for (const c of rawBundle['commands']) {
          if (!isRecord(c) || typeof c['name'] !== 'string' || typeof c['prompt'] !== 'string') continue;
          bCmds.push({
            name: c['name'],
            description: typeof c['description'] === 'string' ? c['description'] : '',
            prompt: c['prompt'],
            argumentHint: typeof c['argumentHint'] === 'string' ? c['argumentHint'] : undefined,
          });
        }
      }
      const bHooks: PluginHookDef[] = [];
      if (Array.isArray(rawBundle['hooks'])) {
        for (const h of rawBundle['hooks']) {
          if (!isRecord(h) || typeof h['command'] !== 'string') continue;
          const evt = typeof h['event'] === 'string' ? h['event'] : 'pre-tool';
          const validEvent: PluginHookEvent =
            evt === 'pre-tool' ||
            evt === 'post-tool' ||
            evt === 'pre-commit' ||
            evt === 'post-edit' ||
            evt === 'session-start' ||
            evt === 'on-test'
              ? evt
              : 'pre-tool';
          bHooks.push({
            event: validEvent,
            matcher: typeof h['matcher'] === 'string' ? h['matcher'] : '*',
            command: h['command'],
            description: typeof h['description'] === 'string' ? h['description'] : '',
          });
        }
      }
      bundle = {
        commands: bCmds,
        hooks: bHooks,
        skillSlugs: asStringArray(rawBundle['skillSlugs']),
        subagentSlugs: asStringArray(rawBundle['subagentSlugs']),
        mcpServers: bundleMcp,
      };
    }

    return ok({
      format: 'registry-plugin',
      plugins: [
        {
          slug,
          name,
          description: typeof parsed['description'] === 'string' ? parsed['description'] : '',
          version: typeof parsed['version'] === 'string' ? parsed['version'] : '1.0.0',
          kind: parsed['kind'],
          tags: asStringArray(parsed['tags']),
          env,
          mcpConfig: parsedMcp,
          customTools,
          bundle,
        },
      ],
    });
  }

  // 2. `.mcp.json` / Cursor / Claude Desktop format (`{ "mcpServers": { ... } }`)
  if (isRecord(parsed['mcpServers']) && typeof parsed['name'] !== 'string') {
    const drafts: ParsedManifestDraft[] = [];
    for (const [serverName, rawCfg] of Object.entries(parsed['mcpServers'])) {
      if (!isRecord(rawCfg)) continue;
      const entry = parseMcpEntry(rawCfg);
      if (!entry) continue;
      const slug = slugifyName(serverName);
      drafts.push({
        slug,
        name: serverName,
        description: `Imported MCP server (${entry.config.transport})`,
        version: '1.0.0',
        kind: 'mcp-server',
        tags: ['mcp', entry.config.transport],
        env: entry.env,
        mcpConfig: entry.config,
        customTools: [],
        bundle: null,
      });
    }
    if (drafts.length === 0) {
      return err(new PluginsError('invalid_manifest', 'No valid entries found in mcpServers.'));
    }
    return ok({ format: 'mcp-json', plugins: drafts });
  }

  // 3. Claude Code / Agent plugin bundle (`plugin.json`)
  if (typeof parsed['name'] === 'string' && parsed['name'].trim()) {
    const name = parsed['name'].trim();
    const slug = slugifyName(name);
    const mcpServers: Record<string, McpServerConfig> = {};
    const env: PluginEnvVarPatch[] = [];
    const seenEnv = new Set<string>();

    if (isRecord(parsed['mcpServers'])) {
      for (const [key, rawCfg] of Object.entries(parsed['mcpServers'])) {
        if (!isRecord(rawCfg)) continue;
        const entry = parseMcpEntry(rawCfg);
        if (!entry) continue;
        mcpServers[slugifyName(key)] = entry.config;
        for (const e of entry.env) {
          if (!seenEnv.has(e.key)) {
            seenEnv.add(e.key);
            env.push(e);
          }
        }
      }
    }

    const rawCommands = Array.isArray(parsed['commands']) ? parsed['commands'] : [];
    const commands: PluginSlashCommand[] = [];
    for (const item of rawCommands) {
      if (!isRecord(item) || typeof item['name'] !== 'string' || typeof item['prompt'] !== 'string') continue;
      commands.push({
        name: item['name'],
        description: typeof item['description'] === 'string' ? item['description'] : '',
        prompt: item['prompt'],
        argumentHint: typeof item['argumentHint'] === 'string' ? item['argumentHint'] : undefined,
      });
    }

    const rawHooks = Array.isArray(parsed['hooks']) ? parsed['hooks'] : [];
    const hooks: PluginHookDef[] = [];
    for (const item of rawHooks) {
      if (!isRecord(item) || typeof item['command'] !== 'string') continue;
      const evt = typeof item['event'] === 'string' ? item['event'] : 'pre-tool';
      const validEvent: PluginHookEvent =
        evt === 'pre-tool' ||
        evt === 'post-tool' ||
        evt === 'pre-commit' ||
        evt === 'post-edit' ||
        evt === 'session-start' ||
        evt === 'on-test'
          ? evt
          : 'pre-tool';
      hooks.push({
        event: validEvent,
        matcher: typeof item['matcher'] === 'string' ? item['matcher'] : '*',
        command: item['command'],
        description: typeof item['description'] === 'string' ? item['description'] : '',
      });
    }

    return ok({
      format: 'claude-plugin',
      plugins: [
        {
          slug,
          name,
          description: typeof parsed['description'] === 'string' ? parsed['description'] : '',
          version: typeof parsed['version'] === 'string' ? parsed['version'] : '1.0.0',
          kind: 'bundle',
          tags: [...new Set(['bundle', ...asStringArray(parsed['keywords'])])],
          env,
          mcpConfig: null,
          customTools: [],
          bundle: {
            commands,
            hooks,
            skillSlugs: asStringArray(parsed['skills']),
            subagentSlugs: asStringArray(parsed['agents']),
            mcpServers,
          },
        },
      ],
    });
  }

  return err(
    new PluginsError(
      'invalid_manifest',
      'Unrecognized manifest format. Provide .mcp.json, Claude Code plugin.json, or a registry plugin JSON object.',
    ),
  );
}

/** Builds safe, secret-redacted export configs for Unified Gateway, standalone .mcp.json, and Claude Code plugin.json. */
export function buildPluginsExport(
  plugins: PluginPublicView[],
  gatewayUrl: string,
): {
  gatewayUrl: string;
  gatewayConfig: Record<string, unknown>;
  standaloneMcpJson: Record<string, unknown>;
  claudePluginJson: Record<string, unknown>;
  enabledCount: number;
  federatedToolCount: number;
} {
  const enabled = plugins.filter((p) => p.enabled);
  const federatedToolCount = enabled.reduce((acc, p) => acc + p.discoveredTools.length, 0);

  const standaloneServers: Record<string, unknown> = {
    'skills-registry': {
      type: 'http',
      url: gatewayUrl,
    },
  };

  const envExportFor = (plugin: PluginPublicView): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const item of plugin.env) {
      out[item.key] = item.isSecret ? `\${${item.key}}` : (item.value ?? '');
    }
    return out;
  };

  const allCommands: Array<{ name: string; description: string; prompt: string }> = [];
  const allHooks: PluginHookDef[] = [];
  const allSkills = new Set<string>();
  const allSubagents = new Set<string>();

  for (const plugin of enabled) {
    if (plugin.kind === 'mcp-server' && plugin.mcpConfig) {
      const envObj = envExportFor(plugin);
      standaloneServers[plugin.slug] =
        plugin.mcpConfig.transport === 'stdio'
          ? {
              command: plugin.mcpConfig.command,
              args: plugin.mcpConfig.args,
              ...(plugin.mcpConfig.cwd ? { cwd: plugin.mcpConfig.cwd } : {}),
              ...(Object.keys(envObj).length > 0 ? { env: envObj } : {}),
            }
          : {
              type: 'http',
              url: plugin.mcpConfig.url,
              ...(Object.keys(plugin.mcpConfig.headers).length > 0
                ? { headers: plugin.mcpConfig.headers }
                : {}),
            };
    } else if (plugin.kind === 'bundle' && plugin.bundle) {
      for (const [key, cfg] of Object.entries(plugin.bundle.mcpServers)) {
        const envObj = envExportFor(plugin);
        standaloneServers[`${plugin.slug}-${key}`] =
          cfg.transport === 'stdio'
            ? {
                command: cfg.command,
                args: cfg.args,
                ...(cfg.cwd ? { cwd: cfg.cwd } : {}),
                ...(Object.keys(envObj).length > 0 ? { env: envObj } : {}),
              }
            : {
                type: 'http',
                url: cfg.url,
                ...(Object.keys(cfg.headers).length > 0 ? { headers: cfg.headers } : {}),
              };
      }
      for (const cmd of plugin.bundle.commands) {
        allCommands.push({ name: cmd.name, description: cmd.description, prompt: cmd.prompt });
      }
      allHooks.push(...plugin.bundle.hooks);
      for (const s of plugin.bundle.skillSlugs) allSkills.add(s);
      for (const a of plugin.bundle.subagentSlugs) allSubagents.add(a);
    }
  }

  return {
    gatewayUrl,
    gatewayConfig: {
      mcpServers: {
        'skills-registry': {
          type: 'http',
          url: gatewayUrl,
        },
      },
    },
    standaloneMcpJson: {
      mcpServers: standaloneServers,
    },
    claudePluginJson: {
      name: 'local-workspace-plugins',
      version: '1.0.0',
      description: 'Exported plugin bundle from local Skills Registry',
      skills: [...allSkills],
      agents: [...allSubagents],
      commands: allCommands,
      hooks: allHooks,
      mcpServers: standaloneServers,
    },
    enabledCount: enabled.length,
    federatedToolCount,
  };
}
