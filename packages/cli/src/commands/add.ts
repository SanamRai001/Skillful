/* eslint-disable no-await-in-loop -- files and skills are processed one at a time on purpose */
import { lstat, readdir, readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { parse, UsageError } from '../args.ts';
import { requireConnection } from '../config.ts';
import type { Command } from '../env.ts';
import { parseFrontmatter } from '../github/frontmatter.ts';
import { MAX_FILE_BYTES, MAX_FILES, MAX_SKILL_BYTES } from '../limits.ts';
import { safe } from '../output.ts';
import { RegistryClient } from '../registry.ts';

const options = { folder: { type: 'string' }, 'dry-run': { type: 'boolean' } } as const;
// Never uploaded: VCS data, dependencies and likely secrets.
const IGNORED = /^(\.git|node_modules|\.DS_Store|\.env(\..*)?)$/;

/** Regular files under `dir`, keyed by `/`-separated relative path. Symlinks are not followed. */
async function readTree(dir: string, prefix = '', out = new Map<string, Uint8Array>()) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (IGNORED.test(e.name)) continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) await readTree(full, `${prefix}${e.name}/`, out);
    else if (e.isFile()) {
      if ((await lstat(full)).size > MAX_FILE_BYTES) throw new Error(`${full} is over 1 MiB`);
      out.set(`${prefix}${e.name}`, await readFile(full));
      if (out.size > MAX_FILES) throw new Error(`more than ${MAX_FILES} files in one skill`);
    }
  }
  return out;
}

/** Directories holding a SKILL.md, searched from `dir` down. */
async function skillDirs(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  if (entries.some((e) => e.isFile() && e.name === 'SKILL.md')) return [dir];
  const nested = entries.filter((e) => e.isDirectory() && !IGNORED.test(e.name));
  return (await Promise.all(nested.map((e) => skillDirs(join(dir, e.name))))).flat();
}

/** `add <folder | file.md> [--folder <slug>] [--dry-run]`: upload skills from this machine. */
export const addCommand: Command = async (args, env) => {
  const { values, positionals } = parse(args, options, { min: 1, max: 1 });
  const path = resolve(positionals[0] ?? '');
  const isDir = (await lstat(path)).isDirectory();
  if (!isDir && !path.endsWith('.md')) throw new UsageError('pass a folder or a .md file');
  const sources = isDir ? await skillDirs(path) : [path];
  if (sources.length === 0) throw new UsageError('no SKILL.md found');

  const client = new RegistryClient(await requireConnection(env), env.fetch);
  const folder = values.folder ?? 'local';
  let failed = 0;
  for (const source of sources) {
    try {
      const files = isDir
        ? await readTree(source)
        : new Map<string, Uint8Array>([['SKILL.md', await readFile(source)]]);
      const total = [...files.values()].reduce((n, f) => n + f.length, 0);
      if (total > MAX_SKILL_BYTES) throw new Error('skill is over 10 MiB');
      const meta = parseFrontmatter(new TextDecoder().decode(files.get('SKILL.md')));
      if (!meta) throw new Error('SKILL.md needs name and description frontmatter');
      if (values['dry-run']) {
        env.out(`would add ${safe(meta.name)} (${files.size} files)`);
        continue;
      }
      const message = `added from ${basename(source)}`;
      const current = await client.getSkill(meta.name);
      if (current) {
        const next = await client.publishVersion(meta.name, {
          baseVersion: current.version,
          files,
          message,
          sourceCommit: null,
        });
        env.out(`updated ${safe(meta.name)} to v${next.version}`);
      } else {
        if (!(await client.listFolders('all')).some((f) => f.slug === folder)) {
          await client.createFolder({ slug: folder, name: folder, description: 'local skills' });
        }
        await client.createSkill({ slug: meta.name, folder, files, message, source: null });
        env.out(`added ${safe(meta.name)}`);
      }
    } catch (e) {
      failed++;
      env.err(`${safe(source)}: ${safe(e instanceof Error ? e.message : String(e))}`);
    }
  }
  return failed > 0 ? 1 : 0;
};
