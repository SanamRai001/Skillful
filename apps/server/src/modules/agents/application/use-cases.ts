import { err, ok, type Result } from '../../../shared-kernel/index.ts';
import {
  type AgentCapabilities,
  type AgentProfile,
  normalizeRelativeWorkspacePath,
  parseAgentSlug,
  validateAgentProfileDraft,
  validateBrowserUrl,
} from '../domain/agent-profile.ts';
import {
  type AgentsError,
  agentExists,
  agentNotFound,
  browserNotFound,
  processNotFound,
  terminalNotFound,
} from '../domain/errors.ts';
import type {
  BackgroundProcessDetail,
  BackgroundProcessSummary,
  BrowserActionInput,
  BrowserPageSnapshot,
  BrowserSessionDetail,
  BrowserSessionSummary,
  BrowserViewport,
  TerminalEntry,
  TerminalSessionDetail,
  TerminalSessionSummary,
} from '../domain/runtime-types.ts';
import type { AgentsDeps } from './ports.ts';

export type WorkspaceSnapshot = {
  workspaceRoot: string;
  browserAvailable: boolean;
  profiles: AgentProfile[];
  terminals: TerminalSessionSummary[];
  processes: BackgroundProcessSummary[];
  browsers: BrowserSessionSummary[];
};

export async function getWorkspaceSnapshot(deps: AgentsDeps): Promise<WorkspaceSnapshot> {
  const profiles = await deps.profiles.list();
  return {
    workspaceRoot: deps.terminals.workspaceRoot,
    browserAvailable: deps.browsers.isAvailable(),
    profiles,
    terminals: deps.terminals.listTerminals(),
    processes: deps.terminals.listProcesses(),
    browsers: deps.browsers.listBrowsers(),
  };
}

export async function listAgentProfiles(deps: AgentsDeps): Promise<AgentProfile[]> {
  return deps.profiles.list();
}

export async function getAgentProfile(
  deps: AgentsDeps,
  slug: string,
): Promise<Result<AgentProfile, AgentsError>> {
  const parsed = parseAgentSlug(slug);
  if (!parsed.ok) return parsed;
  const found = await deps.profiles.findBySlug(parsed.value);
  return found ? ok(found) : err(agentNotFound(parsed.value));
}

export async function createAgentProfile(
  deps: AgentsDeps,
  input: {
    slug: string;
    name: string;
    description: string;
    workspacePath: string;
    capabilities: AgentCapabilities;
    defaultTimeoutSec: number;
    skills: string[];
    subagents: string[];
  },
): Promise<Result<AgentProfile, AgentsError>> {
  const checked = validateAgentProfileDraft(input);
  if (!checked.ok) return checked;

  const existing = await deps.profiles.findBySlug(checked.value.slug);
  if (existing) return err(agentExists(checked.value.slug));

  const now = deps.clock.now();
  const profile: AgentProfile = {
    ...checked.value,
    createdAt: now,
    updatedAt: now,
  };
  await deps.profiles.save(profile);
  deps.events.emit({
    type: 'profiles_changed',
    id: profile.slug,
    timestamp: now.toISOString(),
  });
  return ok(profile);
}

export async function updateAgentProfile(
  deps: AgentsDeps,
  input: {
    slug: string;
    name: string;
    description: string;
    workspacePath: string;
    capabilities: AgentCapabilities;
    defaultTimeoutSec: number;
    skills: string[];
    subagents: string[];
  },
): Promise<Result<AgentProfile, AgentsError>> {
  const checked = validateAgentProfileDraft(input);
  if (!checked.ok) return checked;

  const existing = await deps.profiles.findBySlug(checked.value.slug);
  if (!existing) return err(agentNotFound(checked.value.slug));

  const now = deps.clock.now();
  const updated: AgentProfile = {
    ...checked.value,
    createdAt: existing.createdAt,
    updatedAt: now,
  };
  await deps.profiles.save(updated);
  deps.events.emit({
    type: 'profiles_changed',
    id: updated.slug,
    timestamp: now.toISOString(),
  });
  return ok(updated);
}

export async function deleteAgentProfile(
  deps: AgentsDeps,
  slug: string,
): Promise<Result<void, AgentsError>> {
  const parsed = parseAgentSlug(slug);
  if (!parsed.ok) return parsed;
  const removed = await deps.profiles.delete(parsed.value);
  if (!removed) return err(agentNotFound(parsed.value));
  deps.events.emit({
    type: 'profiles_changed',
    id: parsed.value,
    timestamp: deps.clock.now().toISOString(),
  });
  return ok(undefined);
}

async function resolveSessionCwd(
  deps: AgentsDeps,
  cwd: string | undefined,
  profileSlug: string | undefined,
): Promise<Result<string, AgentsError>> {
  if (cwd !== undefined && cwd.trim() !== '') {
    return normalizeRelativeWorkspacePath(cwd);
  }
  if (profileSlug) {
    const parsed = parseAgentSlug(profileSlug);
    if (!parsed.ok) return parsed;
    const profile = await deps.profiles.findBySlug(parsed.value);
    if (profile) return ok(profile.workspacePath);
  }
  return ok('.');
}

export function listTerminals(deps: AgentsDeps): TerminalSessionSummary[] {
  return deps.terminals.listTerminals();
}

export function getTerminal(
  deps: AgentsDeps,
  id: string,
): Result<TerminalSessionDetail, AgentsError> {
  const found = deps.terminals.getTerminal(id);
  return found ? ok(found) : err(terminalNotFound(id));
}

export async function createTerminalSession(
  deps: AgentsDeps,
  input: {
    name?: string | undefined;
    cwd?: string | undefined;
    profileSlug?: string | undefined;
  },
): Promise<Result<TerminalSessionDetail, AgentsError>> {
  const cwd = await resolveSessionCwd(deps, input.cwd, input.profileSlug);
  if (!cwd.ok) return cwd;
  return deps.terminals.createTerminal({
    name: input.name,
    cwd: cwd.value,
    profileSlug: input.profileSlug ?? null,
  });
}

export async function execTerminalCommand(
  deps: AgentsDeps,
  id: string,
  input: { command: string; timeoutSec?: number | undefined },
): Promise<Result<{ sessionId: string; cwd: string; entry: TerminalEntry }, AgentsError>> {
  return deps.terminals.execCommand(id, input);
}

export function clearTerminalOutput(
  deps: AgentsDeps,
  id: string,
): Result<TerminalSessionDetail, AgentsError> {
  return deps.terminals.clearTerminal(id);
}

export async function closeTerminalSession(
  deps: AgentsDeps,
  id: string,
): Promise<Result<void, AgentsError>> {
  return deps.terminals.closeTerminal(id);
}

export function listBackgroundProcesses(deps: AgentsDeps): BackgroundProcessSummary[] {
  return deps.terminals.listProcesses();
}

export function getBackgroundProcess(
  deps: AgentsDeps,
  id: string,
): Result<BackgroundProcessDetail, AgentsError> {
  const found = deps.terminals.getProcess(id);
  return found ? ok(found) : err(processNotFound(id));
}

export async function startBackgroundProcess(
  deps: AgentsDeps,
  input: {
    name: string;
    command: string;
    cwd?: string | undefined;
    profileSlug?: string | undefined;
  },
): Promise<Result<BackgroundProcessDetail, AgentsError>> {
  const cwd = await resolveSessionCwd(deps, input.cwd, input.profileSlug);
  if (!cwd.ok) return cwd;
  return deps.terminals.startProcess({
    name: input.name,
    command: input.command,
    cwd: cwd.value,
    profileSlug: input.profileSlug ?? null,
  });
}

export async function stopBackgroundProcess(
  deps: AgentsDeps,
  id: string,
): Promise<Result<BackgroundProcessDetail, AgentsError>> {
  return deps.terminals.stopProcess(id);
}

export async function restartBackgroundProcess(
  deps: AgentsDeps,
  id: string,
): Promise<Result<BackgroundProcessDetail, AgentsError>> {
  return deps.terminals.restartProcess(id);
}

export async function removeBackgroundProcess(
  deps: AgentsDeps,
  id: string,
): Promise<Result<void, AgentsError>> {
  return deps.terminals.removeProcess(id);
}

export function listBrowserSessions(deps: AgentsDeps): BrowserSessionSummary[] {
  return deps.browsers.listBrowsers();
}

export function getBrowserSession(
  deps: AgentsDeps,
  id: string,
): Result<BrowserSessionDetail, AgentsError> {
  const found = deps.browsers.getBrowser(id);
  return found ? ok(found) : err(browserNotFound(id));
}

export async function openBrowserSession(
  deps: AgentsDeps,
  input: {
    name?: string | undefined;
    url?: string | undefined;
    profileSlug?: string | undefined;
    viewport?: BrowserViewport | undefined;
  },
): Promise<Result<BrowserSessionDetail, AgentsError>> {
  let validUrl: string | undefined;
  if (input.url !== undefined && input.url.trim() !== '') {
    const checked = validateBrowserUrl(input.url);
    if (!checked.ok) return checked;
    validUrl = checked.value;
  }
  return deps.browsers.createBrowser({
    name: input.name,
    url: validUrl,
    profileSlug: input.profileSlug ?? null,
    viewport: input.viewport,
  });
}

export async function navigateBrowserSession(
  deps: AgentsDeps,
  id: string,
  input: { url: string; waitUntil?: 'load' | 'domcontentloaded' | 'networkidle' | undefined },
): Promise<Result<BrowserSessionDetail, AgentsError>> {
  const checked = validateBrowserUrl(input.url);
  if (!checked.ok) return checked;
  return deps.browsers.navigate(id, { url: checked.value, waitUntil: input.waitUntil });
}

export async function runBrowserAction(
  deps: AgentsDeps,
  id: string,
  input: BrowserActionInput,
): Promise<Result<{ session: BrowserSessionDetail; result?: unknown }, AgentsError>> {
  return deps.browsers.performAction(id, input);
}

export async function readBrowserPage(
  deps: AgentsDeps,
  id: string,
): Promise<Result<BrowserPageSnapshot, AgentsError>> {
  return deps.browsers.readPage(id);
}

export async function captureBrowserScreenshot(
  deps: AgentsDeps,
  id: string,
  opts?: { fullPage?: boolean | undefined },
): Promise<Result<{ session: BrowserSessionDetail; base64: string }, AgentsError>> {
  return deps.browsers.screenshot(id, opts);
}

export async function closeBrowserSession(
  deps: AgentsDeps,
  id: string,
): Promise<Result<void, AgentsError>> {
  return deps.browsers.closeBrowser(id);
}
