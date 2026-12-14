import { randomUUID } from 'node:crypto';
import { type AgentsDeps, createLocalAgents } from '../modules/agents/index.ts';
import {
  type CatalogDeps,
  createFileCatalog,
  createInMemoryCatalog,
  createPgCatalog,
  createSkill,
  createSubagent,
  nodeHasher,
} from '../modules/catalog/index.ts';
import { createLocalPlugins, type PluginsDeps } from '../modules/plugins/index.ts';
import {
  createInMemoryIdentity,
  createPgIdentity,
  type IdentityDeps,
  type OidcProvider,
  OpenidProvider,
} from '../modules/identity/index.ts';
import {
  createCatalogSkillReader,
  createCatalogSubagentReader,
  createInMemorySearch,
  createPgSearch,
  DisabledEmbedder,
  type Embedder,
  indexSkill,
  indexSubagent,
  OpenAiCompatibleEmbedder,
  type SearchDeps,
  searchEventHandlers,
  TransformersEmbedder,
} from '../modules/search/index.ts';
import {
  type AuditLog,
  type Clock,
  type DomainEvent,
  errorFields,
  systemClock,
} from '../shared-kernel/index.ts';
import { PgAuditLog } from './audit.ts';
import type { Config } from './config.ts';
import type { Sql } from './db.ts';
import { createLogger, type Logger } from './logger.ts';

export type Container = {
  catalog: CatalogDeps;
  identity: IdentityDeps;
  search: SearchDeps;
  /** Localhost agent workbench (profiles, terminals, background processes, browser); undefined in Postgres mode. */
  agents?: AgentsDeps & { close: () => Promise<void> };
  /** Localhost plugins hub & unified MCP gateway; undefined in Postgres mode. */
  plugins?: PluginsDeps & { close: () => Promise<void> };
  audit: AuditLog;
  logger: Logger;
  config: Config;
  /** Undefined when running in zero-config in-memory mode (no DATABASE_URL). */
  sql?: Sql;
  /** True when running with in-memory adapters rather than PostgreSQL. */
  inMemory?: boolean;
};

export type ContainerOptions = {
  embedder?: Embedder;
  logger?: Logger;
  clock?: Clock;
  /** Replaces the OIDC provider built from `config.oidc` (tests); ignored without `config.oidc`. */
  oidc?: OidcProvider;
  /** Local data directory for JSON + blob file persistence when DATABASE_URL is unset. */
  dataDir?: string;
  /** Workspace root directory for local terminal sessions and background processes. */
  workspaceRoot?: string;
  /** Deterministic local user pre-seeded in local no-auth mode so version author lookups resolve across restarts. */
  localUser?: { id: string; login: string; role: 'admin' | 'member' };
};

/** The provider sends the browser back here after single sign-on. */
export function ssoRedirectUri(publicUrl: string): string {
  return `${publicUrl.replace(/\/+$/, '')}/api/auth/sso/callback`;
}

function ssoDeps(config: Config, logger: Logger, override?: OidcProvider): IdentityDeps['sso'] {
  const oidc = config.oidc;
  if (!oidc) return null;
  const provider =
    override ??
    new OpenidProvider({
      issuer: oidc.issuer,
      clientId: oidc.clientId,
      clientSecret: oidc.clientSecret,
      redirectUri: ssoRedirectUri(config.publicUrl),
      scopes: oidc.scopes,
      groupsClaim: oidc.groupsClaim,
      allowInsecure: oidc.allowInsecure,
      logger,
    });
  return {
    issuer: oidc.issuer,
    provider,
    policy: { loginGroup: oidc.loginGroup, adminGroup: oidc.adminGroup },
  };
}

function createEmbedder(config: Config): Embedder {
  if (config.embedder === 'openai-compatible') {
    if (!config.embedderUrl || !config.embedderModel) {
      throw new Error(
        'EMBEDDER_URL and EMBEDDER_MODEL are required for EMBEDDER=openai-compatible',
      );
    }
    return new OpenAiCompatibleEmbedder({ url: config.embedderUrl, model: config.embedderModel });
  }
  return new TransformersEmbedder({ modelDir: config.modelDir, allowRemote: false });
}

/** Composition root: wires every module's ports by hand. Does not start the outbox worker. */
export function buildContainer(config: Config, sql: Sql, opts: ContainerOptions = {}): Container {
  const audit = new PgAuditLog(sql);
  const clock = opts.clock ?? systemClock;
  const logger = opts.logger ?? createLogger(config.logLevel);
  const catalog: CatalogDeps = {
    ...createPgCatalog(sql),
    hasher: nodeHasher,
    ids: { uuid: () => randomUUID() },
    clock,
    audit,
  };
  const identity: IdentityDeps = {
    ...createPgIdentity(sql),
    sso: ssoDeps(config, logger, opts.oidc),
    audit,
    clock,
  };
  const search: SearchDeps = {
    ...createPgSearch(sql),
    embedder: opts.embedder ?? createEmbedder(config),
    skills: createCatalogSkillReader(catalog),
    subagents: createCatalogSubagentReader(catalog),
    minSimilarity: config.searchMinSimilarity,
  };
  return { catalog, identity, search, audit, logger, config, sql };
}

/** In-memory composition root used when DATABASE_URL is not configured. */
export function buildInMemoryContainer(config: Config, opts: ContainerOptions = {}): Container {
  const audit: AuditLog = {
    record: async () => undefined,
  };
  const clock = opts.clock ?? systemClock;
  const logger = opts.logger ?? createLogger(config.logLevel);

  let handlers: Record<string, (payload: Record<string, unknown>) => Promise<void>> = {};
  const dispatch = (events: DomainEvent[]): void => {
    for (const event of events) {
      const handler = handlers[event.type];
      if (!handler) continue;
      handler(event.payload).catch((error: unknown) => {
        logger.warn({ err: errorFields(error), event: event.type }, 'in-memory event failed');
      });
    }
  };

  const catalogStore = opts.dataDir
    ? createFileCatalog(opts.dataDir, dispatch)
    : createInMemoryCatalog(dispatch);
  const catalog: CatalogDeps = {
    ...catalogStore,
    hasher: nodeHasher,
    ids: { uuid: () => randomUUID() },
    clock,
    audit,
  };
  const identity: IdentityDeps = {
    ...createInMemoryIdentity(opts.localUser),
    sso: ssoDeps(config, logger, opts.oidc),
    audit,
    clock,
  };
  const search: SearchDeps = {
    ...createInMemorySearch(),
    embedder: opts.embedder ?? new DisabledEmbedder(),
    skills: createCatalogSkillReader(catalog),
    subagents: createCatalogSubagentReader(catalog),
    minSimilarity: config.searchMinSimilarity,
  };
  handlers = searchEventHandlers(search);

  const agents = createLocalAgents({
    workspaceRoot: opts.workspaceRoot ?? process.cwd(),
    ...(opts.dataDir ? { dataDir: opts.dataDir } : {}),
    clock,
  });

  const actorId = opts.localUser?.id ?? '00000000-0000-4000-8000-000000000001';
  const encoder = new TextEncoder();
  const plugins = createLocalPlugins({
    workspaceRoot: opts.workspaceRoot ?? process.cwd(),
    gatewayUrl: `${config.publicUrl.replace(/\/+$/, '')}/mcp`,
    ...(opts.dataDir ? { dataDir: opts.dataDir } : {}),
    clock,
    catalogSync: {
      syncSkill: async (slug, skillMd) => {
        const res = await createSkill(catalog, {
          slug,
          folder: 'general',
          files: [{ path: 'SKILL.md', bytes: encoder.encode(skillMd) }],
          actorId,
          message: 'Imported from plugin bundle',
          source: null,
          sourceCommit: null,
        });
        if (!res.ok) return false;
        await indexSkill(search, { slug: res.value.slug });
        return true;
      },
      syncSubagent: async (slug, content) => {
        const res = await createSubagent(catalog, {
          slug,
          folder: 'general',
          content,
          actorId,
          message: 'Imported from plugin bundle',
        });
        if (!res.ok) return false;
        await indexSubagent(search, { slug: res.value.slug });
        return true;
      },
    },
  });

  return { catalog, identity, search, agents, plugins, audit, logger, config, inMemory: true };
}
