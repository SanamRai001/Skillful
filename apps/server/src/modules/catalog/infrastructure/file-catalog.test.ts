import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { systemClock } from '../../../shared-kernel/index.ts';
import { createFolder } from '../application/commands/folders.ts';
import { createSkill } from '../application/commands/create-skill.ts';
import { publishVersion } from '../application/commands/publish-version.ts';
import { createSubagent } from '../application/commands/subagents.ts';
import type { CatalogDeps } from '../application/deps.ts';
import { getSkillFile } from '../application/queries/get-file.ts';
import { getSkill } from '../application/queries/get-skill.ts';
import { listFolders } from '../application/queries/list-folders.ts';
import { getSubagent } from '../application/queries/subagents.ts';
import { createFileCatalog, resolveBlobPath } from './file-catalog.ts';
import { nodeHasher } from './node-hasher.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'skills-file-catalog-'));
  tempDirs.push(dir);
  return dir;
}

function makeDeps(dir: string): CatalogDeps {
  return {
    ...createFileCatalog(dir),
    hasher: nodeHasher,
    ids: { uuid: () => randomUUID() },
    clock: systemClock,
    audit: { record: async () => undefined },
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('file-catalog persistence', () => {
  it('persists folders, skills, versions, subagents, and blobs across reloads', async () => {
    const dir = makeTempDir();
    const deps1 = makeDeps(dir);

    const folder = await createFolder(deps1, {
      slug: 'engineering',
      name: 'Engineering',
      description: 'Core engineering workflows',
      actorId: 'local-user',
    });
    expect(folder.ok).toBe(true);

    const created = await createSkill(deps1, {
      slug: 'code-review',
      folder: 'engineering',
      files: [
        {
          path: 'SKILL.md',
          bytes: encoder.encode('---\nname: code-review\ndescription: Review v1\n---\n\n# V1\n'),
        },
        {
          path: 'notes/check.md',
          bytes: encoder.encode('check item 1'),
        },
      ],
      actorId: 'local-user',
      message: 'Initial version',
      source: null,
      sourceCommit: null,
    });
    expect(created.ok).toBe(true);

    const v2 = await publishVersion(deps1, {
      slug: 'code-review',
      baseVersion: 1,
      keepFromBase: [],
      files: [
        {
          path: 'SKILL.md',
          bytes: encoder.encode('---\nname: code-review\ndescription: Review v2\n---\n\n# V2\n'),
        },
      ],
      actorId: 'local-user',
      message: 'Update to v2',
      sourceCommit: null,
    });
    expect(v2.ok).toBe(true);

    const sub = await createSubagent(deps1, {
      slug: 'reviewer',
      folder: 'engineering',
      content:
        '---\nname: reviewer\ndescription: PR reviewer\nmodel: sonnet\nskills:\n  - code-review\n---\n\nReview carefully.\n',
      actorId: 'local-user',
      message: 'Init reviewer',
    });
    expect(sub.ok).toBe(true);

    // Reload from the same directory into a brand new catalog instance
    const deps2 = makeDeps(dir);

    const folders = await listFolders(deps2, { status: 'all' });
    expect(folders.map((f) => f.slug)).toEqual(['engineering']);

    const skill = await getSkill(deps2, { slug: 'code-review' });
    expect(skill.ok).toBe(true);
    if (skill.ok) {
      expect(skill.value.version).toBe(2);
      expect(skill.value.description).toBe('Review v2');
    }

    const v1File = await getSkillFile(deps2, {
      slug: 'code-review',
      version: 1,
      path: 'notes/check.md',
    });
    expect(v1File.ok).toBe(true);
    if (v1File.ok) {
      expect(decoder.decode(v1File.value.bytes)).toBe('check item 1');
    }

    const reloadedSub = await getSubagent(deps2, { slug: 'reviewer' });
    expect(reloadedSub.ok).toBe(true);
    if (reloadedSub.ok) {
      expect(reloadedSub.value.model).toBe('sonnet');
      expect(reloadedSub.value.skills).toEqual(['code-review']);
    }
  });

  it('rejects malformed or path-traversing hashes when resolving blob paths', () => {
    const dir = makeTempDir();
    expect(() => resolveBlobPath(dir, '../etc/passwd')).toThrow(/Invalid content hash/);
    expect(() => resolveBlobPath(dir, 'not-a-hash')).toThrow(/Invalid content hash/);
    expect(() => resolveBlobPath(dir, 'A'.repeat(64))).toThrow(/Invalid content hash/);
    const valid = 'a'.repeat(64);
    expect(resolveBlobPath(dir, valid)).toBe(join(dir, valid));
  });
});
