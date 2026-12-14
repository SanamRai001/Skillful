import { z } from 'zod';

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const AgentSlug = z.string().min(1).max(64).regex(SLUG_RE, 'invalid slug');

export const AgentCapabilities = z.object({
  terminal: z.boolean(),
  processes: z.boolean(),
  browser: z.boolean(),
});
export type AgentCapabilities = z.infer<typeof AgentCapabilities>;

export const AgentProfile = z.object({
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  workspacePath: z.string(),
  capabilities: AgentCapabilities,
  defaultTimeoutSec: z.number().int().min(5).max(300),
  skills: z.array(z.string()),
  subagents: z.array(z.string()),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AgentProfile = z.infer<typeof AgentProfile>;

export const CreateAgentProfileRequest = z.object({
  slug: AgentSlug,
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).default(''),
  workspacePath: z.string().trim().max(240).default('.'),
  capabilities: AgentCapabilities.default({ terminal: true, processes: true, browser: true }),
  defaultTimeoutSec: z.number().int().min(5).max(300).default(30),
  skills: z.array(z.string().min(1).max(64)).max(50).default([]),
  subagents: z.array(z.string().min(1).max(64)).max(50).default([]),
});
export type CreateAgentProfileRequest = z.infer<typeof CreateAgentProfileRequest>;

export const UpdateAgentProfileRequest = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).default(''),
  workspacePath: z.string().trim().max(240).default('.'),
  capabilities: AgentCapabilities,
  defaultTimeoutSec: z.number().int().min(5).max(300).default(30),
  skills: z.array(z.string().min(1).max(64)).max(50).default([]),
  subagents: z.array(z.string().min(1).max(64)).max(50).default([]),
});
export type UpdateAgentProfileRequest = z.infer<typeof UpdateAgentProfileRequest>;

export const TerminalStatus = z.enum(['idle', 'running', 'closed']);
export type TerminalStatus = z.infer<typeof TerminalStatus>;

export const TerminalEntry = z.object({
  id: z.string(),
  command: z.string(),
  cwd: z.string(),
  stdout: z.string(),
  stderr: z.string(),
  exitCode: z.number().int().nullable(),
  timedOut: z.boolean(),
  durationMs: z.number().int().nonnegative(),
  startedAt: z.string(),
  completedAt: z.string(),
});
export type TerminalEntry = z.infer<typeof TerminalEntry>;

export const TerminalSessionSummary = z.object({
  id: z.string(),
  name: z.string(),
  profileSlug: z.string().nullable(),
  cwd: z.string(),
  status: TerminalStatus,
  entryCount: z.number().int().nonnegative(),
  lastCommand: z.string().nullable(),
  lastExitCode: z.number().int().nullable(),
  createdAt: z.string(),
  lastActivityAt: z.string(),
});
export type TerminalSessionSummary = z.infer<typeof TerminalSessionSummary>;

export const TerminalSessionDetail = TerminalSessionSummary.extend({
  entries: z.array(TerminalEntry),
});
export type TerminalSessionDetail = z.infer<typeof TerminalSessionDetail>;

export const CreateTerminalRequest = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  cwd: z.string().trim().max(240).optional(),
  profileSlug: z.string().trim().min(1).max(64).optional(),
});
export type CreateTerminalRequest = z.infer<typeof CreateTerminalRequest>;

export const ExecTerminalRequest = z.object({
  command: z.string().min(1).max(8000),
  timeoutSec: z.number().int().min(1).max(300).optional(),
});
export type ExecTerminalRequest = z.infer<typeof ExecTerminalRequest>;

export const ExecTerminalResponse = z.object({
  sessionId: z.string(),
  cwd: z.string(),
  entry: TerminalEntry,
});
export type ExecTerminalResponse = z.infer<typeof ExecTerminalResponse>;

export const ProcessStatus = z.enum(['running', 'exited', 'stopped']);
export type ProcessStatus = z.infer<typeof ProcessStatus>;

export const ProcessLogLine = z.object({
  id: z.number().int().nonnegative(),
  stream: z.enum(['stdout', 'stderr']),
  text: z.string(),
  timestamp: z.string(),
});
export type ProcessLogLine = z.infer<typeof ProcessLogLine>;

export const BackgroundProcessSummary = z.object({
  id: z.string(),
  name: z.string(),
  profileSlug: z.string().nullable(),
  command: z.string(),
  cwd: z.string(),
  pid: z.number().int().nullable(),
  status: ProcessStatus,
  exitCode: z.number().int().nullable(),
  logCount: z.number().int().nonnegative(),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
});
export type BackgroundProcessSummary = z.infer<typeof BackgroundProcessSummary>;

export const BackgroundProcessDetail = BackgroundProcessSummary.extend({
  logs: z.array(ProcessLogLine),
});
export type BackgroundProcessDetail = z.infer<typeof BackgroundProcessDetail>;

export const StartProcessRequest = z.object({
  name: z.string().trim().min(1).max(80),
  command: z.string().trim().min(1).max(4000),
  cwd: z.string().trim().max(240).optional(),
  profileSlug: z.string().trim().min(1).max(64).optional(),
});
export type StartProcessRequest = z.infer<typeof StartProcessRequest>;

export const BrowserStatus = z.enum(['ready', 'busy', 'closed']);
export type BrowserStatus = z.infer<typeof BrowserStatus>;

export const BrowserViewport = z.object({
  width: z.number().int().min(320).max(2560),
  height: z.number().int().min(240).max(1600),
});
export type BrowserViewport = z.infer<typeof BrowserViewport>;

export const BrowserConsoleEntry = z.object({
  id: z.number().int().nonnegative(),
  level: z.string(),
  text: z.string(),
  timestamp: z.string(),
});
export type BrowserConsoleEntry = z.infer<typeof BrowserConsoleEntry>;

export const BrowserActionLogEntry = z.object({
  id: z.number().int().nonnegative(),
  action: z.string(),
  target: z.string(),
  ok: z.boolean(),
  detail: z.string(),
  durationMs: z.number().int().nonnegative(),
  timestamp: z.string(),
});
export type BrowserActionLogEntry = z.infer<typeof BrowserActionLogEntry>;

export const BrowserElementSummary = z.object({
  tag: z.string(),
  role: z.string(),
  text: z.string(),
  selector: z.string(),
  href: z.string().nullable(),
});
export type BrowserElementSummary = z.infer<typeof BrowserElementSummary>;

export const BrowserPageSnapshot = z.object({
  url: z.string(),
  title: z.string(),
  text: z.string(),
  elements: z.array(BrowserElementSummary),
  consoleLogs: z.array(BrowserConsoleEntry),
  pageErrors: z.array(z.string()),
});
export type BrowserPageSnapshot = z.infer<typeof BrowserPageSnapshot>;

export const BrowserSessionSummary = z.object({
  id: z.string(),
  name: z.string(),
  profileSlug: z.string().nullable(),
  url: z.string(),
  title: z.string(),
  viewport: BrowserViewport,
  status: BrowserStatus,
  screenshotSeq: z.number().int().nonnegative(),
  actionCount: z.number().int().nonnegative(),
  consoleCount: z.number().int().nonnegative(),
  errorCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  lastActivityAt: z.string(),
});
export type BrowserSessionSummary = z.infer<typeof BrowserSessionSummary>;

export const BrowserSessionDetail = BrowserSessionSummary.extend({
  lastScreenshotBase64: z.string().nullable(),
  consoleLogs: z.array(BrowserConsoleEntry),
  pageErrors: z.array(z.string()),
  actionHistory: z.array(BrowserActionLogEntry),
  textExcerpt: z.string(),
  elements: z.array(BrowserElementSummary),
});
export type BrowserSessionDetail = z.infer<typeof BrowserSessionDetail>;

export const CreateBrowserRequest = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  url: z.string().trim().max(2048).optional(),
  profileSlug: z.string().trim().min(1).max(64).optional(),
  viewport: BrowserViewport.optional(),
});
export type CreateBrowserRequest = z.infer<typeof CreateBrowserRequest>;

export const BrowserNavigateRequest = z.object({
  url: z.string().trim().min(1).max(2048),
  waitUntil: z.enum(['load', 'domcontentloaded', 'networkidle']).default('domcontentloaded'),
});
export type BrowserNavigateRequest = z.infer<typeof BrowserNavigateRequest>;

export const BrowserActionType = z.enum([
  'click',
  'fill',
  'type',
  'press',
  'scroll',
  'wait',
  'back',
  'reload',
  'evaluate',
]);
export type BrowserActionType = z.infer<typeof BrowserActionType>;

export const BrowserActionRequest = z.object({
  action: BrowserActionType,
  selector: z.string().trim().max(500).optional(),
  text: z.string().max(4000).optional(),
  value: z.string().max(10000).optional(),
  key: z.string().max(64).optional(),
  deltaY: z.number().int().min(-5000).max(5000).optional(),
  timeoutMs: z.number().int().min(200).max(30000).optional(),
  expression: z.string().max(4000).optional(),
});
export type BrowserActionRequest = z.infer<typeof BrowserActionRequest>;

export const BrowserActionResponse = z.object({
  session: BrowserSessionDetail,
  result: z.unknown().optional(),
});
export type BrowserActionResponse = z.infer<typeof BrowserActionResponse>;

export const AgentsWorkspaceSnapshot = z.object({
  workspaceRoot: z.string(),
  browserAvailable: z.boolean(),
  profiles: z.array(AgentProfile),
  terminals: z.array(TerminalSessionSummary),
  processes: z.array(BackgroundProcessSummary),
  browsers: z.array(BrowserSessionSummary),
});
export type AgentsWorkspaceSnapshot = z.infer<typeof AgentsWorkspaceSnapshot>;

export const AgentEvent = z.object({
  type: z.enum([
    'profiles_changed',
    'terminal_updated',
    'terminal_closed',
    'process_updated',
    'process_removed',
    'browser_updated',
    'browser_closed',
  ]),
  id: z.string().optional(),
  timestamp: z.string(),
});
export type AgentEvent = z.infer<typeof AgentEvent>;
