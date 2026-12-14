import type { Clock } from '../../../shared-kernel/index.ts';
import type {
  PluginLogEntry,
  PluginRecord,
  PluginRuntimeState,
  PluginRuntimeStatus,
  ParsedManifestDraft,
} from '../domain/plugin.ts';

export type PluginEventPayload =
  | { type: 'plugin.changed'; slug: string }
  | { type: 'plugin.removed'; slug: string }
  | { type: 'plugin.status'; slug: string; status: PluginRuntimeStatus }
  | { type: 'plugin.log'; slug: string; entry: PluginLogEntry }
  | { type: 'plugin.invoked'; slug: string; toolName: string; ok: boolean };

export type PluginInvokeResult = {
  ok: boolean;
  durationMs: number;
  outputText: string;
  structuredContent?: unknown;
  error: string | null;
};

export interface PluginRepository {
  list(): Promise<PluginRecord[]>;
  listSync?(): PluginRecord[];
  findBySlug(slug: string): Promise<PluginRecord | null>;
  save(plugin: PluginRecord): Promise<void>;
  delete(slug: string): Promise<boolean>;
}

export interface PluginRuntime {
  readonly workspaceRoot: string;
  getState(slug: string): PluginRuntimeState | undefined;
  sync(plugin: PluginRecord): Promise<PluginRuntimeState>;
  disconnect(slug: string): Promise<void>;
  invoke(
    plugin: PluginRecord,
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<PluginInvokeResult>;
  close(): Promise<void>;
}

export interface PluginEventBus {
  publish(event: PluginEventPayload): void;
  subscribe(listener: (event: PluginEventPayload) => void): () => void;
}

export type FetchedGitHubBundle = {
  repo: string;
  ref: string;
  drafts: ParsedManifestDraft[];
  skills: Array<{ slug: string; skillMd: string }>;
  subagents: Array<{ slug: string; content: string }>;
};

export interface PluginGitHubFetcher {
  fetch(repo: string, ref?: string): Promise<FetchedGitHubBundle>;
}

export interface PluginCatalogSyncer {
  syncSkill(slug: string, skillMd: string): Promise<boolean>;
  syncSubagent(slug: string, content: string): Promise<boolean>;
}

export type PluginsDeps = {
  repo: PluginRepository;
  runtime: PluginRuntime;
  events: PluginEventBus;
  github: PluginGitHubFetcher;
  catalogSync?: PluginCatalogSyncer | undefined;
  gatewayUrl: string;
  clock: Clock;
};
