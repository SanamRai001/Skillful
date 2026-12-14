import { zipSync } from 'fflate';
import { describe, expect, it } from 'vite-plus/test';
import { importPackage } from './importPackage.ts';

const zip = (files: Record<string, string>) =>
  new File(
    [
      new Uint8Array(
        zipSync(
          Object.fromEntries(
            Object.entries(files).map(([k, v]) => [k, new Uint8Array(new TextEncoder().encode(v))]),
          ),
        ),
      ),
    ],
    'skill.zip',
  );

describe('importPackage', () => {
  it('makes paths relative to SKILL.md and drops secrets', async () => {
    const r = await importPackage([
      zip({ 'demo/SKILL.md': '---\nname: demo\n---\nhi', 'demo/ref/a.md': 'a', 'demo/.env': 'x' }),
    ]);
    expect(r.name).toBe('demo');
    expect(r.files.map((f) => f.path).toSorted()).toEqual(['SKILL.md', 'ref/a.md']);
  });

  it('rejects a package without SKILL.md', async () => {
    await expect(importPackage([zip({ 'a.md': 'a' })])).rejects.toThrow('No SKILL.md');
  });
});
