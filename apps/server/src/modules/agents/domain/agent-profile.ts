import { err, ok, type Result } from '../../../shared-kernel/index.ts';
import {
  type AgentsError,
  invalidAgent,
  invalidAgentSlug,
  invalidBrowserUrl,
  invalidWorkspacePath,
} from './errors.ts';

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_SLUG_LEN = 64;
const MAX_NAME_LEN = 100;
const MAX_DESC_LEN = 500;
const MAX_PATH_LEN = 240;

export type AgentCapabilities = {
  terminal: boolean;
  processes: boolean;
  browser: boolean;
};

export type AgentProfile = {
  slug: string;
  name: string;
  description: string;
  workspacePath: string;
  capabilities: AgentCapabilities;
  defaultTimeoutSec: number;
  skills: string[];
  subagents: string[];
  createdAt: Date;
  updatedAt: Date;
};

export type AgentProfileDraft = {
  slug: string;
  name: string;
  description: string;
  workspacePath: string;
  capabilities: AgentCapabilities;
  defaultTimeoutSec: number;
  skills: string[];
  subagents: string[];
};

export function parseAgentSlug(raw: string): Result<string, AgentsError> {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_SLUG_LEN || !SLUG_RE.test(trimmed)) {
    return err(invalidAgentSlug(raw));
  }
  return ok(trimmed);
}

/**
 * Validates a workspace-relative path so sessions cannot traverse outside the workspace root.
 * Empty string or "." resolves to the workspace root.
 */
export function normalizeRelativeWorkspacePath(raw: string): Result<string, AgentsError> {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === '.') return ok('.');
  if (trimmed.length > MAX_PATH_LEN) {
    return err(invalidWorkspacePath('workspace path is too long'));
  }
  if (trimmed.startsWith('/') || trimmed.startsWith('\\') || /^[a-zA-Z]:/.test(trimmed)) {
    return err(invalidWorkspacePath('workspace path must be relative to the workspace root'));
  }
  if (trimmed.includes('\0') || trimmed.includes('\\')) {
    return err(invalidWorkspacePath('workspace path must use forward slashes without null bytes'));
  }
  const segments = trimmed.split('/').filter((s) => s.length > 0 && s !== '.');
  if (segments.some((s) => s === '..')) {
    return err(invalidWorkspacePath('workspace path cannot contain ".." traversal segments'));
  }
  return ok(segments.length === 0 ? '.' : segments.join('/'));
}

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
  '100.100.100.200',
]);

/**
 * Validates a URL for headless browser navigation.
 * Allows http/https including localhost/127.0.0.1 for local dev servers, while blocking
 * non-HTTP schemes (file:, javascript:, data:) and cloud metadata endpoints.
 */
export function validateBrowserUrl(raw: string): Result<string, AgentsError> {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) {
    return err(invalidBrowserUrl('URL must be between 1 and 2048 characters'));
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return err(invalidBrowserUrl('URL must include a valid http:// or https:// origin'));
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return err(invalidBrowserUrl('Only http:// and https:// URLs are allowed'));
  }
  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_METADATA_HOSTS.has(host) || host.startsWith('169.254.')) {
    return err(invalidBrowserUrl('Cloud metadata and link-local hosts are not allowed'));
  }
  return ok(parsed.toString());
}

function dedupeSlugs(list: string[]): Result<string[], AgentsError> {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const slug = parseAgentSlug(raw);
    if (!slug.ok) return slug;
    if (!seen.has(slug.value)) {
      seen.add(slug.value);
      out.push(slug.value);
    }
  }
  return ok(out);
}

export function validateAgentProfileDraft(
  draft: AgentProfileDraft,
): Result<AgentProfileDraft, AgentsError> {
  const slug = parseAgentSlug(draft.slug);
  if (!slug.ok) return slug;

  const name = draft.name.trim();
  if (name.length === 0 || name.length > MAX_NAME_LEN) {
    return err(invalidAgent(`name must be between 1 and ${MAX_NAME_LEN} characters`));
  }

  const description = draft.description.trim();
  if (description.length > MAX_DESC_LEN) {
    return err(invalidAgent(`description must be at most ${MAX_DESC_LEN} characters`));
  }

  const workspacePath = normalizeRelativeWorkspacePath(draft.workspacePath);
  if (!workspacePath.ok) return workspacePath;

  const timeout = draft.defaultTimeoutSec;
  if (!Number.isInteger(timeout) || timeout < 5 || timeout > 300) {
    return err(invalidAgent('defaultTimeoutSec must be an integer between 5 and 300'));
  }

  if (!draft.capabilities.terminal && !draft.capabilities.processes && !draft.capabilities.browser) {
    return err(invalidAgent('enable at least one capability (terminal, processes, or browser)'));
  }

  const skills = dedupeSlugs(draft.skills);
  if (!skills.ok) return skills;

  const subagents = dedupeSlugs(draft.subagents);
  if (!subagents.ok) return subagents;

  return ok({
    slug: slug.value,
    name,
    description,
    workspacePath: workspacePath.value,
    capabilities: { ...draft.capabilities },
    defaultTimeoutSec: timeout,
    skills: skills.value,
    subagents: subagents.value,
  });
}
