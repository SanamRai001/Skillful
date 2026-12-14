import type { DomainEvent } from '../../../shared-kernel/index.ts';
import type { CatalogDeps } from '../application/deps.ts';
import type {
  BlobStore,
  FolderRepository,
  FolderSummary,
  SkillListFilter,
  SkillRepository,
  SkillSummary,
  SubagentListFilter,
  SubagentRepository,
  SubagentSummary,
} from '../application/ports.ts';
import type { ContentHash } from '../domain/content-hash.ts';
import { CatalogError } from '../domain/errors.ts';
import { Folder, type FolderStatus } from '../domain/folder.ts';
import { Skill, type SkillStatus, type SkillVersion } from '../domain/skill.ts';
import type { Slug } from '../domain/slug.ts';
import type { SkillSource } from '../domain/source.ts';
import { Subagent, type SubagentStatus, type SubagentVersion } from '../domain/subagent.ts';

type EventListener = (events: DomainEvent[]) => void;

export type SkillRow = {
  id: string;
  slug: Slug;
  folderId: string;
  status: SkillStatus;
  versions: SkillVersion[];
  updatedAt: Date;
  source: SkillSource | null;
};

export type SubagentRow = {
  id: string;
  slug: Slug;
  folderId: string;
  status: SubagentStatus;
  versions: SubagentVersion[];
  updatedAt: Date;
};

export type CatalogSnapshot = {
  folders: Folder[];
  skills: SkillRow[];
  subagents: SubagentRow[];
};

export type CatalogPersistence = {
  load(): CatalogSnapshot | null;
  save(snapshot: CatalogSnapshot): void;
  getBlob(hash: string): Uint8Array | null;
  putBlobs(blobs: Map<string, Uint8Array>): void;
};

const SKILL_VERSION_CREATED = 'catalog.skill_version_created';
const SKILL_ARCHIVED = 'catalog.skill_archived';
const SKILL_RESTORED = 'catalog.skill_restored';
const SKILL_MOVED = 'catalog.skill_moved';

const SUBAGENT_VERSION_CREATED = 'catalog.subagent_version_created';
const SUBAGENT_ARCHIVED = 'catalog.subagent_archived';
const SUBAGENT_RESTORED = 'catalog.subagent_restored';
const SUBAGENT_MOVED = 'catalog.subagent_moved';

const copyFolder = (f: Folder): Folder =>
  Folder.rehydrate({
    id: f.id,
    slug: f.slug,
    name: f.name,
    description: f.description,
    status: f.status,
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
  });

const isNewSkillVersion = (skill: Skill, events: DomainEvent[]): boolean =>
  events.some(
    (e) => e.type === SKILL_VERSION_CREATED && e.payload['version'] === skill.currentVersion,
  );

const isNewSubagentVersion = (subagent: Subagent, events: DomainEvent[]): boolean =>
  events.some(
    (e) => e.type === SUBAGENT_VERSION_CREATED && e.payload['version'] === subagent.currentVersion,
  );

const sameIds = (locked: string[], given: { id: string }[]): boolean =>
  locked.toSorted().join() ===
  given
    .map((g) => g.id)
    .toSorted()
    .join();

class MemBlobStore implements BlobStore {
  readonly map = new Map<string, Uint8Array>();

  constructor(private readonly persistence?: CatalogPersistence) {}

  async get(hash: ContentHash): Promise<Uint8Array | null> {
    const cached = this.map.get(hash.value);
    if (cached !== undefined) return cached;
    if (!this.persistence) return null;
    const disk = this.persistence.getBlob(hash.value);
    if (disk !== null) this.map.set(hash.value, disk);
    return disk;
  }

  putAll(blobs: Map<string, Uint8Array>): void {
    for (const [hash, bytes] of blobs) this.map.set(hash, bytes);
    if (this.persistence && blobs.size > 0) this.persistence.putBlobs(blobs);
  }
}

class MemSkillRepository implements SkillRepository {
  readonly rows = new Map<string, SkillRow>();
  private folders: Map<string, Folder>;

  constructor(
    private readonly blobs: MemBlobStore,
    folders: Map<string, Folder>,
    private readonly emit: EventListener,
    private readonly onPersist: () => void,
  ) {
    this.folders = folders;
  }

  async findBySlug(slug: Slug): Promise<Skill | null> {
    const row = [...this.rows.values()].find((r) => r.slug.equals(slug));
    return row ? this.hydrate(row) : null;
  }

  async findById(id: string): Promise<Skill | null> {
    const row = this.rows.get(id);
    return row ? this.hydrate(row) : null;
  }

  async getVersion(skillId: string, n: number): Promise<SkillVersion | null> {
    return this.rows.get(skillId)?.versions.find((v) => v.number === n) ?? null;
  }

  async listVersions(skillId: string): Promise<SkillVersion[]> {
    return [...(this.rows.get(skillId)?.versions ?? [])];
  }

  async listSummaries(filter: SkillListFilter): Promise<SkillSummary[]> {
    return [...this.rows.values()]
      .filter((r) => filter.status === 'all' || r.status === filter.status)
      .map((r) => ({ r, folder: this.requireFolder(r.folderId) }))
      .filter(({ folder }) => filter.folder === null || folder.slug.value === filter.folder)
      .toSorted((a, b) => a.r.slug.value.localeCompare(b.r.slug.value))
      .map(({ r, folder }) => {
        const latest = r.versions.at(-1);
        if (!latest) throw new Error('skill without versions');
        return {
          slug: r.slug.value,
          name: latest.name,
          description: latest.description,
          status: r.status,
          version: latest.number,
          updatedAt: r.updatedAt,
          folder: { slug: folder.slug.value, name: folder.name },
        };
      });
  }

  async listActiveInFolder(folderId: string): Promise<Skill[]> {
    return [...this.rows.values()]
      .filter((r) => r.folderId === folderId && r.status === 'active')
      .map((r) => this.hydrate(r));
  }

  statusesIn(folderId: string): SkillStatus[] {
    return [...this.rows.values()].filter((r) => r.folderId === folderId).map((r) => r.status);
  }

  activeIdsIn(folderId: string): string[] {
    return [...this.rows.values()]
      .filter((r) => r.folderId === folderId && r.status === 'active')
      .map((r) => r.id);
  }

  async save(skill: Skill, blobs: Map<string, Uint8Array>): Promise<void> {
    const events = skill.pullEvents();
    this.check(skill, events);
    this.write(skill, events, blobs);
    this.onPersist();
    if (events.length > 0) this.emit(events);
  }

  async delete(id: string): Promise<void> {
    if (this.rows.delete(id)) this.onPersist();
  }

  check(skill: Skill, events: DomainEvent[]): void {
    const created = isNewSkillVersion(skill, events);
    const row = this.rows.get(skill.id);
    const v = skill.latest;
    if (created && v.number === 1) {
      if ([...this.rows.values()].some((r) => r.slug.equals(skill.slug))) {
        throw new CatalogError('skill_exists', `skill "${skill.slug.value}" already exists`);
      }
    } else if (created) {
      if (!row || row.versions.length !== v.number - 1 || row.status !== 'active') {
        throw new CatalogError(
          'version_conflict',
          `skill "${skill.slug.value}" was modified concurrently`,
        );
      }
    } else if (events.length > 0) {
      const first = events.find((e) => e.type === SKILL_ARCHIVED || e.type === SKILL_RESTORED);
      const previous: SkillStatus = first
        ? first.type === SKILL_ARCHIVED
          ? 'active'
          : 'archived'
        : skill.status;
      if (
        !row ||
        row.status !== previous ||
        row.folderId !== skill.loadedFolderId ||
        row.versions.length !== skill.currentVersion
      ) {
        throw new CatalogError(
          'version_conflict',
          `skill "${skill.slug.value}" was modified concurrently`,
        );
      }
    }
    const placed =
      (created && v.number === 1) ||
      events.some((e) => e.type === SKILL_RESTORED || e.type === SKILL_MOVED);
    if (skill.status === 'active' && placed) this.checkFolderActive(skill.folderId);
  }

  write(skill: Skill, events: DomainEvent[], blobs: Map<string, Uint8Array>): void {
    const row = this.rows.get(skill.id);
    if (isNewSkillVersion(skill, events)) {
      const v = skill.latest;
      if (v.number === 1 || !row) {
        this.rows.set(skill.id, {
          id: skill.id,
          slug: skill.slug,
          folderId: skill.folderId,
          status: skill.status,
          versions: [v],
          updatedAt: skill.updatedAt,
          source: skill.source,
        });
      } else {
        row.versions.push(v);
        row.updatedAt = skill.updatedAt;
        row.source = skill.source;
      }
      this.blobs.putAll(blobs);
      return;
    }
    if (events.length === 0 || !row) return;
    row.status = skill.status;
    row.folderId = skill.folderId;
    row.updatedAt = skill.updatedAt;
  }

  private checkFolderActive(folderId: string): void {
    const folder = this.folders.get(folderId);
    if (!folder) throw new CatalogError('folder_not_found', `folder ${folderId} not found`);
    if (folder.status === 'archived') {
      throw new CatalogError('folder_archived', `folder "${folder.slug.value}" is archived`);
    }
  }

  private requireFolder(folderId: string): Folder {
    const folder = this.folders.get(folderId);
    if (!folder) throw new Error(`folder ${folderId} is missing`);
    return folder;
  }

  private hydrate(row: SkillRow): Skill {
    const latest = row.versions.at(-1);
    if (!latest) throw new Error('skill without versions');
    return Skill.rehydrate({
      id: row.id,
      slug: row.slug,
      folderId: row.folderId,
      status: row.status,
      latest,
      updatedAt: row.updatedAt,
      source: row.source,
    });
  }
}

class MemSubagentRepository implements SubagentRepository {
  readonly rows = new Map<string, SubagentRow>();

  constructor(
    private readonly blobs: MemBlobStore,
    private readonly folders: Map<string, Folder>,
    private readonly emit: EventListener,
    private readonly onPersist: () => void,
  ) {}

  async findBySlug(slug: Slug): Promise<Subagent | null> {
    const row = [...this.rows.values()].find((r) => r.slug.equals(slug));
    return row ? this.hydrate(row) : null;
  }

  async findById(id: string): Promise<Subagent | null> {
    const row = this.rows.get(id);
    return row ? this.hydrate(row) : null;
  }

  async getVersion(subagentId: string, n: number): Promise<SubagentVersion | null> {
    return this.rows.get(subagentId)?.versions.find((v) => v.number === n) ?? null;
  }

  async listVersions(subagentId: string): Promise<SubagentVersion[]> {
    return [...(this.rows.get(subagentId)?.versions ?? [])];
  }

  async listSummaries(filter: SubagentListFilter): Promise<SubagentSummary[]> {
    return [...this.rows.values()]
      .filter((r) => filter.status === 'all' || r.status === filter.status)
      .map((r) => ({ r, folder: this.requireFolder(r.folderId) }))
      .filter(({ folder }) => filter.folder === null || folder.slug.value === filter.folder)
      .toSorted((a, b) => a.r.slug.value.localeCompare(b.r.slug.value))
      .map(({ r, folder }) => {
        const latest = r.versions.at(-1);
        if (!latest) throw new Error('subagent without versions');
        return {
          slug: r.slug.value,
          name: latest.name,
          description: latest.description,
          status: r.status,
          version: latest.number,
          updatedAt: r.updatedAt,
          folder: { slug: folder.slug.value, name: folder.name },
          model: latest.model,
          tools: latest.tools === null ? null : [...latest.tools],
          skills: [...latest.skills],
        };
      });
  }

  async listActiveInFolder(folderId: string): Promise<Subagent[]> {
    return [...this.rows.values()]
      .filter((r) => r.folderId === folderId && r.status === 'active')
      .toSorted((a, b) => a.slug.value.localeCompare(b.slug.value))
      .map((r) => this.hydrate(r));
  }

  async usedBy(skillSlug: string): Promise<string[]> {
    return [...this.rows.values()]
      .filter((r) => {
        const latest = r.versions.at(-1);
        return r.status === 'active' && latest !== undefined && latest.skills.includes(skillSlug);
      })
      .map((r) => r.slug.value)
      .toSorted();
  }

  activeIdsIn(folderId: string): string[] {
    return [...this.rows.values()]
      .filter((r) => r.folderId === folderId && r.status === 'active')
      .map((r) => r.id);
  }

  async save(subagent: Subagent, blobs: Map<string, Uint8Array>): Promise<void> {
    const events = subagent.pullEvents();
    this.check(subagent, events);
    this.write(subagent, events, blobs);
    this.onPersist();
    if (events.length > 0) this.emit(events);
  }

  async delete(id: string): Promise<void> {
    if (this.rows.delete(id)) this.onPersist();
  }

  check(subagent: Subagent, events: DomainEvent[]): void {
    const created = isNewSubagentVersion(subagent, events);
    const row = this.rows.get(subagent.id);
    const v = subagent.latest;
    if (created && v.number === 1) {
      if ([...this.rows.values()].some((r) => r.slug.equals(subagent.slug))) {
        throw new CatalogError(
          'subagent_exists',
          `subagent "${subagent.slug.value}" already exists`,
        );
      }
    } else if (created) {
      if (!row || row.versions.length !== v.number - 1 || row.status !== 'active') {
        throw new CatalogError(
          'version_conflict',
          `subagent "${subagent.slug.value}" was modified concurrently`,
        );
      }
    } else if (events.length > 0) {
      const first = events.find(
        (e) => e.type === SUBAGENT_ARCHIVED || e.type === SUBAGENT_RESTORED,
      );
      const previous: SubagentStatus = first
        ? first.type === SUBAGENT_ARCHIVED
          ? 'active'
          : 'archived'
        : subagent.status;
      if (
        !row ||
        row.status !== previous ||
        row.folderId !== subagent.loadedFolderId ||
        row.versions.length !== subagent.currentVersion
      ) {
        throw new CatalogError(
          'version_conflict',
          `subagent "${subagent.slug.value}" was modified concurrently`,
        );
      }
    }
    const placed =
      (created && v.number === 1) ||
      events.some((e) => e.type === SUBAGENT_RESTORED || e.type === SUBAGENT_MOVED);
    if (subagent.status === 'active' && placed) this.checkFolderActive(subagent.folderId);
  }

  write(subagent: Subagent, events: DomainEvent[], blobs: Map<string, Uint8Array>): void {
    const row = this.rows.get(subagent.id);
    if (isNewSubagentVersion(subagent, events)) {
      const v = subagent.latest;
      if (v.number === 1 || !row) {
        this.rows.set(subagent.id, {
          id: subagent.id,
          slug: subagent.slug,
          folderId: subagent.folderId,
          status: subagent.status,
          versions: [v],
          updatedAt: subagent.updatedAt,
        });
      } else {
        row.versions.push(v);
        row.updatedAt = subagent.updatedAt;
      }
      this.blobs.putAll(blobs);
      return;
    }
    if (events.length === 0 || !row) return;
    row.status = subagent.status;
    row.folderId = subagent.folderId;
    row.updatedAt = subagent.updatedAt;
  }

  private checkFolderActive(folderId: string): void {
    const folder = this.folders.get(folderId);
    if (!folder) throw new CatalogError('folder_not_found', `folder ${folderId} not found`);
    if (folder.status === 'archived') {
      throw new CatalogError('folder_archived', `folder "${folder.slug.value}" is archived`);
    }
  }

  private requireFolder(folderId: string): Folder {
    const folder = this.folders.get(folderId);
    if (!folder) throw new Error(`folder ${folderId} is missing`);
    return folder;
  }

  private hydrate(row: SubagentRow): Subagent {
    const latest = row.versions.at(-1);
    if (!latest) throw new Error('subagent without versions');
    return Subagent.rehydrate({
      id: row.id,
      slug: row.slug,
      folderId: row.folderId,
      status: row.status,
      latest,
      updatedAt: row.updatedAt,
    });
  }
}

class MemFolderRepository implements FolderRepository {
  constructor(
    private readonly rows: Map<string, Folder>,
    private readonly skills: MemSkillRepository,
    private readonly subagents: MemSubagentRepository,
    private readonly emit: EventListener,
    private readonly onPersist: () => void,
  ) {}

  async findBySlug(slug: Slug): Promise<Folder | null> {
    const row = [...this.rows.values()].find((f) => f.slug.equals(slug));
    return row ? copyFolder(row) : null;
  }

  async findById(id: string): Promise<Folder | null> {
    const row = this.rows.get(id);
    return row ? copyFolder(row) : null;
  }

  async list(status: FolderStatus | 'all'): Promise<FolderSummary[]> {
    return [...this.rows.values()]
      .filter((f) => status === 'all' || f.status === status)
      .toSorted((a, b) => a.name.localeCompare(b.name) || a.slug.value.localeCompare(b.slug.value))
      .map((f) => {
        const statuses = this.skills.statusesIn(f.id);
        return {
          slug: f.slug.value,
          name: f.name,
          description: f.description,
          status: f.status,
          skills: {
            active: statuses.filter((s) => s === 'active').length,
            archived: statuses.filter((s) => s === 'archived').length,
          },
        };
      });
  }

  async save(folder: Folder, loadedStatus: FolderStatus = folder.status): Promise<void> {
    const clash = [...this.rows.values()].find(
      (f) => f.slug.equals(folder.slug) && f.id !== folder.id,
    );
    if (clash) {
      throw new CatalogError('folder_exists', `folder "${folder.slug.value}" already exists`);
    }
    const row = this.rows.get(folder.id);
    if (row && row.status !== loadedStatus) {
      throw new CatalogError(
        'version_conflict',
        `folder "${folder.slug.value}" was modified concurrently`,
      );
    }
    this.rows.set(folder.id, copyFolder(folder));
    this.onPersist();
  }

  async archiveWithSkills(folder: Folder, skills: Skill[], subagents: Subagent[]): Promise<void> {
    const row = this.rows.get(folder.id);
    if (!row || row.status !== 'active') {
      throw new CatalogError(
        'version_conflict',
        `folder "${folder.slug.value}" was modified concurrently`,
      );
    }
    if (!sameIds(this.skills.activeIdsIn(folder.id), skills)) {
      throw new CatalogError(
        'version_conflict',
        `folder "${folder.slug.value}" was modified concurrently`,
      );
    }
    if (!sameIds(this.subagents.activeIdsIn(folder.id), subagents)) {
      throw new CatalogError(
        'version_conflict',
        `folder "${folder.slug.value}" was modified concurrently`,
      );
    }
    const skillEvents = skills.map((s) => s.pullEvents());
    const subagentEvents = subagents.map((s) => s.pullEvents());
    skills.forEach((s, i) => this.skills.check(s, skillEvents[i] ?? []));
    subagents.forEach((s, i) => this.subagents.check(s, subagentEvents[i] ?? []));
    skills.forEach((s, i) => this.skills.write(s, skillEvents[i] ?? [], new Map()));
    subagents.forEach((s, i) => this.subagents.write(s, subagentEvents[i] ?? [], new Map()));
    this.rows.set(folder.id, copyFolder(folder));
    this.onPersist();
    const allEvents = [...skillEvents.flat(), ...subagentEvents.flat()];
    if (allEvents.length > 0) this.emit(allEvents);
  }

  async deleteWithArchived(
    folderId: string,
  ): Promise<{ deletedSkills: number; deletedSubagents: number }> {
    const row = this.rows.get(folderId);
    if (!row) throw new CatalogError('folder_not_found', `folder ${folderId} not found`);
    if (row.status !== 'archived') {
      throw new CatalogError(
        'not_archived',
        `folder "${row.slug.value}" must be archived before deleting`,
      );
    }
    if (
      this.skills.activeIdsIn(folderId).length > 0 ||
      this.subagents.activeIdsIn(folderId).length > 0
    ) {
      throw new CatalogError(
        'not_archived',
        `folder "${row.slug.value}" still contains active items`,
      );
    }
    let deletedSkills = 0;
    for (const [id, skill] of this.skills.rows) {
      if (skill.folderId === folderId) {
        this.skills.rows.delete(id);
        deletedSkills++;
      }
    }
    let deletedSubagents = 0;
    for (const [id, subagent] of this.subagents.rows) {
      if (subagent.folderId === folderId) {
        this.subagents.rows.delete(id);
        deletedSubagents++;
      }
    }
    this.rows.delete(folderId);
    this.onPersist();
    return { deletedSkills, deletedSubagents };
  }
}

const noop = (): void => undefined;

export function createInMemoryCatalog(
  onEvents: EventListener = noop,
  persistence?: CatalogPersistence,
): Pick<CatalogDeps, 'skills' | 'blobs' | 'folders' | 'subagents'> {
  const blobs = new MemBlobStore(persistence);
  const folderRows = new Map<string, Folder>();
  let persist: () => void = noop;
  const onPersist = (): void => persist();
  const skills = new MemSkillRepository(blobs, folderRows, onEvents, onPersist);
  const subagents = new MemSubagentRepository(blobs, folderRows, onEvents, onPersist);
  const folders = new MemFolderRepository(folderRows, skills, subagents, onEvents, onPersist);

  if (persistence) {
    const initial = persistence.load();
    if (initial) {
      for (const folder of initial.folders) folderRows.set(folder.id, copyFolder(folder));
      for (const skill of initial.skills) skills.rows.set(skill.id, skill);
      for (const subagent of initial.subagents) subagents.rows.set(subagent.id, subagent);
    }
    persist = () => {
      persistence.save({
        folders: [...folderRows.values()],
        skills: [...skills.rows.values()],
        subagents: [...subagents.rows.values()],
      });
    };
  }

  return { skills, blobs, folders, subagents };
}
