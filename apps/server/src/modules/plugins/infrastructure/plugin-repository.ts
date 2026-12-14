import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PluginRepository } from '../application/ports.ts';
import type { PluginRecord } from '../domain/plugin.ts';

function isPluginRecordLike(value: unknown): value is PluginRecord {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Partial<PluginRecord>;
  return (
    typeof r.slug === 'string' &&
    r.slug.length > 0 &&
    typeof r.name === 'string' &&
    (r.kind === 'mcp-server' || r.kind === 'custom-tools' || r.kind === 'bundle') &&
    typeof r.enabled === 'boolean' &&
    Array.isArray(r.tags) &&
    Array.isArray(r.env) &&
    Array.isArray(r.customTools) &&
    typeof r.createdAt === 'string' &&
    typeof r.updatedAt === 'string'
  );
}

function clonePlugin(p: PluginRecord): PluginRecord {
  return {
    slug: p.slug,
    name: p.name,
    description: p.description,
    version: p.version,
    kind: p.kind,
    enabled: p.enabled,
    source: p.source,
    sourceRef: p.sourceRef,
    tags: [...p.tags],
    env: p.env.map((e) => ({
      key: e.key,
      value: e.value,
      description: e.description,
      isSecret: e.isSecret,
    })),
    mcpConfig: p.mcpConfig
      ? {
          transport: p.mcpConfig.transport,
          command: p.mcpConfig.command,
          args: [...p.mcpConfig.args],
          cwd: p.mcpConfig.cwd,
          url: p.mcpConfig.url,
          headers: { ...p.mcpConfig.headers },
        }
      : null,
    customTools: p.customTools.map((t) => ({
      name: t.name,
      description: t.description,
      runner: t.runner,
      params: t.params.map((param) => ({
        name: param.name,
        type: param.type,
        description: param.description,
        required: param.required,
        defaultValue: param.defaultValue,
        enumValues: param.enumValues ? [...param.enumValues] : undefined,
      })),
      command: t.command,
      args: [...t.args],
      cwd: t.cwd,
      method: t.method,
      url: t.url,
      headers: { ...t.headers },
      bodyTemplate: t.bodyTemplate,
      timeoutSec: t.timeoutSec,
    })),
    bundle: p.bundle
      ? {
          commands: p.bundle.commands.map((c) => ({
            name: c.name,
            description: c.description,
            prompt: c.prompt,
            argumentHint: c.argumentHint,
          })),
          hooks: p.bundle.hooks.map((h) => ({
            event: h.event,
            matcher: h.matcher,
            command: h.command,
            description: h.description,
          })),
          skillSlugs: [...p.bundle.skillSlugs],
          subagentSlugs: [...p.bundle.subagentSlugs],
          mcpServers: Object.fromEntries(
            Object.entries(p.bundle.mcpServers).map(([k, cfg]) => [
              k,
              {
                transport: cfg.transport,
                command: cfg.command,
                args: [...cfg.args],
                cwd: cfg.cwd,
                url: cfg.url,
                headers: { ...cfg.headers },
              },
            ]),
          ),
        }
      : null,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

export class InMemoryPluginRepository implements PluginRepository {
  protected readonly items = new Map<string, PluginRecord>();

  listSync(): PluginRecord[] {
    return [...this.items.values()]
      .toSorted((a, b) => a.slug.localeCompare(b.slug))
      .map(clonePlugin);
  }

  async list(): Promise<PluginRecord[]> {
    return this.listSync();
  }

  async findBySlug(slug: string): Promise<PluginRecord | null> {
    const found = this.items.get(slug);
    return found ? clonePlugin(found) : null;
  }

  async save(plugin: PluginRecord): Promise<void> {
    this.items.set(plugin.slug, clonePlugin(plugin));
  }

  async delete(slug: string): Promise<boolean> {
    return this.items.delete(slug);
  }
}

export class FilePluginRepository extends InMemoryPluginRepository {
  private readonly filePath: string;

  constructor(dataDir: string) {
    super();
    mkdirSync(dataDir, { recursive: true });
    this.filePath = join(dataDir, 'plugins.json');
    this.load();
  }

  private load(): void {
    if (!existsSync(this.filePath)) return;
    try {
      const raw: unknown = JSON.parse(readFileSync(this.filePath, 'utf8'));
      if (typeof raw !== 'object' || raw === null || !('plugins' in raw)) return;
      const pluginsField = raw.plugins;
      if (Array.isArray(pluginsField)) {
        for (const item of pluginsField) {
          if (isPluginRecordLike(item)) {
            this.items.set(item.slug, clonePlugin(item));
          }
        }
      }
    } catch {
      // Ignore corrupt local file on boot and start fresh.
    }
  }

  private persist(): void {
    const payload = JSON.stringify(
      {
        version: 1,
        plugins: [...this.items.values()].toSorted((a, b) => a.slug.localeCompare(b.slug)),
      },
      null,
      2,
    );
    const tmp = `${this.filePath}.tmp`;
    writeFileSync(tmp, payload, { encoding: 'utf8', mode: 0o600 });
    renameSync(tmp, this.filePath);
  }

  override async save(plugin: PluginRecord): Promise<void> {
    await super.save(plugin);
    this.persist();
  }

  override async delete(slug: string): Promise<boolean> {
    const removed = await super.delete(slug);
    if (removed) this.persist();
    return removed;
  }
}
