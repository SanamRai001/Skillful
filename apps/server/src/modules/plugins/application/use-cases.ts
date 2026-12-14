import { err, ok, type Result } from '../../../shared-kernel/index.ts';
import { PluginsError } from '../domain/errors.ts';
import {
  buildPluginsExport,
  createPluginRecord,
  type CustomToolDef,
  type DiscoveredPluginTool,
  type McpServerConfig,
  parsePluginManifest,
  type PluginBundleConfig,
  type PluginEnvVarPatch,
  type PluginKind,
  type PluginPublicView,
  type PluginRecord,
  type PluginSource,
  type PluginTemplateDef,
  toPluginPublicView,
  updatePluginRecord,
  validatePluginSlug,
} from '../domain/plugin.ts';
import { PLUGIN_TEMPLATES } from '../domain/templates.ts';
import type { PluginsDeps } from './ports.ts';

function nowIso(deps: PluginsDeps): string {
  return deps.clock.now().toISOString();
}

export async function listPlugins(deps: PluginsDeps): Promise<PluginPublicView[]> {
  const all = await deps.repo.list();
  return all.map((p) => toPluginPublicView(p, deps.runtime.getState(p.slug)));
}

export async function getPlugin(
  deps: PluginsDeps,
  slugRaw: string,
): Promise<Result<PluginPublicView, PluginsError>> {
  const slug = validatePluginSlug(slugRaw);
  if (!slug.ok) return slug;
  const found = await deps.repo.findBySlug(slug.value);
  if (!found) return err(new PluginsError('plugin_not_found', `Plugin "${slug.value}" not found.`));
  return ok(toPluginPublicView(found, deps.runtime.getState(found.slug)));
}

export type CreatePluginInput = {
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
};

export async function createPlugin(
  deps: PluginsDeps,
  input: CreatePluginInput,
): Promise<Result<PluginPublicView, PluginsError>> {
  const created = createPluginRecord(input, nowIso(deps));
  if (!created.ok) return created;

  const existing = await deps.repo.findBySlug(created.value.slug);
  if (existing) {
    return err(new PluginsError('plugin_exists', `Plugin "${created.value.slug}" already exists.`));
  }

  await deps.repo.save(created.value);
  deps.events.publish({ type: 'plugin.changed', slug: created.value.slug });
  return ok(toPluginPublicView(created.value, deps.runtime.getState(created.value.slug)));
}

export type UpdatePluginInput = {
  name?: string | undefined;
  description?: string | undefined;
  version?: string | undefined;
  enabled?: boolean | undefined;
  tags?: string[] | undefined;
  env?: PluginEnvVarPatch[] | undefined;
  mcpConfig?: McpServerConfig | null | undefined;
  customTools?: CustomToolDef[] | undefined;
  bundle?: PluginBundleConfig | null | undefined;
};

export async function updatePlugin(
  deps: PluginsDeps,
  slugRaw: string,
  patch: UpdatePluginInput,
): Promise<Result<PluginPublicView, PluginsError>> {
  const slug = validatePluginSlug(slugRaw);
  if (!slug.ok) return slug;

  const existing = await deps.repo.findBySlug(slug.value);
  if (!existing) {
    return err(new PluginsError('plugin_not_found', `Plugin "${slug.value}" not found.`));
  }

  const updated = updatePluginRecord(existing, patch, nowIso(deps));
  if (!updated.ok) return updated;

  await deps.repo.save(updated.value);
  if (!updated.value.enabled || patch.env !== undefined || patch.mcpConfig !== undefined) {
    await deps.runtime.disconnect(updated.value.slug);
  }
  deps.events.publish({ type: 'plugin.changed', slug: updated.value.slug });
  return ok(toPluginPublicView(updated.value, deps.runtime.getState(updated.value.slug)));
}

export async function togglePlugin(
  deps: PluginsDeps,
  slugRaw: string,
  enabled: boolean,
): Promise<Result<PluginPublicView, PluginsError>> {
  return updatePlugin(deps, slugRaw, { enabled });
}

export async function deletePlugin(
  deps: PluginsDeps,
  slugRaw: string,
): Promise<Result<{ deleted: string }, PluginsError>> {
  const slug = validatePluginSlug(slugRaw);
  if (!slug.ok) return slug;

  const removed = await deps.repo.delete(slug.value);
  if (!removed) {
    return err(new PluginsError('plugin_not_found', `Plugin "${slug.value}" not found.`));
  }
  await deps.runtime.disconnect(slug.value);
  deps.events.publish({ type: 'plugin.removed', slug: slug.value });
  return ok({ deleted: slug.value });
}

export async function syncPlugin(
  deps: PluginsDeps,
  slugRaw: string,
): Promise<Result<PluginPublicView, PluginsError>> {
  const slug = validatePluginSlug(slugRaw);
  if (!slug.ok) return slug;

  const plugin = await deps.repo.findBySlug(slug.value);
  if (!plugin) {
    return err(new PluginsError('plugin_not_found', `Plugin "${slug.value}" not found.`));
  }
  if (!plugin.enabled) {
    return err(new PluginsError('plugin_disabled', `Enable plugin "${plugin.slug}" before syncing.`));
  }

  try {
    const state = await deps.runtime.sync(plugin);
    deps.events.publish({ type: 'plugin.status', slug: plugin.slug, status: state.status });
    return ok(toPluginPublicView(plugin, state));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not sync plugin.';
    return err(new PluginsError('plugin_sync_failed', message));
  }
}

export async function invokePluginTool(
  deps: PluginsDeps,
  slugRaw: string,
  toolName: string,
  args: Record<string, unknown>,
): Promise<
  Result<
    {
      pluginSlug: string;
      toolName: string;
      ok: boolean;
      durationMs: number;
      outputText: string;
      structuredContent?: unknown;
      error: string | null;
    },
    PluginsError
  >
> {
  const slug = validatePluginSlug(slugRaw);
  if (!slug.ok) return slug;

  const plugin = await deps.repo.findBySlug(slug.value);
  if (!plugin) {
    return err(new PluginsError('plugin_not_found', `Plugin "${slug.value}" not found.`));
  }
  if (!plugin.enabled) {
    return err(
      new PluginsError('plugin_disabled', `Plugin "${plugin.slug}" is disabled. Enable it to run tools.`),
    );
  }

  const trimmedTool = toolName.trim();
  if (!trimmedTool) {
    return err(new PluginsError('tool_not_found', 'Tool name is required.'));
  }

  try {
    const result = await deps.runtime.invoke(plugin, trimmedTool, args);
    deps.events.publish({
      type: 'plugin.invoked',
      slug: plugin.slug,
      toolName: trimmedTool,
      ok: result.ok,
    });
    return ok({
      pluginSlug: plugin.slug,
      toolName: trimmedTool,
      ok: result.ok,
      durationMs: result.durationMs,
      outputText: result.outputText,
      ...(result.structuredContent !== undefined
        ? { structuredContent: result.structuredContent }
        : {}),
      error: result.error,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Plugin tool execution failed.';
    deps.events.publish({
      type: 'plugin.invoked',
      slug: plugin.slug,
      toolName: trimmedTool,
      ok: false,
    });
    return err(new PluginsError('plugin_execution_failed', message));
  }
}

export function listPluginTemplates(): PluginTemplateDef[] {
  return [...PLUGIN_TEMPLATES];
}

export async function installPluginTemplate(
  deps: PluginsDeps,
  templateId: string,
  input: {
    slug?: string | undefined;
    name?: string | undefined;
    enabled?: boolean | undefined;
    env?: PluginEnvVarPatch[] | undefined;
    mcpConfig?: McpServerConfig | null | undefined;
  } = {},
): Promise<Result<PluginPublicView, PluginsError>> {
  const template = PLUGIN_TEMPLATES.find((t) => t.id === templateId || t.slug === templateId);
  if (!template) {
    return err(new PluginsError('template_not_found', `Template "${templateId}" not found.`));
  }

  const overrides = new Map((input.env ?? []).map((e) => [e.key, e]));
  const envPatches: PluginEnvVarPatch[] = template.envHints.map((hint) => {
    const provided = overrides.get(hint.key);
    if (provided) {
      return {
        key: hint.key,
        value: provided.value ?? hint.defaultValue ?? '',
        description: provided.description ?? hint.description,
        isSecret: provided.isSecret,
      };
    }
    return {
      key: hint.key,
      value: hint.defaultValue ?? '',
      description: hint.description,
      isSecret: hint.isSecret,
    };
  });
  for (const extra of input.env ?? []) {
    if (!envPatches.some((e) => e.key === extra.key)) {
      envPatches.push(extra);
    }
  }

  return createPlugin(deps, {
    slug: input.slug ?? template.slug,
    name: input.name ?? template.name,
    description: template.description,
    version: '1.0.0',
    kind: template.kind,
    enabled: input.enabled ?? true,
    source: 'template',
    sourceRef: template.id,
    tags: [...template.tags],
    env: envPatches,
    mcpConfig: input.mcpConfig !== undefined ? input.mcpConfig : template.mcpConfig,
    customTools: template.customTools,
    bundle: template.bundle,
  });
}

export type ImportResultSummary = {
  format: 'mcp-json' | 'claude-plugin' | 'registry-plugin' | 'github-repo';
  imported: PluginPublicView[];
  skipped: Array<{ slug: string; reason: string }>;
  syncedSkills: string[];
  syncedSubagents: string[];
};

async function saveDrafts(
  deps: PluginsDeps,
  drafts: Array<{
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
  }>,
  opts: {
    source: PluginSource;
    sourceRef: string | null;
    enabled: boolean;
    overwrite: boolean;
  },
): Promise<{ imported: PluginPublicView[]; skipped: Array<{ slug: string; reason: string }> }> {
  const imported: PluginPublicView[] = [];
  const skipped: Array<{ slug: string; reason: string }> = [];

  const existingList = await Promise.all(drafts.map((draft) => deps.repo.findBySlug(draft.slug)));
  const toSave: PluginRecord[] = [];

  for (const [index, draft] of drafts.entries()) {
    const existing = existingList[index];
    if (existing && !opts.overwrite) {
      skipped.push({ slug: draft.slug, reason: 'Already installed (enable overwrite to replace).' });
      continue;
    }

    const record = createPluginRecord(
      {
        ...draft,
        enabled: opts.enabled,
        source: opts.source,
        sourceRef: opts.sourceRef,
      },
      nowIso(deps),
    );
    if (!record.ok) {
      skipped.push({ slug: draft.slug, reason: record.error.message });
      continue;
    }
    toSave.push(record.value);
  }

  await Promise.all(toSave.map((record) => deps.repo.save(record)));
  for (const record of toSave) {
    deps.events.publish({ type: 'plugin.changed', slug: record.slug });
    imported.push(toPluginPublicView(record, deps.runtime.getState(record.slug)));
  }

  return { imported, skipped };
}

export async function importPluginManifest(
  deps: PluginsDeps,
  input: { raw: string; enabled?: boolean | undefined; overwrite?: boolean | undefined },
): Promise<Result<ImportResultSummary, PluginsError>> {
  const parsed = parsePluginManifest(input.raw);
  if (!parsed.ok) return parsed;

  const { imported, skipped } = await saveDrafts(deps, parsed.value.plugins, {
    source: 'manifest',
    sourceRef: parsed.value.format,
    enabled: input.enabled ?? true,
    overwrite: input.overwrite ?? false,
  });

  return ok({
    format: parsed.value.format,
    imported,
    skipped,
    syncedSkills: [],
    syncedSubagents: [],
  });
}

export async function importPluginFromGitHub(
  deps: PluginsDeps,
  input: {
    repo: string;
    ref?: string | undefined;
    enabled?: boolean | undefined;
    syncCatalog?: boolean | undefined;
    overwrite?: boolean | undefined;
  },
): Promise<Result<ImportResultSummary, PluginsError>> {
  let fetched;
  try {
    fetched = await deps.github.fetch(input.repo, input.ref);
  } catch (error) {
    if (error instanceof PluginsError) return err(error);
    const message = error instanceof Error ? error.message : 'Failed to import GitHub plugin.';
    return err(new PluginsError('github_import_failed', message));
  }

  const syncedSkills: string[] = [];
  const syncedSubagents: string[] = [];
  if (input.syncCatalog !== false && deps.catalogSync) {
    const syncer = deps.catalogSync;
    const [skillFlags, subagentFlags] = await Promise.all([
      Promise.all(fetched.skills.map((s) => syncer.syncSkill(s.slug, s.skillMd))),
      Promise.all(fetched.subagents.map((a) => syncer.syncSubagent(a.slug, a.content))),
    ]);
    for (const [idx, okFlag] of skillFlags.entries()) {
      const slug = fetched.skills[idx]?.slug;
      if (okFlag && slug) syncedSkills.push(slug);
    }
    for (const [idx, okFlag] of subagentFlags.entries()) {
      const slug = fetched.subagents[idx]?.slug;
      if (okFlag && slug) syncedSubagents.push(slug);
    }
  }

  const { imported, skipped } = await saveDrafts(deps, fetched.drafts, {
    source: 'github',
    sourceRef: `${fetched.repo}@${fetched.ref}`,
    enabled: input.enabled ?? true,
    overwrite: input.overwrite ?? false,
  });

  return ok({
    format: 'github-repo',
    imported,
    skipped,
    syncedSkills,
    syncedSubagents,
  });
}

export async function exportPluginsConfig(
  deps: PluginsDeps,
  gatewayUrlOverride?: string,
): Promise<ReturnType<typeof buildPluginsExport>> {
  const plugins = await listPlugins(deps);
  return buildPluginsExport(plugins, gatewayUrlOverride ?? deps.gatewayUrl);
}

export async function getPluginsHubSnapshot(
  deps: PluginsDeps,
  gatewayUrlOverride?: string,
): Promise<{
  workspaceRoot: string;
  gatewayUrl: string;
  plugins: PluginPublicView[];
  templates: PluginTemplateDef[];
}> {
  const plugins = await listPlugins(deps);
  return {
    workspaceRoot: deps.runtime.workspaceRoot,
    gatewayUrl: gatewayUrlOverride ?? deps.gatewayUrl,
    plugins,
    templates: listPluginTemplates(),
  };
}

/** Returns all federated tools from currently enabled plugins for dynamic `/mcp` registration. */
export async function listFederatedPluginTools(
  deps: PluginsDeps,
): Promise<Array<{ plugin: PluginRecord; tool: DiscoveredPluginTool }>> {
  const all = await deps.repo.list();
  return collectFederatedTools(deps, all);
}

/** Synchronous snapshot for per-request MCP server tool registration in local mode. */
export function listFederatedPluginToolsSync(
  deps: PluginsDeps,
): Array<{ plugin: PluginRecord; tool: DiscoveredPluginTool }> {
  const all = deps.repo.listSync ? deps.repo.listSync() : [];
  return collectFederatedTools(deps, all);
}

function collectFederatedTools(
  deps: PluginsDeps,
  all: PluginRecord[],
): Array<{ plugin: PluginRecord; tool: DiscoveredPluginTool }> {
  const out: Array<{ plugin: PluginRecord; tool: DiscoveredPluginTool }> = [];
  for (const plugin of all) {
    if (!plugin.enabled) continue;
    const view = toPluginPublicView(plugin, deps.runtime.getState(plugin.slug));
    for (const tool of view.discoveredTools) {
      out.push({ plugin, tool });
    }
  }
  return out;
}

const STARTER_TEMPLATE_IDS = ['workspace-git', 'local-http-probe', 'fullstack-qa-bundle'] as const;

/** Seeds zero-config local starter plugins on first launch when no plugins exist yet. */
export async function seedStarterPlugins(deps: PluginsDeps): Promise<void> {
  const existing = await deps.repo.list();
  if (existing.length > 0) return;
  await Promise.all(
    STARTER_TEMPLATE_IDS.map((templateId) => installPluginTemplate(deps, templateId, { enabled: true })),
  );
}
