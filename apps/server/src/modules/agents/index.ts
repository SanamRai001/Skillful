import { type Clock, systemClock } from '../../shared-kernel/index.ts';
import type { AgentsDeps } from './application/ports.ts';
import { createAgentProfile, listAgentProfiles } from './application/use-cases.ts';
import { InMemoryAgentEventBus } from './infrastructure/event-bus.ts';
import { NodeTerminalRuntime } from './infrastructure/node-terminal-runtime.ts';
import { PlaywrightBrowserRuntime } from './infrastructure/playwright-browser-runtime.ts';
import {
  FileAgentProfileRepository,
  InMemoryAgentProfileRepository,
} from './infrastructure/profile-repository.ts';

export type {
  AgentEventBus,
  AgentProfileRepository,
  AgentsDeps,
  BrowserRuntime,
  TerminalRuntime,
} from './application/ports.ts';
export {
  captureBrowserScreenshot,
  clearTerminalOutput,
  closeBrowserSession,
  closeTerminalSession,
  createAgentProfile,
  createTerminalSession,
  deleteAgentProfile,
  execTerminalCommand,
  getAgentProfile,
  getBackgroundProcess,
  getBrowserSession,
  getTerminal,
  getWorkspaceSnapshot,
  listAgentProfiles,
  listBackgroundProcesses,
  listBrowserSessions,
  listTerminals,
  navigateBrowserSession,
  openBrowserSession,
  readBrowserPage,
  removeBackgroundProcess,
  restartBackgroundProcess,
  runBrowserAction,
  startBackgroundProcess,
  stopBackgroundProcess,
  updateAgentProfile,
  type WorkspaceSnapshot,
} from './application/use-cases.ts';
export {
  type AgentCapabilities,
  type AgentProfile,
  type AgentProfileDraft,
  normalizeRelativeWorkspacePath,
  parseAgentSlug,
  validateAgentProfileDraft,
  validateBrowserUrl,
} from './domain/agent-profile.ts';
export { AgentsError, type AgentsErrorCode } from './domain/errors.ts';
export type {
  AgentEvent,
  AgentEventType,
  BackgroundProcessDetail,
  BackgroundProcessSummary,
  BrowserActionInput,
  BrowserActionLogEntry,
  BrowserConsoleEntry,
  BrowserElementSummary,
  BrowserPageSnapshot,
  BrowserSessionDetail,
  BrowserSessionSummary,
  BrowserStatus,
  BrowserViewport,
  ProcessLogLine,
  ProcessStatus,
  TerminalEntry,
  TerminalSessionDetail,
  TerminalSessionSummary,
  TerminalStatus,
} from './domain/runtime-types.ts';
export { InMemoryAgentEventBus } from './infrastructure/event-bus.ts';
export { NodeTerminalRuntime } from './infrastructure/node-terminal-runtime.ts';
export {
  detectChromiumExecutable,
  PlaywrightBrowserRuntime,
} from './infrastructure/playwright-browser-runtime.ts';
export {
  FileAgentProfileRepository,
  InMemoryAgentProfileRepository,
} from './infrastructure/profile-repository.ts';

/** Creates the localhost agent runtime bundle (profiles store, terminal/process runtime, browser runtime, SSE bus). */
export function createLocalAgents(opts: {
  workspaceRoot: string;
  dataDir?: string | undefined;
  clock?: Clock | undefined;
}): AgentsDeps & { close: () => Promise<void> } {
  const events = new InMemoryAgentEventBus();
  const profiles = opts.dataDir
    ? new FileAgentProfileRepository(opts.dataDir)
    : new InMemoryAgentProfileRepository();
  const terminals = new NodeTerminalRuntime({ workspaceRoot: opts.workspaceRoot, events });
  const browsers = new PlaywrightBrowserRuntime({ events });

  return {
    profiles,
    terminals,
    browsers,
    events,
    clock: opts.clock ?? systemClock,
    close: async () => {
      await Promise.all([terminals.closeAll(), browsers.closeAll()]);
    },
  };
}

const STARTER_PROFILES = [
  {
    slug: 'fullstack-builder',
    name: 'Fullstack Builder',
    description:
      'General-purpose coding workspace with persistent terminal sessions, dev server process control, and live browser verification.',
    workspacePath: '.',
    capabilities: { terminal: true, processes: true, browser: true },
    defaultTimeoutSec: 45,
    skills: ['code-review', 'api-design'],
    subagents: ['pr-reviewer'],
  },
  {
    slug: 'browser-qa',
    name: 'Browser QA Agent',
    description:
      'Focused UI verification workspace for driving localhost web apps, capturing screenshots, and auditing browser console errors.',
    workspacePath: '.',
    capabilities: { terminal: true, processes: false, browser: true },
    defaultTimeoutSec: 30,
    skills: ['code-review'],
    subagents: [],
  },
] as const;

/** Seeds starter agent profiles on first local launch when none exist yet. */
export async function seedStarterAgentProfiles(deps: AgentsDeps): Promise<boolean> {
  const existing = await listAgentProfiles(deps);
  if (existing.length > 0) return false;
  await Promise.all(
    STARTER_PROFILES.map((profile) =>
      createAgentProfile(deps, {
        ...profile,
        skills: [...profile.skills],
        subagents: [...profile.subagents],
      }),
    ),
  );
  return true;
}
