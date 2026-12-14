export type TerminalStatus = 'idle' | 'running' | 'closed';

export type TerminalEntry = {
  id: string;
  command: string;
  cwd: string;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  startedAt: string;
  completedAt: string;
};

export type TerminalSessionSummary = {
  id: string;
  name: string;
  profileSlug: string | null;
  cwd: string;
  status: TerminalStatus;
  entryCount: number;
  lastCommand: string | null;
  lastExitCode: number | null;
  createdAt: string;
  lastActivityAt: string;
};

export type TerminalSessionDetail = TerminalSessionSummary & {
  entries: TerminalEntry[];
};

export type ProcessStatus = 'running' | 'exited' | 'stopped';

export type ProcessLogLine = {
  id: number;
  stream: 'stdout' | 'stderr';
  text: string;
  timestamp: string;
};

export type BackgroundProcessSummary = {
  id: string;
  name: string;
  profileSlug: string | null;
  command: string;
  cwd: string;
  pid: number | null;
  status: ProcessStatus;
  exitCode: number | null;
  logCount: number;
  startedAt: string;
  endedAt: string | null;
};

export type BackgroundProcessDetail = BackgroundProcessSummary & {
  logs: ProcessLogLine[];
};

export type BrowserStatus = 'ready' | 'busy' | 'closed';

export type BrowserViewport = {
  width: number;
  height: number;
};

export type BrowserConsoleEntry = {
  id: number;
  level: string;
  text: string;
  timestamp: string;
};

export type BrowserActionLogEntry = {
  id: number;
  action: string;
  target: string;
  ok: boolean;
  detail: string;
  durationMs: number;
  timestamp: string;
};

export type BrowserElementSummary = {
  tag: string;
  role: string;
  text: string;
  selector: string;
  href: string | null;
};

export type BrowserPageSnapshot = {
  url: string;
  title: string;
  text: string;
  elements: BrowserElementSummary[];
  consoleLogs: BrowserConsoleEntry[];
  pageErrors: string[];
};

export type BrowserSessionSummary = {
  id: string;
  name: string;
  profileSlug: string | null;
  url: string;
  title: string;
  viewport: BrowserViewport;
  status: BrowserStatus;
  screenshotSeq: number;
  actionCount: number;
  consoleCount: number;
  errorCount: number;
  createdAt: string;
  lastActivityAt: string;
};

export type BrowserSessionDetail = BrowserSessionSummary & {
  lastScreenshotBase64: string | null;
  consoleLogs: BrowserConsoleEntry[];
  pageErrors: string[];
  actionHistory: BrowserActionLogEntry[];
  textExcerpt: string;
  elements: BrowserElementSummary[];
};

export type BrowserActionInput = {
  action: 'click' | 'fill' | 'type' | 'press' | 'scroll' | 'wait' | 'back' | 'reload' | 'evaluate';
  selector?: string | undefined;
  text?: string | undefined;
  value?: string | undefined;
  key?: string | undefined;
  deltaY?: number | undefined;
  timeoutMs?: number | undefined;
  expression?: string | undefined;
};

export type AgentEventType =
  | 'profiles_changed'
  | 'terminal_updated'
  | 'terminal_closed'
  | 'process_updated'
  | 'process_removed'
  | 'browser_updated'
  | 'browser_closed';

export type AgentEvent = {
  type: AgentEventType;
  id?: string | undefined;
  timestamp: string;
};
