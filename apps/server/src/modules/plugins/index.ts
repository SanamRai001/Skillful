import { type Clock, systemClock } from '../../shared-kernel/index.ts';
import type { PluginCatalogSyncer, PluginsDeps } from './application/ports.ts';
import { InMemoryPluginEventBus } from './infrastructure/event-bus.ts';
import { GitHubPluginFetcher } from './infrastructure/github-importer.ts';
import { FilePluginRepository, InMemoryPluginRepository } from './infrastructure/plugin-repository.ts';
import { LocalPluginRuntime } from './infrastructure/plugin-runtime.ts';

export { PluginsError, type PluginsErrorCode } from './domain/errors.ts';
export type {
  CustomToolDef,
  CustomToolParam,
  DiscoveredPluginTool,
  McpServerConfig,
  PluginBundleConfig,
  PluginEnvVar,
  PluginEnvVarMasked,
  PluginEnvVarPatch,
  PluginHookDef,
  PluginKind,
  PluginLogEntry,
  PluginPublicView,
  PluginRecord,
  PluginRuntimeState,
  PluginRuntimeStatus,
  PluginSlashCommand,
  PluginSource,
  PluginTemplateDef,
} from './domain/plugin.ts';
export { PLUGIN_TEMPLATES } from './domain/templates.ts';
export type {
  PluginCatalogSyncer,
  PluginEventBus,
  PluginEventPayload,
  PluginGitHubFetcher,
  PluginInvokeResult,
  PluginRepository,
  PluginRuntime,
  PluginsDeps,
} from './application/ports.ts';
export {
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
} from './application/use-cases.ts';

export type LocalPluginsOptions = {
  workspaceRoot: string;
  gatewayUrl: string;
  dataDir?: string | undefined;
  catalogSync?: PluginCatalogSyncer | undefined;
  clock?: Clock | undefined;
};

/** Builds localhost-only Plugins module wiring (file/memory store, live MCP/CLI/HTTP runtime, GitHub importer). */
export function createLocalPlugins(
  opts: LocalPluginsOptions,
): PluginsDeps & { close: () => Promise<void> } {
  const events = new InMemoryPluginEventBus();
  const repo = opts.dataDir ? new FilePluginRepository(opts.dataDir) : new InMemoryPluginRepository();
  const runtime = new LocalPluginRuntime({ workspaceRoot: opts.workspaceRoot, events });
  const github = new GitHubPluginFetcher();
  const clock = opts.clock ?? systemClock;

  return {
    repo,
    runtime,
    events,
    github,
    catalogSync: opts.catalogSync,
    gatewayUrl: opts.gatewayUrl,
    clock,
    close: async () => {
      await runtime.close();
    },
  };
}
