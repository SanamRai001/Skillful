import { unzipSync } from 'fflate';
import type { DraftFile } from './draft.ts';

const IGNORED = /(^|\/)(\.git|node_modules|__MACOSX|\.DS_Store|\.env(\.[^/]*)?)(\/|$)/;
const MAX_FILES = 500;
const MAX_FILE = 1_048_576;
const MAX_TOTAL = 10_485_760;

function check(count: number, size: number, total: number): void {
  if (count > MAX_FILES) throw new Error(`More than ${MAX_FILES} files.`);
  if (size > MAX_FILE) throw new Error('A file is over 1 MiB.');
  if (total > MAX_TOTAL) throw new Error('The skill is over 10 MiB.');
}

async function unzip(zip: File): Promise<[string, File][]> {
  if (zip.size > MAX_TOTAL) throw new Error('The zip is over 10 MiB.');
  let count = 0;
  let total = 0;
  // Sizes are checked before each entry is unpacked.
  const entries = unzipSync(new Uint8Array(await zip.arrayBuffer()), {
    filter: (f) => {
      if (f.name.endsWith('/') || IGNORED.test(f.name)) return false;
      total += f.originalSize;
      check(++count, f.originalSize, total);
      return true;
    },
  });
  return Object.entries(entries).map(([path, bytes]) => [
    path,
    new File([new Uint8Array(bytes)], path.slice(path.lastIndexOf('/') + 1)),
  ]);
}

/** One skill from a picked folder or a .zip: paths are made relative to its SKILL.md. */
export async function importPackage(picked: File[]): Promise<{ files: DraftFile[]; name: string }> {
  const [first] = picked;
  // A single .md file is a whole skill.
  const single = picked.length === 1 && !first?.webkitRelativePath ? first : undefined;
  const entries = single?.name.toLowerCase().endsWith('.zip')
    ? await unzip(single)
    : single?.name.toLowerCase().endsWith('.md')
      ? [['SKILL.md', single] as [string, File]]
      : picked
          .map((f): [string, File] => [f.webkitRelativePath || f.name, f])
          .filter(([path]) => !IGNORED.test(path));
  const roots = entries.filter(([p]) => p === 'SKILL.md' || p.endsWith('/SKILL.md'));
  const [root] = roots;
  if (!root) throw new Error('No SKILL.md found.');
  if (roots.length > 1) throw new Error('Several skills found. Import one skill folder at a time.');
  const prefix = root[0].slice(0, -'SKILL.md'.length);
  const inSkill = entries.filter(([p]) => p.startsWith(prefix));
  let total = 0;
  for (const [i, [, file]] of inSkill.entries()) check(i + 1, file.size, (total += file.size));

  const md = await root[1].text();
  const files = inSkill.map(([p, file]): DraftFile => {
    const path = p.slice(prefix.length);
    return path === 'SKILL.md'
      ? { path, kind: 'text', text: md, size: file.size }
      : { path, kind: 'upload', file, size: file.size };
  });
  const name = /^---[\s\S]*?\nname:[ \t]*["']?([a-z0-9-]+)/.exec(md)?.[1] ?? '';
  return { files, name };
}
