// Fails when the lockfile or workspace manifests contain Radix packages (`radix-ui`,
// `@radix-ui/*`), even as a transitive dependency. The UI kit is shadcn/ui on Base UI;
// the dependency-cruiser rule `no-radix` covers imports, this covers manifests & lockfiles.
import { existsSync, readFileSync } from 'node:fs';

const RADIX = /(?:^|[\s'"])(?:@radix-ui\/[\w.-]+|radix-ui)[@:'"]/;

const lockfiles = ['pnpm-lock.yaml', 'package-lock.json', 'bun.lock'];
const activeLockfile = lockfiles.find((name) => existsSync(new URL(`../${name}`, import.meta.url)));

const targets = activeLockfile
  ? [activeLockfile]
  : [
      'package.json',
      'apps/server/package.json',
      'apps/web/package.json',
      'packages/cli/package.json',
      'packages/contracts/package.json',
    ].filter((name) => existsSync(new URL(`../${name}`, import.meta.url)));

const hits = targets.flatMap((name) =>
  readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')
    .split('\n')
    .flatMap((line, i) => (RADIX.test(line) ? [`  ${name}:${i + 1}: ${line.trim()}`] : [])),
);

if (hits.length > 0) {
  console.error(`Radix packages are not allowed (shadcn/ui on Base UI only):\n${hits.join('\n')}`);
  process.exit(1);
}
console.log(`no Radix packages in ${targets.join(', ')}`);
