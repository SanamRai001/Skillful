import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import {
  createFolder,
  createSkill,
  createSubagent,
  getSkill,
  getSkillFile,
  getSubagent,
  listFolders,
  publishSubagent,
  publishVersion,
  type SkillView,
  type SubagentView,
} from '../../modules/catalog/index.ts';
import type { Principal } from '../../modules/identity/index.ts';
import {
  indexSkill,
  indexSubagent,
  searchSkills,
  searchSubagents,
} from '../../modules/search/index.ts';
import { errorFields } from '../../shared-kernel/index.ts';
import type { Container } from '../container.ts';
import { registerAgentTools } from './agent-tools.ts';
import { registerPluginTools } from './plugin-tools.ts';

const SEARCH_DESCRIPTION =
  "Search the user's skill library. Returns only skills that passed a relevance threshold, best first, with slug, name, description, folder and a score from 0 to 1 (1 = top match by both keyword and meaning, up to 0.5 = matched by one of them). An empty list means no skill fits. Optional folders (slugs from list_folders) limits the search to those folders.";
const LIST_FOLDERS_DESCRIPTION =
  "List the active folders that group the user's skills by topic or project: slug, name, description and number of skills. Use the slugs as search_skills folders when the task clearly belongs to some of them.";
const GET_DESCRIPTION =
  'Get the latest version of a skill. Without path returns SKILL.md and the list of other files. With path returns that text file.';
const SEARCH_SUBAGENTS_DESCRIPTION =
  "Search the user's subagent library. Returns active subagents best first with slug, name, description, folder and relevance score. Optional folders (slugs from list_folders) limits the search.";
const GET_SUBAGENT_DESCRIPTION =
  'Get the latest version of a subagent, including its SUBAGENT.md content, model, tools, and referenced skills.';

const text = (t: string): CallToolResult => ({ content: [{ type: 'text', text: t }] });
const failure = (t: string): CallToolResult => ({ ...text(t), isError: true });
const structured = (value: Record<string, unknown>): CallToolResult => ({
  ...text(JSON.stringify(value)),
  structuredContent: value,
});
const notFound = (slug: string) => failure(`Skill "${slug}" not found.`);
const subagentNotFound = (slug: string) => failure(`Subagent "${slug}" not found.`);
const encoder = new TextEncoder();

const SearchResult = z.object({
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  folder: z.string(),
  score: z.number(),
});

const ExtraFileInput = z.object({
  path: z.string().min(1).max(240),
  content: z.string(),
});

/**
 * Unexpected failures (database down, …) become a generic tool error; the SDK would otherwise
 * send the raw exception message to the client. Logged without arguments or content.
 */
function guarded<A>(
  c: Container,
  tool: string,
  fn: (args: A) => Promise<CallToolResult>,
): (args: A) => Promise<CallToolResult> {
  return async (args) => {
    try {
      return await fn(args);
    } catch (error) {
      c.logger.error({ tool, err: errorFields(error) }, 'mcp tool failed');
      return failure('Internal error.');
    }
  };
}

/** The active skill, or null when it does not exist, is archived or the slug is invalid. */
async function activeSkill(c: Container, slug: string): Promise<SkillView | null> {
  const found = await getSkill(c.catalog, { slug });
  return found.ok && found.value.status === 'active' ? found.value : null;
}

/** The active subagent, or null when it does not exist, is archived or the slug is invalid. */
async function activeSubagent(c: Container, slug: string): Promise<SubagentView | null> {
  const found = await getSubagent(c.catalog, { slug });
  return found.ok && found.value.status === 'active' ? found.value : null;
}

async function validateActiveFolders(
  c: Container,
  folders: string[] | undefined,
): Promise<{ ok: true; wanted: string[] | undefined } | { ok: false; error: CallToolResult }> {
  if (folders === undefined) return { ok: true, wanted: undefined };
  const known = new Set((await listFolders(c.catalog, { status: 'active' })).map((f) => f.slug));
  const unknown = folders.find((slug) => !known.has(slug));
  if (unknown !== undefined) {
    return { ok: false, error: failure(`Unknown folder "${unknown}". Call list_folders.`) };
  }
  return { ok: true, wanted: [...new Set(folders)] };
}

export type RegisterToolsOptions = {
  principal: Principal;
  /** Enables create/update MCP tools for skills, subagents, and folders (enabled in local mode). */
  allowWrites?: boolean;
};

/**
 * Registers MCP tools. Read tools (folders, skills, subagents) are always available;
 * write tools are registered when `allowWrites` is true (local mode).
 */
export function registerTools(
  server: McpServer,
  c: Container,
  opts: RegisterToolsOptions,
): void {
  server.registerTool(
    'search_skills',
    {
      description: SEARCH_DESCRIPTION,
      inputSchema: z.object({
        query: z.string().min(1).max(500),
        limit: z.number().int().min(1).max(25).default(10),
        folders: z.array(z.string().min(1).max(64)).min(1).max(20).optional(),
      }),
      outputSchema: z.object({ results: z.array(SearchResult) }),
      annotations: { readOnlyHint: true },
    },
    guarded(
      c,
      'search_skills',
      async ({
        query,
        limit,
        folders,
      }: {
        query: string;
        limit: number;
        folders?: string[] | undefined;
      }) => {
        const checked = await validateActiveFolders(c, folders);
        if (!checked.ok) return checked.error;
        const hits = await searchSkills(c.search, {
          query,
          limit,
          ...(checked.wanted ? { folders: checked.wanted } : {}),
        });
        const results = hits.map(({ slug, name, description, folder, score }) => ({
          slug,
          name,
          description,
          folder,
          score,
        }));
        return structured({ results });
      },
    ),
  );

  server.registerTool(
    'list_folders',
    {
      description: LIST_FOLDERS_DESCRIPTION,
      inputSchema: z.object({}),
      outputSchema: z.object({
        folders: z.array(
          z.object({
            slug: z.string(),
            name: z.string(),
            description: z.string(),
            skills: z.number(),
          }),
        ),
      }),
      annotations: { readOnlyHint: true },
    },
    guarded(c, 'list_folders', async () => {
      const all = await listFolders(c.catalog, { status: 'active' });
      return structured({
        folders: all.map((f) => ({
          slug: f.slug,
          name: f.name,
          description: f.description,
          skills: f.skills.active,
        })),
      });
    }),
  );

  server.registerTool(
    'get_skill',
    {
      description: GET_DESCRIPTION,
      inputSchema: z.object({ slug: z.string(), path: z.string().optional() }),
      annotations: { readOnlyHint: true },
    },
    guarded(c, 'get_skill', async ({ slug, path }: { slug: string; path?: string | undefined }) => {
      const skill = await activeSkill(c, slug);
      if (!skill) return notFound(slug);
      if (path === undefined) {
        return structured({
          slug: skill.slug,
          version: skill.version,
          name: skill.name,
          description: skill.description,
          folder: skill.folder.slug,
          skillMd: skill.skillMd,
          files: skill.files.map((f) => ({ path: f.path, size: f.size })),
        });
      }
      // Pin the version just read, so SKILL.md and its files come from the same version.
      const file = await getSkillFile(c.catalog, { slug, path, version: skill.version });
      if (!file.ok) {
        const { code, message } = file.error;
        if (code === 'invalid_path') return failure(`Invalid path "${path}": ${message}.`);
        if (code === 'file_not_found')
          return failure(`File "${path}" not found in skill "${slug}".`);
        return notFound(slug);
      }
      if (file.value.binary) {
        return failure(`Binary file, ${file.value.size} bytes. Available only in the web UI.`);
      }
      return text(new TextDecoder().decode(file.value.bytes));
    }),
  );

  server.registerTool(
    'search_subagents',
    {
      description: SEARCH_SUBAGENTS_DESCRIPTION,
      inputSchema: z.object({
        query: z.string().min(1).max(500),
        limit: z.number().int().min(1).max(25).default(10),
        folders: z.array(z.string().min(1).max(64)).min(1).max(20).optional(),
      }),
      outputSchema: z.object({ results: z.array(SearchResult) }),
      annotations: { readOnlyHint: true },
    },
    guarded(
      c,
      'search_subagents',
      async ({
        query,
        limit,
        folders,
      }: {
        query: string;
        limit: number;
        folders?: string[] | undefined;
      }) => {
        const checked = await validateActiveFolders(c, folders);
        if (!checked.ok) return checked.error;
        const hits = await searchSubagents(c.search, {
          query,
          limit,
          ...(checked.wanted ? { folders: checked.wanted } : {}),
        });
        const results = hits.map(({ slug, name, description, folder, score }) => ({
          slug,
          name,
          description,
          folder,
          score,
        }));
        return structured({ results });
      },
    ),
  );

  server.registerTool(
    'get_subagent',
    {
      description: GET_SUBAGENT_DESCRIPTION,
      inputSchema: z.object({ slug: z.string() }),
      annotations: { readOnlyHint: true },
    },
    guarded(c, 'get_subagent', async ({ slug }: { slug: string }) => {
      const subagent = await activeSubagent(c, slug);
      if (!subagent) return subagentNotFound(slug);
      return structured({
        slug: subagent.slug,
        version: subagent.version,
        name: subagent.name,
        description: subagent.description,
        folder: subagent.folder.slug,
        model: subagent.model,
        tools: subagent.tools,
        skills: subagent.skills,
        content: subagent.content,
      });
    }),
  );

  if (!opts.allowWrites) return;

  const actorId = opts.principal.userId;

  server.registerTool(
    'create_skill',
    {
      description:
        'Create a new skill in an active folder. skillMd must begin with valid YAML frontmatter containing name and description.',
      inputSchema: z.object({
        slug: z.string().min(1).max(64),
        folder: z.string().min(1).max(64).default('general'),
        skillMd: z.string().min(1),
        files: z.array(ExtraFileInput).max(50).optional(),
        message: z.string().max(200).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    guarded(
      c,
      'create_skill',
      async ({
        slug,
        folder,
        skillMd,
        files,
        message,
      }: {
        slug: string;
        folder: string;
        skillMd: string;
        files?: Array<{ path: string; content: string }> | undefined;
        message?: string | undefined;
      }) => {
        const inputs = [
          { path: 'SKILL.md', bytes: encoder.encode(skillMd) },
          ...(files ?? []).map((f) => ({ path: f.path, bytes: encoder.encode(f.content) })),
        ];
        const created = await createSkill(c.catalog, {
          slug,
          folder,
          files: inputs,
          actorId,
          message: message ?? null,
          source: null,
          sourceCommit: null,
        });
        if (!created.ok) return failure(`${created.error.code}: ${created.error.message}`);
        if (c.inMemory) await indexSkill(c.search, { slug: created.value.slug });
        return structured(created.value);
      },
    ),
  );

  server.registerTool(
    'update_skill',
    {
      description:
        'Publish a new version of an existing active skill. Requires baseVersion matching the current version. Keeps existing supporting files by default unless keepOtherFiles is false.',
      inputSchema: z.object({
        slug: z.string().min(1).max(64),
        baseVersion: z.number().int().min(1),
        skillMd: z.string().min(1),
        files: z.array(ExtraFileInput).max(50).optional(),
        keepOtherFiles: z.boolean().default(true),
        message: z.string().max(200).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    guarded(
      c,
      'update_skill',
      async ({
        slug,
        baseVersion,
        skillMd,
        files,
        keepOtherFiles,
        message,
      }: {
        slug: string;
        baseVersion: number;
        skillMd: string;
        files?: Array<{ path: string; content: string }> | undefined;
        keepOtherFiles: boolean;
        message?: string | undefined;
      }) => {
        const replacedPaths = new Set((files ?? []).map((f) => f.path.replace(/^\.\//, '')));
        let keepFromBase: string[] = [];
        if (keepOtherFiles) {
          const existing = await activeSkill(c, slug);
          if (existing) {
            keepFromBase = existing.files
              .map((f) => f.path)
              .filter((p) => !replacedPaths.has(p));
          }
        }
        const inputs = [
          { path: 'SKILL.md', bytes: encoder.encode(skillMd) },
          ...(files ?? []).map((f) => ({ path: f.path, bytes: encoder.encode(f.content) })),
        ];
        const updated = await publishVersion(c.catalog, {
          slug,
          baseVersion,
          files: inputs,
          keepFromBase,
          actorId,
          message: message ?? null,
          sourceCommit: null,
        });
        if (!updated.ok) return failure(`${updated.error.code}: ${updated.error.message}`);
        if (c.inMemory) await indexSkill(c.search, { slug: updated.value.slug });
        return structured(updated.value);
      },
    ),
  );

  server.registerTool(
    'create_subagent',
    {
      description:
        'Create a new subagent in an active folder. content must begin with valid YAML frontmatter containing name and description.',
      inputSchema: z.object({
        slug: z.string().min(1).max(64),
        folder: z.string().min(1).max(64).default('general'),
        content: z.string().min(1),
        message: z.string().max(200).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    guarded(
      c,
      'create_subagent',
      async ({
        slug,
        folder,
        content,
        message,
      }: {
        slug: string;
        folder: string;
        content: string;
        message?: string | undefined;
      }) => {
        const created = await createSubagent(c.catalog, {
          slug,
          folder,
          content,
          actorId,
          message: message ?? null,
        });
        if (!created.ok) return failure(`${created.error.code}: ${created.error.message}`);
        if (c.inMemory) await indexSubagent(c.search, { slug: created.value.slug });
        return structured(created.value);
      },
    ),
  );

  server.registerTool(
    'update_subagent',
    {
      description:
        'Publish a new version of an existing active subagent. Requires baseVersion matching the current version.',
      inputSchema: z.object({
        slug: z.string().min(1).max(64),
        baseVersion: z.number().int().min(1),
        content: z.string().min(1),
        message: z.string().max(200).optional(),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    guarded(
      c,
      'update_subagent',
      async ({
        slug,
        baseVersion,
        content,
        message,
      }: {
        slug: string;
        baseVersion: number;
        content: string;
        message?: string | undefined;
      }) => {
        const updated = await publishSubagent(c.catalog, {
          slug,
          baseVersion,
          content,
          actorId,
          message: message ?? null,
        });
        if (!updated.ok) return failure(`${updated.error.code}: ${updated.error.message}`);
        if (c.inMemory) await indexSubagent(c.search, { slug: updated.value.slug });
        return structured(updated.value);
      },
    ),
  );

  server.registerTool(
    'create_folder',
    {
      description: 'Create a new active folder for organizing skills and subagents.',
      inputSchema: z.object({
        slug: z.string().min(1).max(64),
        name: z.string().min(1).max(80),
        description: z.string().max(280).default(''),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    guarded(
      c,
      'create_folder',
      async ({
        slug,
        name,
        description,
      }: {
        slug: string;
        name: string;
        description: string;
      }) => {
        const created = await createFolder(c.catalog, {
          slug,
          name,
          description,
          actorId,
        });
        if (!created.ok) return failure(`${created.error.code}: ${created.error.message}`);
        return structured(created.value);
      },
    ),
  );

  if (c.agents) {
    registerAgentTools(server, c.agents, c.logger);
  }
  if (c.plugins) {
    registerPluginTools(server, c.plugins, c.logger);
  }
}
