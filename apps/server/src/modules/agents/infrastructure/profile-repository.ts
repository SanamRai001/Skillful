import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { AgentProfileRepository } from '../application/ports.ts';
import type { AgentProfile } from '../domain/agent-profile.ts';

const StoredProfileSchema = z.object({
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  workspacePath: z.string(),
  capabilities: z.object({
    terminal: z.boolean(),
    processes: z.boolean(),
    browser: z.boolean(),
  }),
  defaultTimeoutSec: z.number().int(),
  skills: z.array(z.string()),
  subagents: z.array(z.string()),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const StoredFileSchema = z.object({
  version: z.literal(1),
  profiles: z.array(StoredProfileSchema),
});

function sortByName(profiles: AgentProfile[]): AgentProfile[] {
  return profiles.toSorted((a, b) => a.name.localeCompare(b.name));
}

function cloneProfile(profile: AgentProfile): AgentProfile {
  return {
    ...profile,
    capabilities: { ...profile.capabilities },
    skills: [...profile.skills],
    subagents: [...profile.subagents],
    createdAt: new Date(profile.createdAt.getTime()),
    updatedAt: new Date(profile.updatedAt.getTime()),
  };
}

export class InMemoryAgentProfileRepository implements AgentProfileRepository {
  protected readonly items = new Map<string, AgentProfile>();

  async list(): Promise<AgentProfile[]> {
    return sortByName([...this.items.values()].map(cloneProfile));
  }

  async findBySlug(slug: string): Promise<AgentProfile | null> {
    const found = this.items.get(slug);
    return found ? cloneProfile(found) : null;
  }

  async save(profile: AgentProfile): Promise<void> {
    this.items.set(profile.slug, cloneProfile(profile));
  }

  async delete(slug: string): Promise<boolean> {
    return this.items.delete(slug);
  }
}

/**
 * Local JSON file store (`<dataDir>/agents.json`) using atomic write-and-rename so agent profiles
 * persist cleanly across localhost restarts.
 */
export class FileAgentProfileRepository extends InMemoryAgentProfileRepository {
  private readonly filePath: string;

  constructor(dataDir: string) {
    super();
    mkdirSync(dataDir, { recursive: true });
    this.filePath = join(dataDir, 'agents.json');
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!existsSync(this.filePath)) return;
    try {
      const raw: unknown = JSON.parse(readFileSync(this.filePath, 'utf8'));
      const parsed = StoredFileSchema.safeParse(raw);
      if (!parsed.success) return;
      for (const item of parsed.data.profiles) {
        this.items.set(item.slug, {
          ...item,
          createdAt: new Date(item.createdAt),
          updatedAt: new Date(item.updatedAt),
        });
      }
    } catch {
      // Ignore corrupt file and start fresh rather than crashing localhost startup.
    }
  }

  private persist(): void {
    const payload = {
      version: 1 as const,
      profiles: sortByName([...this.items.values()]).map((p) => ({
        slug: p.slug,
        name: p.name,
        description: p.description,
        workspacePath: p.workspacePath,
        capabilities: p.capabilities,
        defaultTimeoutSec: p.defaultTimeoutSec,
        skills: p.skills,
        subagents: p.subagents,
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
      })),
    };
    const tmp = `${this.filePath}.tmp`;
    writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
    renameSync(tmp, this.filePath);
  }

  override async save(profile: AgentProfile): Promise<void> {
    await super.save(profile);
    this.persist();
  }

  override async delete(slug: string): Promise<boolean> {
    const removed = await super.delete(slug);
    if (removed) this.persist();
    return removed;
  }
}
