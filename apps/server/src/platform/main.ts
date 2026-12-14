// Server entry point (`node dist/main.js`): migrate (or initialize in-memory demo mode when
// DATABASE_URL is unset), bootstrap the first admin, start the outbox worker when using Postgres,
// and serve HTTP + built SPA on 0.0.0.0:$PORT.
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { bootstrapAdmin, type Principal } from '../modules/identity/index.ts';
import { indexMissingEmbeddings, searchEventHandlers } from '../modules/search/index.ts';
import { errorFields } from '../shared-kernel/index.ts';
import { loadRuntimeConfigOrExit } from './config.ts';
import { buildContainer, buildInMemoryContainer } from './container.ts';
import { createDb } from './db.ts';
import { createHttpApp } from './http/app.ts';
import { findMigrationsDir, migrate } from './migrate.ts';
import { startOutboxWorker } from './outbox-worker.ts';
import { seedLocalWorkspace } from './seed-demo.ts';

const OUTBOX_INTERVAL_MS = 1000;
// Recovery sweep for documents left without an embedding (outbox gave up during an embedder
// outage): once a minute, 20 sequential embeddings, a few seconds on CPU, well within the lease.
const SWEEP_EVERY_MS = 60_000;
const SWEEP_BATCH = 20;
const SHUTDOWN_TIMEOUT_MS = 10_000;
// This file only runs bundled, as apps/server/dist/main.js; the built UI is apps/web/dist.
const WEB_ROOT = fileURLToPath(new URL('../../web/dist', import.meta.url));

const LOCAL_USER = {
  id: '00000000-0000-0000-0000-000000000001',
  login: 'local',
  role: 'admin' as const,
};

const { config, inMemory, dataDir, dynamicOrigin } = loadRuntimeConfigOrExit(process.env);
const sql = inMemory ? undefined : createDb(config.databaseUrl);
const container = sql
  ? buildContainer(config, sql)
  : buildInMemoryContainer(config, {
      ...(dataDir ? { dataDir } : {}),
      localUser: LOCAL_USER,
    });
const { logger } = container;

let worker: { stop: () => Promise<void> } | null = null;
let localPrincipal: Principal | undefined;

if (inMemory) {
  localPrincipal = {
    userId: LOCAL_USER.id,
    login: LOCAL_USER.login,
    role: LOCAL_USER.role,
    via: 'session',
  };
  const { seeded } = await seedLocalWorkspace(container, LOCAL_USER.id);
  logger.info({ dataDir, seeded }, 'local workspace ready (no-auth localhost mode)');
} else if (sql) {
  const applied = await migrate(sql, findMigrationsDir(import.meta.url));
  logger.info({ applied }, 'migrations applied');

  if (config.oidc !== undefined) {
    // Admins come from the provider's admin group; a password admin could not sign in anyway.
    if (config.adminLogin !== undefined || config.adminPassword !== undefined) {
      logger.warn('single sign-on is configured: ADMIN_LOGIN/ADMIN_PASSWORD are ignored');
    }
    logger.info({ issuer: config.oidc.issuer }, 'web sign-in: single sign-on');
  } else if (config.adminLogin !== undefined && config.adminPassword !== undefined) {
    const boot = await bootstrapAdmin(container.identity, {
      login: config.adminLogin,
      password: config.adminPassword,
    });
    if (!boot.ok) throw new Error(`ADMIN_LOGIN/ADMIN_PASSWORD rejected: ${boot.error.message}`);
    if (boot.value) logger.info({ login: config.adminLogin }, 'first admin created');
  } else if (config.adminLogin !== undefined || config.adminPassword !== undefined) {
    logger.warn('set both ADMIN_LOGIN and ADMIN_PASSWORD to create the first admin');
  }

  worker = startOutboxWorker({
    sql,
    handlers: searchEventHandlers(container.search),
    intervalMs: OUTBOX_INTERVAL_MS,
    logger,
    sweep: {
      everyMs: SWEEP_EVERY_MS,
      run: async () => {
        // Bounded: stops after 3 consecutive failures (outage) or 30 s, so it never holds the
        // outbox worker loop for long. Failed `kind:slug` keys are logged, never content.
        const r = await indexMissingEmbeddings(container.search, { limit: SWEEP_BATCH });
        if (r.indexed.length > 0)
          logger.info({ documents: r.indexed.length }, 'search: filled in missing embeddings');
        if (r.failed.length > 0 || r.stoppedEarly !== null)
          logger.warn(
            { failed: r.failed, stoppedEarly: r.stoppedEarly },
            'search: embedding sweep had failures',
          );
      },
    },
  });

  // Loads the model so the first search does not wait for it; failures only get logged.
  container.search.embedder.embedQuery('warm-up').then(
    () => logger.info('embedder ready'),
    (error: unknown) => logger.warn({ err: errorFields(error) }, 'embedder warm-up failed'),
  );
}

const http = createHttpApp(container, {
  webRoot: WEB_ROOT,
  allowIframe: inMemory,
  allowDynamicOrigin: dynamicOrigin,
  allowCrossSiteCookie: inMemory,
  ...(localPrincipal ? { localPrincipal } : {}),
});
const server = serve({ fetch: http.app.fetch, hostname: '0.0.0.0', port: config.port }, (info) =>
  logger.info({ port: info.port, mode: inMemory ? 'local' : 'postgres' }, 'listening'),
);

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');
  setTimeout(() => {
    logger.error('shutdown timed out');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();
  // Stop accepting first; in-flight requests drain while the rest shuts down.
  const drained = new Promise<void>((resolve) => server.close(() => resolve()));
  if (worker) await worker.stop();
  await http.close();
  await drained;
  if (sql) await sql.end({ timeout: 5 });
  logger.info('stopped');
  process.exit(0);
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    shutdown(signal).catch((error: unknown) => {
      logger.error({ err: errorFields(error) }, 'shutdown failed');
      process.exit(1);
    });
  });
}
