import {
  type LibraryBackupBundle,
  type LibraryBackupFile,
  LibraryImportRequest,
  type LibraryImportResponse,
} from '@skills/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../../../../platform/http/env.ts';
import { readJson } from '../../../../platform/http/request.ts';
import { limitBody } from '../../../../platform/http/security.ts';
import { archiveSkill, restoreSkill } from '../../application/commands/archive.ts';
import { createSkill } from '../../application/commands/create-skill.ts';
import {
  archiveFolder,
  createFolder,
  restoreFolder,
  updateFolder,
} from '../../application/commands/folders.ts';
import { moveSkill } from '../../application/commands/move-skill.ts';
import { publishVersion } from '../../application/commands/publish-version.ts';
import {
  archiveSubagent,
  createSubagent,
  moveSubagent,
  publishSubagent,
  restoreSubagent,
} from '../../application/commands/subagents.ts';
import type { CatalogDeps } from '../../application/deps.ts';
import type { FileInput } from '../../application/file-input.ts';
import { getSkillFile } from '../../application/queries/get-file.ts';
import { getSkill } from '../../application/queries/get-skill.ts';
import { listFolders } from '../../application/queries/list-folders.ts';
import { listSkills } from '../../application/queries/list-skills.ts';
import { getSubagent, listSubagents } from '../../application/queries/subagents.ts';

/** 15 MiB cap for importing a multi-skill local backup bundle. */
export const LIBRARY_IMPORT_BODY_LIMIT = 15 * 1024 * 1024;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function decodeBackupFile(file: LibraryBackupFile): FileInput {
  if (file.encoding === 'base64') {
    const buf = Buffer.from(file.content, 'base64');
    return { path: file.path, bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) };
  }
  return { path: file.path, bytes: encoder.encode(file.content) };
}

async function runSequential<T>(items: readonly T[], fn: (item: T) => Promise<void>): Promise<void> {
  await items.reduce<Promise<void>>(
    (prev, item) => prev.then(() => fn(item)),
    Promise.resolve(),
  );
}

async function exportOneSkill(
  deps: CatalogDeps,
  slug: string,
): Promise<LibraryBackupBundle['skills'][number] | null> {
  const detail = await getSkill(deps, { slug });
  if (!detail.ok) return null;
  const loadedFiles = await Promise.all(
    detail.value.files.map((f) =>
      getSkillFile(deps, {
        slug: detail.value.slug,
        path: f.path,
        version: detail.value.version,
      }),
    ),
  );
  const files: LibraryBackupFile[] = [
    { path: 'SKILL.md', encoding: 'utf8', content: detail.value.skillMd },
  ];
  for (const loaded of loadedFiles) {
    if (!loaded.ok) continue;
    if (loaded.value.binary) {
      files.push({
        path: loaded.value.path,
        encoding: 'base64',
        content: Buffer.from(loaded.value.bytes).toString('base64'),
      });
    } else {
      files.push({
        path: loaded.value.path,
        encoding: 'utf8',
        content: decoder.decode(loaded.value.bytes),
      });
    }
  }
  return {
    slug: detail.value.slug,
    folder: detail.value.folder.slug,
    status: detail.value.status,
    files,
  };
}

async function buildBundle(deps: CatalogDeps): Promise<LibraryBackupBundle> {
  const [folders, skillSummaries, subagentSummaries] = await Promise.all([
    listFolders(deps, { status: 'all' }),
    listSkills(deps, { status: 'all' }),
    listSubagents(deps, { status: 'all' }),
  ]);

  const exportedSkills = await Promise.all(
    skillSummaries.map((summary) => exportOneSkill(deps, summary.slug)),
  );
  const exportedSubagents = await Promise.all(
    subagentSummaries.map(async (summary) => {
      const detail = await getSubagent(deps, { slug: summary.slug });
      if (!detail.ok) return null;
      return {
        slug: detail.value.slug,
        folder: detail.value.folder.slug,
        status: detail.value.status,
        content: detail.value.content,
      };
    }),
  );

  return {
    schemaVersion: 1,
    exportedAt: deps.clock.now().toISOString(),
    folders: folders.map((f) => ({
      slug: f.slug,
      name: f.name,
      description: f.description,
      status: f.status,
    })),
    skills: exportedSkills.filter((s): s is NonNullable<typeof s> => s !== null),
    subagents: exportedSubagents.filter((s): s is NonNullable<typeof s> => s !== null),
  };
}

/** `/api/library`: full local library backup export and domain-validated import. */
export function libraryRoutes(deps: CatalogDeps, onImported?: () => Promise<void>) {
  return new Hono<AppEnv>()
    .get('/export', async (c) => {
      const bundle = await buildBundle(deps);
      const date = bundle.exportedAt.slice(0, 10);
      c.header(
        'Content-Disposition',
        `attachment; filename="skills-registry-backup-${date}.json"`,
      );
      return c.json(bundle);
    })
    .post('/import', limitBody(LIBRARY_IMPORT_BODY_LIMIT), async (c) => {
      const { conflictPolicy, bundle } = await readJson(c, LibraryImportRequest);
      const actorId = c.get('principal').userId;
      const stats: LibraryImportResponse = {
        folders: { created: 0, updated: 0, skipped: 0 },
        skills: { created: 0, updated: 0, skipped: 0 },
        subagents: { created: 0, updated: 0, skipped: 0 },
        errors: [],
      };

      const existingFolders = new Map(
        (await listFolders(deps, { status: 'all' })).map((f) => [f.slug, f]),
      );
      const foldersToArchiveAfterImport: string[] = [];

      // 1. Folders first (temporarily keep folders active during import so items can be placed inside).
      await runSequential(bundle.folders, async (folder) => {
        const existing = existingFolders.get(folder.slug);
        if (!existing) {
          const created = await createFolder(deps, {
            slug: folder.slug,
            name: folder.name,
            description: folder.description,
            actorId,
          });
          if (!created.ok) {
            stats.errors.push(`Folder "${folder.slug}": ${created.error.message}`);
            return;
          }
          stats.folders.created++;
          if (folder.status === 'archived') foldersToArchiveAfterImport.push(folder.slug);
          return;
        }
        if (conflictPolicy === 'skip') {
          stats.folders.skipped++;
          return;
        }
        if (existing.status === 'archived') {
          const restored = await restoreFolder(deps, { slug: folder.slug, actorId });
          if (!restored.ok) {
            stats.errors.push(`Folder "${folder.slug}": ${restored.error.message}`);
            return;
          }
        }
        const updated = await updateFolder(deps, {
          slug: folder.slug,
          name: folder.name,
          description: folder.description,
          actorId,
        });
        if (!updated.ok) {
          stats.errors.push(`Folder "${folder.slug}": ${updated.error.message}`);
          return;
        }
        stats.folders.updated++;
        if (folder.status === 'archived') foldersToArchiveAfterImport.push(folder.slug);
      });

      // 2. Skills second (subagents may reference active skills).
      const existingSkills = new Map(
        (await listSkills(deps, { status: 'all' })).map((s) => [s.slug, s]),
      );
      await runSequential(bundle.skills, async (item) => {
        const existing = existingSkills.get(item.slug);
        const files = item.files.map(decodeBackupFile);
        if (!existing) {
          const created = await createSkill(deps, {
            slug: item.slug,
            folder: item.folder,
            files,
            actorId,
            message: 'Imported from backup',
            source: null,
            sourceCommit: null,
          });
          if (!created.ok) {
            stats.errors.push(`Skill "${item.slug}": ${created.error.message}`);
            return;
          }
          if (item.status === 'archived') {
            await archiveSkill(deps, { slug: item.slug, actorId });
          }
          stats.skills.created++;
          return;
        }
        if (conflictPolicy === 'skip') {
          stats.skills.skipped++;
          return;
        }
        if (existing.status === 'archived') {
          const restored = await restoreSkill(deps, {
            slug: item.slug,
            folder: item.folder,
            actorId,
          });
          if (!restored.ok) {
            stats.errors.push(`Skill "${item.slug}": ${restored.error.message}`);
            return;
          }
        } else if (existing.folder.slug !== item.folder) {
          const moved = await moveSkill(deps, { slug: item.slug, folder: item.folder, actorId });
          if (!moved.ok) {
            stats.errors.push(`Skill "${item.slug}": ${moved.error.message}`);
            return;
          }
        }
        const published = await publishVersion(deps, {
          slug: item.slug,
          baseVersion: existing.version,
          files,
          keepFromBase: [],
          actorId,
          message: 'Restored from backup',
          sourceCommit: null,
        });
        if (!published.ok) {
          stats.errors.push(`Skill "${item.slug}": ${published.error.message}`);
          return;
        }
        if (item.status === 'archived') {
          await archiveSkill(deps, { slug: item.slug, actorId });
        }
        stats.skills.updated++;
      });

      // 3. Subagents third.
      const existingSubagents = new Map(
        (await listSubagents(deps, { status: 'all' })).map((s) => [s.slug, s]),
      );
      await runSequential(bundle.subagents, async (item) => {
        const existing = existingSubagents.get(item.slug);
        if (!existing) {
          const created = await createSubagent(deps, {
            slug: item.slug,
            folder: item.folder,
            content: item.content,
            actorId,
            message: 'Imported from backup',
          });
          if (!created.ok) {
            stats.errors.push(`Subagent "${item.slug}": ${created.error.message}`);
            return;
          }
          if (item.status === 'archived') {
            await archiveSubagent(deps, { slug: item.slug, actorId });
          }
          stats.subagents.created++;
          return;
        }
        if (conflictPolicy === 'skip') {
          stats.subagents.skipped++;
          return;
        }
        if (existing.status === 'archived') {
          const restored = await restoreSubagent(deps, {
            slug: item.slug,
            folder: item.folder,
            actorId,
          });
          if (!restored.ok) {
            stats.errors.push(`Subagent "${item.slug}": ${restored.error.message}`);
            return;
          }
        } else if (existing.folder.slug !== item.folder) {
          const moved = await moveSubagent(deps, {
            slug: item.slug,
            folder: item.folder,
            actorId,
          });
          if (!moved.ok) {
            stats.errors.push(`Subagent "${item.slug}": ${moved.error.message}`);
            return;
          }
        }
        const published = await publishSubagent(deps, {
          slug: item.slug,
          baseVersion: existing.version,
          content: item.content,
          actorId,
          message: 'Restored from backup',
        });
        if (!published.ok) {
          stats.errors.push(`Subagent "${item.slug}": ${published.error.message}`);
          return;
        }
        if (item.status === 'archived') {
          await archiveSubagent(deps, { slug: item.slug, actorId });
        }
        stats.subagents.updated++;
      });

      // 4. Archive any folders that were archived in the backup.
      await runSequential(foldersToArchiveAfterImport, async (slug) => {
        const archived = await archiveFolder(deps, { slug, actorId });
        if (!archived.ok) {
          stats.errors.push(`Folder "${slug}": ${archived.error.message}`);
        }
      });

      if (onImported) await onImported();
      return c.json(stats);
    });
}
