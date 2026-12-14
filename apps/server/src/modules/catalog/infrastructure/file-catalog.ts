import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve, sep } from 'node:path';
import { z } from 'zod';
import type { DomainEvent } from '../../../shared-kernel/index.ts';
import type { CatalogDeps } from '../application/deps.ts';
import { ContentHash } from '../domain/content-hash.ts';
import { FilePath } from '../domain/file-path.ts';
import { Folder } from '../domain/folder.ts';
import { SkillManifest, type ManifestEntry } from '../domain/manifest.ts';
import type { SkillVersion } from '../domain/skill.ts';
import { Slug } from '../domain/slug.ts';
import { parseSourceRef, type SkillSource } from '../domain/source.ts';
import type { SubagentVersion } from '../domain/subagent.ts';
import {
  type CatalogPersistence,
  type CatalogSnapshot,
  createInMemoryCatalog,
  type SkillRow,
  type SubagentRow,
} from './in-memory-catalog.ts';

type EventListener = (events: DomainEvent[]) => void;

const HASH_RE = /^[0-9a-f]{64}$/;

const StoredManifestEntrySchema = z.object({
  path: z.string(),
  hash: z.string(),
  size: z.number().int().nonnegative(),
  binary: z.boolean(),
});

const StoredSkillVersionSchema = z.object({
  number: z.number().int().positive(),
  name: z.string(),
  description: z.string(),
  manifest: z.array(StoredManifestEntrySchema),
  authorId: z.string(),
  message: z.string().nullable(),
  createdAt: z.string(),
  restoredFrom: z.number().int().positive().nullable(),
  sourceCommit: z.string().nullable(),
});

const StoredSourceSchema = z.object({
  host: z.literal('github.com'),
  repo: z.string(),
  path: z.string(),
  ref: z.string().nullable(),
  syncedVersion: z.number().int().positive(),
});

const StoredSkillSchema = z.object({
  id: z.string(),
  slug: z.string(),
  folderId: z.string(),
  status: z.enum(['active', 'archived']),
  versions: z.array(StoredSkillVersionSchema).min(1),
  updatedAt: z.string(),
  source: StoredSourceSchema.nullable(),
});

const StoredSubagentVersionSchema = z.object({
  number: z.number().int().positive(),
  name: z.string(),
  description: z.string(),
  tools: z.array(z.string()).nullable(),
  model: z.enum(['inherit', 'sonnet', 'opus', 'haiku']),
  skills: z.array(z.string()),
  contentHash: z.string(),
  size: z.number().int().nonnegative(),
  authorId: z.string(),
  message: z.string().nullable(),
  createdAt: z.string(),
  restoredFrom: z.number().int().positive().nullable(),
});

const StoredSubagentSchema = z.object({
  id: z.string(),
  slug: z.string(),
  folderId: z.string(),
  status: z.enum(['active', 'archived']),
  versions: z.array(StoredSubagentVersionSchema).min(1),
  updatedAt: z.string(),
});

const StoredFolderSchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  status: z.enum(['active', 'archived']),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const RegistryFileSchema = z.object({
  schemaVersion: z.literal(1),
  folders: z.array(StoredFolderSchema),
  skills: z.array(StoredSkillSchema),
  subagents: z.array(StoredSubagentSchema),
});

type RegistryFile = z.infer<typeof RegistryFileSchema>;

function unwrap<T>(
  result: { ok: true; value: T } | { ok: false; error: { message: string } },
): T {
  if (!result.ok) throw new Error(`Corrupt local registry entry: ${result.error.message}`);
  return result.value;
}

/** Validates a SHA-256 hex digest and confines the resolved blob path inside `blobsDir`. */
export function resolveBlobPath(blobsDir: string, hash: string): string {
  if (!HASH_RE.test(hash)) {
    throw new Error('Invalid content hash for blob path');
  }
  const root = resolve(blobsDir);
  const candidate = resolve(root, hash);
  if (!candidate.startsWith(`${root}${sep}`)) {
    throw new Error('Blob path escaped data directory');
  }
  return candidate;
}

function writeFileAtomic(target: string, data: string | Uint8Array): void {
  const dir = dirname(target);
  mkdirSync(dir, { recursive: true });
  const tmp = resolve(dir, `.${basename(target)}.${process.pid}.${randomUUID()}.tmp`);
  writeFileSync(tmp, data);
  renameSync(tmp, target);
}

function serializeSnapshot(snapshot: CatalogSnapshot): RegistryFile {
  return {
    schemaVersion: 1,
    folders: snapshot.folders.map((f) => ({
      id: f.id,
      slug: f.slug.value,
      name: f.name,
      description: f.description,
      status: f.status,
      createdAt: f.createdAt.toISOString(),
      updatedAt: f.updatedAt.toISOString(),
    })),
    skills: snapshot.skills.map((s) => ({
      id: s.id,
      slug: s.slug.value,
      folderId: s.folderId,
      status: s.status,
      updatedAt: s.updatedAt.toISOString(),
      source: s.source ? { ...s.source } : null,
      versions: s.versions.map((v) => ({
        number: v.number,
        name: v.name,
        description: v.description,
        manifest: v.manifest.entries.map((e) => ({
          path: e.path.value,
          hash: e.hash.value,
          size: e.size,
          binary: e.binary,
        })),
        authorId: v.authorId,
        message: v.message,
        createdAt: v.createdAt.toISOString(),
        restoredFrom: v.restoredFrom,
        sourceCommit: v.sourceCommit,
      })),
    })),
    subagents: snapshot.subagents.map((s) => ({
      id: s.id,
      slug: s.slug.value,
      folderId: s.folderId,
      status: s.status,
      updatedAt: s.updatedAt.toISOString(),
      versions: s.versions.map((v) => ({
        number: v.number,
        name: v.name,
        description: v.description,
        tools: v.tools === null ? null : [...v.tools],
        model: v.model,
        skills: [...v.skills],
        contentHash: v.contentHash.value,
        size: v.size,
        authorId: v.authorId,
        message: v.message,
        createdAt: v.createdAt.toISOString(),
        restoredFrom: v.restoredFrom,
      })),
    })),
  };
}

function deserializeSnapshot(raw: unknown): CatalogSnapshot {
  const data = RegistryFileSchema.parse(raw);

  const folders = data.folders.map((f) =>
    Folder.rehydrate({
      id: f.id,
      slug: unwrap(Slug.parse(f.slug)),
      name: f.name,
      description: f.description,
      status: f.status,
      createdAt: new Date(f.createdAt),
      updatedAt: new Date(f.updatedAt),
    }),
  );

  const skills: SkillRow[] = data.skills.map((s) => {
    const versions: SkillVersion[] = s.versions.map((v) => {
      const entries: ManifestEntry[] = v.manifest.map((e) => ({
        path: unwrap(FilePath.parse(e.path)),
        hash: unwrap(ContentHash.parse(e.hash)),
        size: e.size,
        binary: e.binary,
      }));
      return {
        number: v.number,
        name: v.name,
        description: v.description,
        manifest: unwrap(SkillManifest.create(entries)),
        authorId: v.authorId,
        message: v.message,
        createdAt: new Date(v.createdAt),
        restoredFrom: v.restoredFrom,
        sourceCommit: v.sourceCommit,
      };
    });
    let source: SkillSource | null = null;
    if (s.source !== null) {
      const parsedSource = unwrap(parseSourceRef(s.source));
      source = { ...parsedSource, syncedVersion: s.source.syncedVersion };
    }
    return {
      id: s.id,
      slug: unwrap(Slug.parse(s.slug)),
      folderId: s.folderId,
      status: s.status,
      versions,
      updatedAt: new Date(s.updatedAt),
      source,
    };
  });

  const subagents: SubagentRow[] = data.subagents.map((s) => {
    const versions: SubagentVersion[] = s.versions.map((v) => ({
      number: v.number,
      name: v.name,
      description: v.description,
      tools: v.tools === null ? null : [...v.tools],
      model: v.model,
      skills: [...v.skills],
      contentHash: unwrap(ContentHash.parse(v.contentHash)),
      size: v.size,
      authorId: v.authorId,
      message: v.message,
      createdAt: new Date(v.createdAt),
      restoredFrom: v.restoredFrom,
    }));
    return {
      id: s.id,
      slug: unwrap(Slug.parse(s.slug)),
      folderId: s.folderId,
      status: s.status,
      versions,
      updatedAt: new Date(s.updatedAt),
    };
  });

  return { folders, skills, subagents };
}

/**
 * Local file-backed catalog adapter: stores metadata atomically in `<dataDir>/registry.json`
 * and immutable content-addressed file blobs in `<dataDir>/blobs/<sha256>`.
 */
export function createFileCatalog(
  dataDir: string,
  onEvents: EventListener = () => undefined,
): Pick<CatalogDeps, 'skills' | 'blobs' | 'folders' | 'subagents'> {
  const baseDir = resolve(dataDir);
  const blobsDir = resolve(baseDir, 'blobs');
  const stateFile = resolve(baseDir, 'registry.json');

  const persistence: CatalogPersistence = {
    load() {
      if (!existsSync(stateFile)) return null;
      const text = readFileSync(stateFile, 'utf8');
      return deserializeSnapshot(JSON.parse(text));
    },
    save(snapshot) {
      const payload = serializeSnapshot(snapshot);
      writeFileAtomic(stateFile, `${JSON.stringify(payload, null, 2)}\n`);
    },
    getBlob(hash) {
      const blobPath = resolveBlobPath(blobsDir, hash);
      if (!existsSync(blobPath)) return null;
      return new Uint8Array(readFileSync(blobPath));
    },
    putBlobs(blobs) {
      mkdirSync(blobsDir, { recursive: true });
      for (const [hash, bytes] of blobs) {
        const blobPath = resolveBlobPath(blobsDir, hash);
        if (!existsSync(blobPath)) writeFileAtomic(blobPath, bytes);
      }
    },
  };

  return createInMemoryCatalog(onEvents, persistence);
}
