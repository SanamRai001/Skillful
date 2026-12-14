import type { FetchedGitHubBundle, PluginGitHubFetcher } from '../application/ports.ts';
import { PluginsError } from '../domain/errors.ts';
import {
  type ParsedManifestDraft,
  parsePluginManifest,
  type PluginSlashCommand,
  slugifyName,
} from '../domain/plugin.ts';

const REPO_SEGMENT_RE = /^[A-Za-z0-9_.-]+$/;
const FETCH_TIMEOUT_MS = 15_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseGitHubRepoSpec(raw: string): { owner: string; repo: string; ref?: string } {
  const trimmed = raw.trim().replace(/\.git$/i, '').replace(/\/+$/, '');
  if (!trimmed) {
    throw new PluginsError('github_import_failed', 'Enter a GitHub repository (owner/repo or URL).');
  }

  let pathPart = trimmed;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new PluginsError('github_import_failed', 'Invalid GitHub URL.');
    }
    if (parsed.hostname.toLowerCase() !== 'github.com') {
      throw new PluginsError(
        'github_import_failed',
        'Only public repositories on github.com are supported for GitHub import.',
      );
    }
    pathPart = parsed.pathname.replace(/^\/+/, '');
  }

  const parts = pathPart.split('/').filter(Boolean);
  const owner = parts[0];
  const repo = parts[1];
  if (!owner || !repo || !REPO_SEGMENT_RE.test(owner) || !REPO_SEGMENT_RE.test(repo)) {
    throw new PluginsError(
      'github_import_failed',
      'Repository must be in owner/repo format (for example: modelcontextprotocol/servers).',
    );
  }
  const ref = parts[2] === 'tree' && parts[3] ? parts.slice(3).join('/') : undefined;
  return { owner, repo, ...(ref ? { ref } : {}) };
}

async function fetchJsonRecord(url: string): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'skills-registry-local-plugins',
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new PluginsError(
        'github_import_failed',
        `GitHub request failed (${res.status}) for ${url}.`,
      );
    }
    const raw: unknown = await res.json();
    return isRecord(raw) ? raw : {};
  } finally {
    clearTimeout(timer);
  }
}

async function fetchText(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'skills-registry-local-plugins' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function encodePathSegments(path: string): string {
  return path
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export class GitHubPluginFetcher implements PluginGitHubFetcher {
  async fetch(rawRepo: string, refOverride?: string): Promise<FetchedGitHubBundle> {
    const spec = parseGitHubRepoSpec(rawRepo);
    const repoSlug = `${spec.owner}/${spec.repo}`;

    const repoMeta = await fetchJsonRecord(
      `https://api.github.com/repos/${encodeURIComponent(spec.owner)}/${encodeURIComponent(spec.repo)}`,
    );
    const defaultBranch =
      typeof repoMeta['default_branch'] === 'string' ? repoMeta['default_branch'] : 'main';
    const repoDescription =
      typeof repoMeta['description'] === 'string' ? repoMeta['description'] : null;
    const ref = refOverride?.trim() || spec.ref || defaultBranch;

    const treeData = await fetchJsonRecord(
      `https://api.github.com/repos/${encodeURIComponent(spec.owner)}/${encodeURIComponent(spec.repo)}/git/trees/${encodeURIComponent(ref)}?recursive=1`,
    );
    const rawTree = Array.isArray(treeData['tree']) ? treeData['tree'] : [];
    const blobPaths: string[] = [];
    for (const entry of rawTree) {
      if (isRecord(entry) && entry['type'] === 'blob' && typeof entry['path'] === 'string') {
        blobPaths.push(entry['path']);
      }
    }

    const rawUrl = (path: string) =>
      `https://raw.githubusercontent.com/${encodeURIComponent(spec.owner)}/${encodeURIComponent(spec.repo)}/${encodeURIComponent(ref)}/${encodePathSegments(path)}`;

    const pluginJsonPath = blobPaths.find(
      (p) => p === '.claude-plugin/plugin.json' || p === 'plugin.json',
    );
    const mcpJsonPath = blobPaths.find((p) => p === '.mcp.json' || p === 'mcp.json');

    const commandPaths = blobPaths.filter((p) => /^commands\/[^/]+\.md$/i.test(p)).slice(0, 20);
    const skillPaths = blobPaths
      .filter((p) => /(?:^|\/)skills\/[^/]+\/SKILL\.md$/i.test(p))
      .slice(0, 20);
    const subagentPaths = blobPaths
      .filter((p) => /(?:^|\/)agents\/[^/]+\.md$/i.test(p))
      .slice(0, 20);

    const [skillContents, subagentContents, commandContents, pluginJsonRaw, mcpJsonRaw] =
      await Promise.all([
        Promise.all(skillPaths.map((p) => fetchText(rawUrl(p)))),
        Promise.all(subagentPaths.map((p) => fetchText(rawUrl(p)))),
        Promise.all(commandPaths.map((p) => fetchText(rawUrl(p)))),
        pluginJsonPath ? fetchText(rawUrl(pluginJsonPath)) : Promise.resolve(null),
        mcpJsonPath ? fetchText(rawUrl(mcpJsonPath)) : Promise.resolve(null),
      ]);

    const drafts: ParsedManifestDraft[] = [];
    const skills: Array<{ slug: string; skillMd: string }> = [];
    const subagents: Array<{ slug: string; content: string }> = [];
    const commands: PluginSlashCommand[] = [];

    for (const [idx, content] of skillContents.entries()) {
      const p = skillPaths[idx];
      if (!content || !p) continue;
      const match = /skills\/([^/]+)\/SKILL\.md$/i.exec(p);
      skills.push({ slug: slugifyName(match?.[1] ?? 'skill'), skillMd: content });
    }

    for (const [idx, content] of subagentContents.entries()) {
      const p = subagentPaths[idx];
      if (!content || !p) continue;
      const match = /agents\/([^/]+)\.md$/i.exec(p);
      subagents.push({ slug: slugifyName(match?.[1] ?? 'subagent'), content });
    }

    for (const [idx, content] of commandContents.entries()) {
      const p = commandPaths[idx];
      if (!content || !p) continue;
      const match = /commands\/([^/]+)\.md$/i.exec(p);
      const name = slugifyName(match?.[1] ?? 'command');
      const firstLine =
        content
          .split('\n')
          .map((l) => l.trim())
          .find((l) => l.length > 0 && !l.startsWith('---') && !l.startsWith('#')) ?? '';
      commands.push({
        name,
        description: firstLine.slice(0, 200),
        prompt: content.slice(0, 16_000),
      });
    }

    let bundleDraft: ParsedManifestDraft | null = null;
    if (pluginJsonRaw) {
      const parsed = parsePluginManifest(pluginJsonRaw);
      if (parsed.ok && parsed.value.plugins[0]) {
        bundleDraft = parsed.value.plugins[0];
      }
    }

    if (mcpJsonRaw) {
      const parsed = parsePluginManifest(mcpJsonRaw);
      if (parsed.ok) {
        if (bundleDraft && bundleDraft.bundle) {
          for (const item of parsed.value.plugins) {
            if (item.mcpConfig) {
              bundleDraft.bundle.mcpServers[item.slug] = item.mcpConfig;
            }
            for (const envItem of item.env) {
              if (!bundleDraft.env.some((e) => e.key === envItem.key)) {
                bundleDraft.env.push(envItem);
              }
            }
          }
        } else {
          drafts.push(...parsed.value.plugins);
        }
      }
    }

    if (bundleDraft) {
      if (bundleDraft.kind === 'bundle' && bundleDraft.bundle) {
        for (const cmd of commands) {
          if (!bundleDraft.bundle.commands.some((c) => c.name === cmd.name)) {
            bundleDraft.bundle.commands.push(cmd);
          }
        }
        bundleDraft.bundle.skillSlugs = [
          ...new Set([...bundleDraft.bundle.skillSlugs, ...skills.map((s) => s.slug)]),
        ];
        bundleDraft.bundle.subagentSlugs = [
          ...new Set([...bundleDraft.bundle.subagentSlugs, ...subagents.map((a) => a.slug)]),
        ];
      }
      drafts.unshift(bundleDraft);
    } else if (
      drafts.length === 0 &&
      (commands.length > 0 || skills.length > 0 || subagents.length > 0)
    ) {
      drafts.push({
        slug: slugifyName(spec.repo),
        name: spec.repo,
        description: repoDescription ?? `Imported plugin bundle from ${repoSlug}`,
        version: '1.0.0',
        kind: 'bundle',
        tags: ['github', 'bundle'],
        env: [],
        mcpConfig: null,
        customTools: [],
        bundle: {
          commands,
          hooks: [],
          skillSlugs: skills.map((s) => s.slug),
          subagentSlugs: subagents.map((a) => a.slug),
          mcpServers: {},
        },
      });
    }

    if (drafts.length === 0) {
      throw new PluginsError(
        'github_import_failed',
        `No plugin.json, .mcp.json, commands, skills, or agents were found in ${repoSlug}@${ref}.`,
      );
    }

    return { repo: repoSlug, ref, drafts, skills, subagents };
  }
}
