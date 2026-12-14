import { describe, expect, it } from 'vite-plus/test';
import { PluginsError } from '../domain/errors.ts';
import type { PluginRecord, PluginRuntimeState } from '../domain/plugin.ts';
import type {
  FetchedGitHubBundle,
  PluginEventPayload,
  PluginInvokeResult,
  PluginsDeps,
} from './ports.ts';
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
  listFederatedPluginTools,
  listFederatedPluginToolsSync,
  listPlugins,
  listPluginTemplates,
  seedStarterPlugins,
  syncPlugin,
  togglePlugin,
  updatePlugin,
} from './use-cases.ts';

function makeFakeDeps(opts?: {
  syncError?: string;
  githubBundle?: FetchedGitHubBundle;
  githubError?: Error;
}) {
  const store = new Map<string, PluginRecord>();
  const states = new Map<string, PluginRuntimeState>();
  const events: PluginEventPayload[] = [];
  const disconnected: string[] = [];
  const syncedSkills: string[] = [];
  const syncedSubagents: string[] = [];

  const deps: PluginsDeps = {
    repo: {
      listSync: () => [...store.values()].toSorted((a, b) => a.slug.localeCompare(b.slug)),
      list: async () => [...store.values()].toSorted((a, b) => a.slug.localeCompare(b.slug)),
      findBySlug: async (slug) => store.get(slug) ?? null,
      save: async (plugin) => {
        store.set(plugin.slug, plugin);
      },
      delete: async (slug) => store.delete(slug),
    },
    runtime: {
      workspaceRoot: '/workspace',
      getState: (slug) => states.get(slug),
      sync: async (plugin) => {
        if (opts?.syncError) throw new Error(opts.syncError);
        const state: PluginRuntimeState = {
          status: 'connected',
          lastSyncedAt: '2026-12-14T00:00:00.000Z',
          lastError: null,
          discoveredTools:
            plugin.kind === 'mcp-server'
              ? [
                  {
                    name: 'search_issues',
                    gatewayName: `plugin_${plugin.slug.replaceAll('-', '_')}__search_issues`,
                    description: 'Search issues',
                    inputSchema: { type: 'object', properties: {} },
                    source: 'mcp',
                  },
                ]
              : [],
          logs: [],
        };
        states.set(plugin.slug, state);
        return state;
      },
      disconnect: async (slug) => {
        disconnected.push(slug);
        states.delete(slug);
      },
      invoke: async (_plugin, toolName, args): Promise<PluginInvokeResult> => ({
        ok: true,
        durationMs: 12,
        outputText: `ran ${toolName} with ${JSON.stringify(args)}`,
        structuredContent: { ran: toolName },
        error: null,
      }),
      close: async () => undefined,
    },
    events: {
      publish: (e) => events.push(e),
      subscribe: () => () => undefined,
    },
    github: {
      fetch: async () => {
        if (opts?.githubError) throw opts.githubError;
        if (opts?.githubBundle) return opts.githubBundle;
        return {
          repo: 'acme/agent-plugin',
          ref: 'main',
          drafts: [
            {
              slug: 'acme-qa',
              name: 'Acme QA',
              description: 'QA bundle',
              version: '1.0.0',
              kind: 'bundle',
              tags: ['github'],
              env: [],
              mcpConfig: null,
              customTools: [],
              bundle: {
                commands: [{ name: 'check', description: 'Check', prompt: 'Check {{arguments}}' }],
                hooks: [],
                skillSlugs: ['acme-style'],
                subagentSlugs: ['acme-reviewer'],
                mcpServers: {},
              },
            },
          ],
          skills: [{ slug: 'acme-style', skillMd: '---\nname: acme-style\ndescription: Style\n---\n' }],
          subagents: [{ slug: 'acme-reviewer', content: '---\nname: acme-reviewer\ndescription: Rev\n---\n' }],
        };
      },
    },
    catalogSync: {
      syncSkill: async (slug) => {
        syncedSkills.push(slug);
        return true;
      },
      syncSubagent: async (slug) => {
        syncedSubagents.push(slug);
        return true;
      },
    },
    gatewayUrl: 'http://localhost:3000/mcp',
    clock: { now: () => new Date('2026-12-14T00:00:00.000Z') },
  };

  return { deps, events, disconnected, syncedSkills, syncedSubagents };
}

describe('plugins application use cases', () => {
  it('supports full plugin CRUD, toggle, sync, invoke, and federation lifecycle', async () => {
    const { deps, disconnected } = makeFakeDeps();

    expect(listPluginTemplates().length).toBeGreaterThan(3);

    const created = await createPlugin(deps, {
      slug: 'my-mcp',
      name: 'My MCP',
      kind: 'mcp-server',
      mcpConfig: { transport: 'stdio', command: 'npx', args: ['-y', 'demo'], cwd: '.', headers: {} },
    });
    expect(created.ok).toBe(true);

    // Duplicate slug rejected
    const dup = await createPlugin(deps, {
      slug: 'my-mcp',
      name: 'Dup',
      kind: 'mcp-server',
      mcpConfig: { transport: 'stdio', command: 'npx', args: [], cwd: '.', headers: {} },
    });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.error.code).toBe('plugin_exists');

    expect((await getPlugin(deps, 'my-mcp')).ok).toBe(true);
    expect((await getPlugin(deps, 'missing')).ok).toBe(false);
    expect((await getPlugin(deps, 'BAD SLUG')).ok).toBe(false);

    const synced = await syncPlugin(deps, 'my-mcp');
    expect(synced.ok).toBe(true);
    if (synced.ok) expect(synced.value.discoveredTools).toHaveLength(1);

    expect((await listFederatedPluginTools(deps)).length).toBe(1);
    expect(listFederatedPluginToolsSync(deps).length).toBe(1);

    const invoked = await invokePluginTool(deps, 'my-mcp', 'search_issues', { q: 'bug' });
    expect(invoked.ok).toBe(true);
    if (invoked.ok) expect(invoked.value.outputText).toContain('search_issues');

    expect((await invokePluginTool(deps, 'my-mcp', '   ', {})).ok).toBe(false);

    // Disabling disconnects runtime and blocks sync/invoke
    const disabled = await togglePlugin(deps, 'my-mcp', false);
    expect(disabled.ok).toBe(true);
    expect(disconnected).toContain('my-mcp');
    expect((await syncPlugin(deps, 'my-mcp')).ok).toBe(false);
    expect((await invokePluginTool(deps, 'my-mcp', 'search_issues', {})).ok).toBe(false);

    const updated = await updatePlugin(deps, 'my-mcp', { name: 'My MCP Renamed' });
    expect(updated.ok).toBe(true);
    expect((await updatePlugin(deps, 'missing', { name: 'x' })).ok).toBe(false);

    expect((await deletePlugin(deps, 'my-mcp')).ok).toBe(true);
    expect((await deletePlugin(deps, 'my-mcp')).ok).toBe(false);
    expect(await listPlugins(deps)).toHaveLength(0);
  });

  it('installs templates, seeds starters once, imports manifests & GitHub bundles, and builds exports', async () => {
    const { deps, syncedSkills, syncedSubagents } = makeFakeDeps();

    await seedStarterPlugins(deps);
    const seededCount = (await listPlugins(deps)).length;
    expect(seededCount).toBe(3);
    // Calling seed again is idempotent
    await seedStarterPlugins(deps);
    expect((await listPlugins(deps)).length).toBe(3);

    expect((await installPluginTemplate(deps, 'nonexistent')).ok).toBe(false);
    const tpl = await installPluginTemplate(deps, 'mcp-github', {
      env: [{ key: 'GITHUB_PERSONAL_ACCESS_TOKEN', value: 'ghp_123456', isSecret: true }],
    });
    expect(tpl.ok).toBe(true);

    const manifestRes = await importPluginManifest(deps, {
      raw: JSON.stringify({
        mcpServers: {
          docs: { url: 'https://mcp.context7.com/mcp' },
        },
      }),
    });
    expect(manifestRes.ok).toBe(true);
    if (manifestRes.ok) expect(manifestRes.value.imported).toHaveLength(1);

    // Duplicate manifest without overwrite is skipped
    const dupManifest = await importPluginManifest(deps, {
      raw: JSON.stringify({ mcpServers: { docs: { url: 'https://mcp.context7.com/mcp' } } }),
      overwrite: false,
    });
    expect(dupManifest.ok).toBe(true);
    if (dupManifest.ok) expect(dupManifest.value.skipped).toHaveLength(1);

    const ghRes = await importPluginFromGitHub(deps, { repo: 'acme/agent-plugin' });
    expect(ghRes.ok).toBe(true);
    if (ghRes.ok) {
      expect(ghRes.value.imported.map((p) => p.slug)).toContain('acme-qa');
      expect(syncedSkills).toEqual(['acme-style']);
      expect(syncedSubagents).toEqual(['acme-reviewer']);
    }

    const exported = await exportPluginsConfig(deps);
    expect(exported.enabledCount).toBeGreaterThan(0);

    const snap = await getPluginsHubSnapshot(deps);
    expect(snap.workspaceRoot).toBe('/workspace');
    expect(snap.plugins.length).toBeGreaterThan(3);
  });

  it('surfaces sync and GitHub import errors cleanly', async () => {
    const { deps } = makeFakeDeps({
      syncError: 'connection refused',
      githubError: new PluginsError('github_import_failed', 'repo not found'),
    });

    await createPlugin(deps, {
      slug: 'broken-mcp',
      name: 'Broken MCP',
      kind: 'mcp-server',
      mcpConfig: { transport: 'http', url: 'http://localhost:9999/mcp', args: [], headers: {} },
    });

    const synced = await syncPlugin(deps, 'broken-mcp');
    expect(synced.ok).toBe(false);
    if (!synced.ok) expect(synced.error.code).toBe('plugin_sync_failed');

    const gh = await importPluginFromGitHub(deps, { repo: 'acme/missing' });
    expect(gh.ok).toBe(false);
    if (!gh.ok) expect(gh.error.code).toBe('github_import_failed');
  });

  it('covers update disconnect, toggle/delete/sync/invoke errors, template overrides, and overwrite imports', async () => {
    const { deps, disconnected, events } = makeFakeDeps();

    // Invalid slugs and missing records across use cases
    expect((await updatePlugin(deps, 'BAD SLUG', { name: 'X' })).ok).toBe(false);
    expect((await togglePlugin(deps, 'BAD SLUG', true)).ok).toBe(false);
    expect((await togglePlugin(deps, 'missing', true)).ok).toBe(false);
    expect((await deletePlugin(deps, 'BAD SLUG')).ok).toBe(false);
    expect((await syncPlugin(deps, 'BAD SLUG')).ok).toBe(false);
    expect((await syncPlugin(deps, 'missing')).ok).toBe(false);
    expect((await invokePluginTool(deps, 'BAD SLUG', 'tool', {})).ok).toBe(false);
    expect((await invokePluginTool(deps, 'missing', 'tool', {})).ok).toBe(false);

    // Template install with custom slug, env override, and duplicate rejection
    const installed = await installPluginTemplate(deps, 'mcp-github', {
      slug: 'custom-gh',
      name: 'Custom GH',
      enabled: true,
      env: [
        { key: 'GITHUB_PERSONAL_ACCESS_TOKEN', value: 'ghp_override', isSecret: true },
        { key: 'EXTRA_VAR', value: 'hello', isSecret: false },
      ],
    });
    expect(installed.ok).toBe(true);
    const dupInstall = await installPluginTemplate(deps, 'mcp-github', { slug: 'custom-gh' });
    expect(dupInstall.ok).toBe(false);
    if (!dupInstall.ok) expect(dupInstall.error.code).toBe('plugin_exists');

    // Updating env or mcpConfig or disabling disconnects the runtime
    const updatedEnv = await updatePlugin(deps, 'custom-gh', {
      env: [{ key: 'EXTRA_VAR', value: 'world', isSecret: false }],
    });
    expect(updatedEnv.ok).toBe(true);
    expect(disconnected).toContain('custom-gh');

    // Invalid update rejected
    expect((await updatePlugin(deps, 'custom-gh', { name: '' })).ok).toBe(false);

    // Invalid manifest rejected
    expect((await importPluginManifest(deps, { raw: '{bad' })).ok).toBe(false);

    // Overwrite manifest updates an existing plugin
    const firstImport = await importPluginManifest(deps, {
      raw: JSON.stringify({ mcpServers: { docs: { url: 'https://mcp.context7.com/mcp' } } }),
    });
    expect(firstImport.ok).toBe(true);
    const overwriteImport = await importPluginManifest(deps, {
      raw: JSON.stringify({ mcpServers: { docs: { url: 'https://mcp.context7.com/v2' } } }),
      overwrite: true,
    });
    expect(overwriteImport.ok).toBe(true);
    if (overwriteImport.ok) expect(overwriteImport.value.imported).toHaveLength(1);

    // GitHub import with syncCatalog: false and overwrite: true
    const gh1 = await importPluginFromGitHub(deps, { repo: 'acme/agent-plugin', syncCatalog: false });
    expect(gh1.ok).toBe(true);
    const gh2 = await importPluginFromGitHub(deps, {
      repo: 'acme/agent-plugin',
      overwrite: true,
      syncCatalog: false,
    });
    expect(gh2.ok).toBe(true);
    const gh3 = await importPluginFromGitHub(deps, {
      repo: 'acme/agent-plugin',
      overwrite: false,
      syncCatalog: false,
    });
    expect(gh3.ok).toBe(true);
    if (gh3.ok) expect(gh3.value.skipped.map((s) => s.slug)).toContain('acme-qa');

    // Generic Error during GitHub fetch and invoke failure/throw paths
    const failingDeps = makeFakeDeps({ githubError: new Error('network timeout') }).deps;
    const ghFail = await importPluginFromGitHub(failingDeps, { repo: 'acme/fail' });
    expect(ghFail.ok).toBe(false);
    if (!ghFail.ok) expect(ghFail.error.message).toContain('network timeout');

    // Test invoke returning ok:false and throwing Error
    const errRuntimeDeps: PluginsDeps = {
      ...deps,
      runtime: {
        ...deps.runtime,
        invoke: async (_p, tool) => {
          if (tool === 'throw_me') throw new Error('boom');
          return { ok: false, durationMs: 5, outputText: '', error: 'tool failed' };
        },
      },
    };
    const resFalse = await invokePluginTool(errRuntimeDeps, 'custom-gh', 'fail_tool', {});
    expect(resFalse.ok).toBe(true);
    if (resFalse.ok) expect(resFalse.value.ok).toBe(false);
    expect(events.some((e) => e.type === 'plugin.invoked')).toBe(true);

    const resThrow = await invokePluginTool(errRuntimeDeps, 'custom-gh', 'throw_me', {});
    expect(resThrow.ok).toBe(false);
    if (!resThrow.ok) expect(resThrow.error.code).toBe('plugin_execution_failed');
  });
});

