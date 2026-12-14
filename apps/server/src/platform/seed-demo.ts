import { seedStarterAgentProfiles } from '../modules/agents/index.ts';
import { createFolder, createSkill, createSubagent, listFolders } from '../modules/catalog/index.ts';
import { seedStarterPlugins } from '../modules/plugins/index.ts';
import { reindexAll } from '../modules/search/index.ts';
import type { Container } from './container.ts';

const encoder = new TextEncoder();

const DEMO_FOLDERS = [
  {
    slug: 'general',
    name: 'General',
    description: 'Default folder for shared skills and subagents across the workspace.',
  },
  {
    slug: 'engineering',
    name: 'Engineering',
    description: 'Code review, architecture, and API design workflows for engineering teams.',
  },
] as const;

const CODE_REVIEW_SKILL = `---
name: code-review
description: Structured pull request review covering correctness, security, and maintainability.
---

# Code Review

Review changes systematically before approving a pull request.

## Workflow

1. Confirm the change matches the stated goal and scope.
2. Check edge cases, error handling, and concurrency assumptions.
3. Verify input validation, auth boundaries, and secret handling.
4. Keep feedback specific, actionable, and concise.

See \`references/checklist.md\` for the full review checklist.
`;

const CODE_REVIEW_CHECKLIST = `# Review Checklist

- [ ] Tests cover both happy paths and failure branches
- [ ] No secrets or credentials committed
- [ ] Breaking API or schema changes are documented
- [ ] Error messages are actionable without leaking internals
`;

const API_DESIGN_SKILL = `---
name: api-design
description: Conventions for designing consistent, versioned REST and JSON APIs.
---

# API Design

Follow consistent patterns when adding or evolving HTTP endpoints.

## Guidelines

- Use plural nouns for collections (\`/api/skills\`, \`/api/folders\`).
- Validate every request body and query parameter at the boundary.
- Return structured error objects with stable machine-readable codes.
- Prefer additive changes over breaking payload modifications.
`;

const PR_REVIEWER_SUBAGENT = `---
name: pr-reviewer
description: Focused code reviewer that inspects diffs using the team code-review skill.
model: sonnet
tools:
  - Read
  - Grep
  - Glob
skills:
  - code-review
---

You are a thorough, pragmatic pull request reviewer.

Load the \`code-review\` skill before reviewing diffs, then report blocking issues first followed by optional improvements.
`;

/**
 * Seeds starter folders, skills, and a subagent on first launch (when the local registry is empty),
 * then rebuilds the in-memory search index from the catalog so everything is immediately searchable.
 */
export async function seedLocalWorkspace(
  container: Container,
  actorId: string,
): Promise<{ seeded: boolean }> {
  const existingFolders = await listFolders(container.catalog, { status: 'all' });
  if (existingFolders.length > 0) {
    await reindexAll(container.search);
    if (container.agents) await seedStarterAgentProfiles(container.agents);
    if (container.plugins) await seedStarterPlugins(container.plugins);
    return { seeded: false };
  }

  const folderResults = await Promise.all(
    DEMO_FOLDERS.map((folder) => createFolder(container.catalog, { ...folder, actorId })),
  );
  for (const [index, res] of folderResults.entries()) {
    if (!res.ok) {
      const slug = DEMO_FOLDERS[index]?.slug ?? 'unknown';
      throw new Error(`Failed to seed folder "${slug}": ${res.error.message}`);
    }
  }

  const skill1 = await createSkill(container.catalog, {
    slug: 'code-review',
    folder: 'engineering',
    files: [
      { path: 'SKILL.md', bytes: encoder.encode(CODE_REVIEW_SKILL) },
      { path: 'references/checklist.md', bytes: encoder.encode(CODE_REVIEW_CHECKLIST) },
    ],
    actorId,
    message: 'Initial code review skill',
    source: null,
    sourceCommit: null,
  });
  if (!skill1.ok) throw new Error(`Failed to seed skill "code-review": ${skill1.error.message}`);

  const skill2 = await createSkill(container.catalog, {
    slug: 'api-design',
    folder: 'general',
    files: [{ path: 'SKILL.md', bytes: encoder.encode(API_DESIGN_SKILL) }],
    actorId,
    message: 'Initial API design guidelines',
    source: null,
    sourceCommit: null,
  });
  if (!skill2.ok) throw new Error(`Failed to seed skill "api-design": ${skill2.error.message}`);

  const subagent = await createSubagent(container.catalog, {
    slug: 'pr-reviewer',
    folder: 'engineering',
    content: PR_REVIEWER_SUBAGENT,
    actorId,
    message: 'Initial PR reviewer subagent',
  });
  if (!subagent.ok) {
    throw new Error(`Failed to seed subagent "pr-reviewer": ${subagent.error.message}`);
  }

  await reindexAll(container.search);
  if (container.agents) await seedStarterAgentProfiles(container.agents);
  if (container.plugins) await seedStarterPlugins(container.plugins);
  return { seeded: true };
}
