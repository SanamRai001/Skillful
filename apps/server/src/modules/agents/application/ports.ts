import type { Clock, Result } from '../../../shared-kernel/index.ts';
import type { AgentProfile } from '../domain/agent-profile.ts';
import type { AgentsError } from '../domain/errors.ts';
import type {
  AgentEvent,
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

export interface AgentProfileRepository {
  list(): Promise<AgentProfile[]>;
  findBySlug(slug: string): Promise<AgentProfile | null>;
  save(profile: AgentProfile): Promise<void>;
  delete(slug: string): Promise<boolean>;
}

export interface TerminalRuntime {
  readonly workspaceRoot: string;
  listTerminals(): TerminalSessionSummary[];
  getTerminal(id: string): TerminalSessionDetail | null;
  createTerminal(opts: {
    name?: string | undefined;
    cwd?: string | undefined;
    profileSlug?: string | null | undefined;
  }): Promise<Result<TerminalSessionDetail, AgentsError>>;
  execCommand(
    id: string,
    opts: { command: string; timeoutSec?: number | undefined },
  ): Promise<Result<{ sessionId: string; cwd: string; entry: TerminalEntry }, AgentsError>>;
  clearTerminal(id: string): Result<TerminalSessionDetail, AgentsError>;
  closeTerminal(id: string): Promise<Result<void, AgentsError>>;

  listProcesses(): BackgroundProcessSummary[];
  getProcess(id: string): BackgroundProcessDetail | null;
  startProcess(opts: {
    name: string;
    command: string;
    cwd?: string | undefined;
    profileSlug?: string | null | undefined;
  }): Promise<Result<BackgroundProcessDetail, AgentsError>>;
  stopProcess(id: string): Promise<Result<BackgroundProcessDetail, AgentsError>>;
  restartProcess(id: string): Promise<Result<BackgroundProcessDetail, AgentsError>>;
  removeProcess(id: string): Promise<Result<void, AgentsError>>;
  closeAll(): Promise<void>;
}

export interface BrowserRuntime {
  isAvailable(): boolean;
  listBrowsers(): BrowserSessionSummary[];
  getBrowser(id: string): BrowserSessionDetail | null;
  createBrowser(opts: {
    name?: string | undefined;
    url?: string | undefined;
    profileSlug?: string | null | undefined;
    viewport?: BrowserViewport | undefined;
  }): Promise<Result<BrowserSessionDetail, AgentsError>>;
  navigate(
    id: string,
    opts: { url: string; waitUntil?: 'load' | 'domcontentloaded' | 'networkidle' | undefined },
  ): Promise<Result<BrowserSessionDetail, AgentsError>>;
  performAction(
    id: string,
    input: BrowserActionInput,
  ): Promise<Result<{ session: BrowserSessionDetail; result?: unknown }, AgentsError>>;
  readPage(id: string): Promise<Result<BrowserPageSnapshot, AgentsError>>;
  screenshot(
    id: string,
    opts?: { fullPage?: boolean | undefined },
  ): Promise<Result<{ session: BrowserSessionDetail; base64: string }, AgentsError>>;
  closeBrowser(id: string): Promise<Result<void, AgentsError>>;
  closeAll(): Promise<void>;
}

export interface AgentEventBus {
  emit(event: AgentEvent): void;
  subscribe(listener: (event: AgentEvent) => void): () => void;
}

export type AgentsDeps = {
  profiles: AgentProfileRepository;
  terminals: TerminalRuntime;
  browsers: BrowserRuntime;
  events: AgentEventBus;
  clock: Clock;
};
