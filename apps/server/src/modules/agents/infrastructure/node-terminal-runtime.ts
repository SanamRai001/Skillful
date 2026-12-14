import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { err, ok, type Result } from '../../../shared-kernel/index.ts';
import type { AgentEventBus, TerminalRuntime } from '../application/ports.ts';
import {
  type AgentsError,
  actionFailed,
  invalidWorkspacePath,
  processNotFound,
  sessionLimitReached,
  terminalNotFound,
} from '../domain/errors.ts';
import type {
  BackgroundProcessDetail,
  BackgroundProcessSummary,
  ProcessLogLine,
  ProcessStatus,
  TerminalEntry,
  TerminalSessionDetail,
  TerminalSessionSummary,
  TerminalStatus,
} from '../domain/runtime-types.ts';

const MAX_TERMINALS = 12;
const MAX_PROCESSES = 10;
const MAX_ENTRIES_PER_TERMINAL = 100;
const MAX_STREAM_CHARS = 65_536;
const MAX_PROCESS_LOG_LINES = 400;
const DEFAULT_TIMEOUT_SEC = 30;
const MAX_TIMEOUT_SEC = 300;
const SHELL_PATH = existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';

type InternalTerminal = {
  id: string;
  name: string;
  profileSlug: string | null;
  cwdAbs: string;
  status: TerminalStatus;
  entries: TerminalEntry[];
  activeChild: ChildProcess | null;
  createdAt: string;
  lastActivityAt: string;
};

type InternalProcess = {
  id: string;
  name: string;
  profileSlug: string | null;
  command: string;
  cwdAbs: string;
  pid: number | null;
  status: ProcessStatus;
  exitCode: number | null;
  logs: ProcessLogLine[];
  nextLogId: number;
  child: ChildProcess | null;
  startedAt: string;
  endedAt: string | null;
  emitTimer: NodeJS.Timeout | null;
};

function isInsideWorkspace(root: string, candidate: string): boolean {
  return candidate === root || candidate.startsWith(`${root}${sep}`);
}

function toDisplayCwd(root: string, abs: string): string {
  const rel = relative(root, abs);
  return rel === '' ? '.' : rel.split(sep).join('/');
}

function resolveConfinedDirectory(
  workspaceRoot: string,
  requested: string | undefined,
): Result<string, AgentsError> {
  const rel = (requested ?? '.').trim() || '.';
  const candidate = resolve(workspaceRoot, rel);
  if (!isInsideWorkspace(workspaceRoot, candidate)) {
    return err(invalidWorkspacePath('working directory must stay inside the workspace root'));
  }
  if (!existsSync(candidate) || !statSync(candidate).isDirectory()) {
    return err(invalidWorkspacePath(`directory "${rel}" does not exist in workspace`));
  }
  return ok(candidate);
}

function appendCapped(current: string, chunk: string): string {
  if (current.length >= MAX_STREAM_CHARS) return current;
  const remaining = MAX_STREAM_CHARS - current.length;
  if (chunk.length <= remaining) return current + chunk;
  return `${current}${chunk.slice(0, remaining)}\n…[output truncated]`;
}

function killProcessGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  const pid = child.pid;
  if (pid === undefined) return;
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // Process already exited.
    }
  }
}

async function stopChildGracefully(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.killed) return;
  await new Promise<void>((resolveStop) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(hardKill);
      resolveStop();
    };
    child.once('exit', finish);
    child.once('close', finish);
    killProcessGroup(child, 'SIGTERM');
    const hardKill = setTimeout(() => {
      killProcessGroup(child, 'SIGKILL');
      finish();
    }, 1500);
    hardKill.unref();
  });
}

/**
 * Local Node.js runtime providing persistent shell sessions (with stateful `cwd` tracking inside
 * the workspace boundary) and managed long-running background processes with bounded log streams.
 */
export class NodeTerminalRuntime implements TerminalRuntime {
  readonly workspaceRoot: string;
  private readonly terminals = new Map<string, InternalTerminal>();
  private readonly processes = new Map<string, InternalProcess>();
  private readonly events: AgentEventBus;
  private terminalCounter = 0;

  constructor(opts: { workspaceRoot: string; events: AgentEventBus }) {
    this.workspaceRoot = resolve(opts.workspaceRoot);
    this.events = opts.events;
  }

  private summarizeTerminal(t: InternalTerminal): TerminalSessionSummary {
    const last = t.entries.at(-1);
    return {
      id: t.id,
      name: t.name,
      profileSlug: t.profileSlug,
      cwd: toDisplayCwd(this.workspaceRoot, t.cwdAbs),
      status: t.status,
      entryCount: t.entries.length,
      lastCommand: last?.command ?? null,
      lastExitCode: last?.exitCode ?? null,
      createdAt: t.createdAt,
      lastActivityAt: t.lastActivityAt,
    };
  }

  private detailTerminal(t: InternalTerminal): TerminalSessionDetail {
    return {
      ...this.summarizeTerminal(t),
      entries: t.entries.map((e) => ({ ...e })),
    };
  }

  private summarizeProcess(p: InternalProcess): BackgroundProcessSummary {
    return {
      id: p.id,
      name: p.name,
      profileSlug: p.profileSlug,
      command: p.command,
      cwd: toDisplayCwd(this.workspaceRoot, p.cwdAbs),
      pid: p.pid,
      status: p.status,
      exitCode: p.exitCode,
      logCount: p.logs.length,
      startedAt: p.startedAt,
      endedAt: p.endedAt,
    };
  }

  private detailProcess(p: InternalProcess): BackgroundProcessDetail {
    return {
      ...this.summarizeProcess(p),
      logs: p.logs.map((l) => ({ ...l })),
    };
  }

  private emitTerminal(id: string): void {
    this.events.emit({ type: 'terminal_updated', id, timestamp: new Date().toISOString() });
  }

  private emitProcessSoon(proc: InternalProcess): void {
    if (proc.emitTimer) return;
    proc.emitTimer = setTimeout(() => {
      proc.emitTimer = null;
      this.events.emit({
        type: 'process_updated',
        id: proc.id,
        timestamp: new Date().toISOString(),
      });
    }, 120);
    proc.emitTimer.unref();
  }

  private emitProcessNow(id: string): void {
    const proc = this.processes.get(id);
    if (proc?.emitTimer) {
      clearTimeout(proc.emitTimer);
      proc.emitTimer = null;
    }
    this.events.emit({ type: 'process_updated', id, timestamp: new Date().toISOString() });
  }

  listTerminals(): TerminalSessionSummary[] {
    return [...this.terminals.values()]
      .toSorted((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt))
      .map((t) => this.summarizeTerminal(t));
  }

  getTerminal(id: string): TerminalSessionDetail | null {
    const found = this.terminals.get(id);
    return found ? this.detailTerminal(found) : null;
  }

  async createTerminal(opts: {
    name?: string | undefined;
    cwd?: string | undefined;
    profileSlug?: string | null | undefined;
  }): Promise<Result<TerminalSessionDetail, AgentsError>> {
    if (this.terminals.size >= MAX_TERMINALS) {
      return err(sessionLimitReached('terminal', MAX_TERMINALS));
    }
    const resolvedCwd = resolveConfinedDirectory(this.workspaceRoot, opts.cwd);
    if (!resolvedCwd.ok) return resolvedCwd;

    this.terminalCounter += 1;
    const now = new Date().toISOString();
    const id = `term_${randomBytes(4).toString('hex')}`;
    const name = opts.name?.trim() || `Shell ${this.terminalCounter}`;
    const session: InternalTerminal = {
      id,
      name,
      profileSlug: opts.profileSlug ?? null,
      cwdAbs: resolvedCwd.value,
      status: 'idle',
      entries: [],
      activeChild: null,
      createdAt: now,
      lastActivityAt: now,
    };
    this.terminals.set(id, session);
    this.emitTerminal(id);
    return ok(this.detailTerminal(session));
  }

  async execCommand(
    id: string,
    opts: { command: string; timeoutSec?: number | undefined },
  ): Promise<Result<{ sessionId: string; cwd: string; entry: TerminalEntry }, AgentsError>> {
    const session = this.terminals.get(id);
    if (!session || session.status === 'closed') return err(terminalNotFound(id));
    if (session.status === 'running') {
      return err(actionFailed(`terminal "${session.name}" is already running a command`));
    }

    const command = opts.command.trim();
    if (command.length === 0) {
      return err(actionFailed('command cannot be empty'));
    }

    const timeoutSec = Math.max(
      1,
      Math.min(MAX_TIMEOUT_SEC, Math.floor(opts.timeoutSec ?? DEFAULT_TIMEOUT_SEC)),
    );
    const sentinel = `__AGENT_PWD_${randomBytes(6).toString('hex')}__`;
    const wrapped = `${command}\n__AGENT_EXIT=$?\nprintf '\\n%s%s\\n' '${sentinel}' "$(pwd)"\nexit $__AGENT_EXIT`;

    const startedAt = new Date().toISOString();
    const startedMs = performance.now();
    session.status = 'running';
    session.lastActivityAt = startedAt;
    this.emitTerminal(id);

    let stdoutRaw = '';
    let stderr = '';
    let exitCode: number | null = null;
    let timedOut = false;

    const child = spawn(SHELL_PATH, ['-c', wrapped], {
      cwd: session.cwdAbs,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        TERM: 'dumb',
        CI: '1',
      },
    });
    session.activeChild = child;

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutRaw = appendCapped(stdoutRaw, chunk.toString('utf8'));
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = appendCapped(stderr, chunk.toString('utf8'));
    });

    await new Promise<void>((resolveDone) => {
      let finished = false;
      const done = (code: number | null) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        exitCode = code;
        resolveDone();
      };
      const timer = setTimeout(() => {
        timedOut = true;
        killProcessGroup(child, 'SIGTERM');
        const force = setTimeout(() => killProcessGroup(child, 'SIGKILL'), 1000);
        force.unref();
      }, timeoutSec * 1000);
      timer.unref();

      child.once('error', (error: Error) => {
        stderr = appendCapped(stderr, `${error.message}\n`);
        done(1);
      });
      child.once('close', (code) => done(code));
    });

    session.activeChild = null;
    const completedAt = new Date().toISOString();
    const durationMs = Math.max(0, Math.round(performance.now() - startedMs));

    // Extract updated working directory if printed cleanly via sentinel, keeping it confined.
    let stdout = stdoutRaw;
    const markerIdx = stdoutRaw.lastIndexOf(sentinel);
    if (markerIdx !== -1) {
      const before = stdoutRaw.slice(0, markerIdx);
      const after = stdoutRaw.slice(markerIdx + sentinel.length).trim();
      const firstLine = after.split(/\r?\n/)[0]?.trim() ?? '';
      stdout = before.endsWith('\n') ? before.slice(0, -1) : before;
      if (firstLine !== '') {
        const nextAbs = resolve(firstLine);
        if (isInsideWorkspace(this.workspaceRoot, nextAbs) && existsSync(nextAbs)) {
          session.cwdAbs = nextAbs;
        }
      }
    }

    const entry: TerminalEntry = {
      id: randomUUID(),
      command,
      cwd: toDisplayCwd(this.workspaceRoot, session.cwdAbs),
      stdout,
      stderr,
      exitCode,
      timedOut,
      durationMs,
      startedAt,
      completedAt,
    };

    session.entries.push(entry);
    if (session.entries.length > MAX_ENTRIES_PER_TERMINAL) {
      session.entries.splice(0, session.entries.length - MAX_ENTRIES_PER_TERMINAL);
    }
    if (this.terminals.has(id)) {
      session.status = 'idle';
    }
    session.lastActivityAt = completedAt;
    this.emitTerminal(id);

    return ok({
      sessionId: session.id,
      cwd: toDisplayCwd(this.workspaceRoot, session.cwdAbs),
      entry,
    });
  }

  clearTerminal(id: string): Result<TerminalSessionDetail, AgentsError> {
    const session = this.terminals.get(id);
    if (!session) return err(terminalNotFound(id));
    session.entries = [];
    session.lastActivityAt = new Date().toISOString();
    this.emitTerminal(id);
    return ok(this.detailTerminal(session));
  }

  async closeTerminal(id: string): Promise<Result<void, AgentsError>> {
    const session = this.terminals.get(id);
    if (!session) return err(terminalNotFound(id));
    session.status = 'closed';
    if (session.activeChild) {
      await stopChildGracefully(session.activeChild);
      session.activeChild = null;
    }
    this.terminals.delete(id);
    this.events.emit({ type: 'terminal_closed', id, timestamp: new Date().toISOString() });
    return ok(undefined);
  }

  listProcesses(): BackgroundProcessSummary[] {
    return [...this.processes.values()]
      .toSorted((a, b) => b.startedAt.localeCompare(a.startedAt))
      .map((p) => this.summarizeProcess(p));
  }

  getProcess(id: string): BackgroundProcessDetail | null {
    const found = this.processes.get(id);
    return found ? this.detailProcess(found) : null;
  }

  private attachProcessChild(proc: InternalProcess): void {
    const child = spawn(SHELL_PATH, ['-c', proc.command], {
      cwd: proc.cwdAbs,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        TERM: 'dumb',
      },
    });
    proc.child = child;
    proc.pid = child.pid ?? null;
    proc.status = 'running';
    proc.exitCode = null;
    proc.endedAt = null;

    const pushChunk = (stream: 'stdout' | 'stderr', raw: string) => {
      const lines = raw.replace(/\r\n/g, '\n').split('\n');
      const now = new Date().toISOString();
      for (const line of lines) {
        if (line === '' && lines.length > 1) continue;
        proc.nextLogId += 1;
        proc.logs.push({
          id: proc.nextLogId,
          stream,
          text: line.slice(0, 4000),
          timestamp: now,
        });
      }
      if (proc.logs.length > MAX_PROCESS_LOG_LINES) {
        proc.logs.splice(0, proc.logs.length - MAX_PROCESS_LOG_LINES);
      }
      this.emitProcessSoon(proc);
    };

    child.stdout.on('data', (chunk: Buffer) => pushChunk('stdout', chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => pushChunk('stderr', chunk.toString('utf8')));
    child.once('error', (error: Error) => {
      pushChunk('stderr', error.message);
      proc.status = 'exited';
      proc.exitCode = 1;
      proc.endedAt = new Date().toISOString();
      proc.child = null;
      this.emitProcessNow(proc.id);
    });
    child.once('close', (code) => {
      if (proc.child !== child) return;
      proc.child = null;
      if (proc.status === 'running') {
        proc.status = 'exited';
      }
      proc.exitCode = code;
      proc.endedAt = new Date().toISOString();
      this.emitProcessNow(proc.id);
    });
  }

  async startProcess(opts: {
    name: string;
    command: string;
    cwd?: string | undefined;
    profileSlug?: string | null | undefined;
  }): Promise<Result<BackgroundProcessDetail, AgentsError>> {
    if (this.processes.size >= MAX_PROCESSES) {
      return err(sessionLimitReached('background process', MAX_PROCESSES));
    }
    const resolvedCwd = resolveConfinedDirectory(this.workspaceRoot, opts.cwd);
    if (!resolvedCwd.ok) return resolvedCwd;

    const id = `proc_${randomBytes(4).toString('hex')}`;
    const proc: InternalProcess = {
      id,
      name: opts.name.trim(),
      profileSlug: opts.profileSlug ?? null,
      command: opts.command.trim(),
      cwdAbs: resolvedCwd.value,
      pid: null,
      status: 'running',
      exitCode: null,
      logs: [],
      nextLogId: 0,
      child: null,
      startedAt: new Date().toISOString(),
      endedAt: null,
      emitTimer: null,
    };
    this.processes.set(id, proc);
    this.attachProcessChild(proc);
    this.emitProcessNow(id);
    return ok(this.detailProcess(proc));
  }

  async stopProcess(id: string): Promise<Result<BackgroundProcessDetail, AgentsError>> {
    const proc = this.processes.get(id);
    if (!proc) return err(processNotFound(id));
    if (proc.child) {
      proc.status = 'stopped';
      await stopChildGracefully(proc.child);
      proc.child = null;
      proc.endedAt = new Date().toISOString();
      this.emitProcessNow(id);
    }
    return ok(this.detailProcess(proc));
  }

  async restartProcess(id: string): Promise<Result<BackgroundProcessDetail, AgentsError>> {
    const proc = this.processes.get(id);
    if (!proc) return err(processNotFound(id));
    if (proc.child) {
      proc.status = 'stopped';
      await stopChildGracefully(proc.child);
      proc.child = null;
    }
    proc.startedAt = new Date().toISOString();
    proc.nextLogId += 1;
    proc.logs.push({
      id: proc.nextLogId,
      stream: 'stdout',
      text: '--- process restarted ---',
      timestamp: proc.startedAt,
    });
    this.attachProcessChild(proc);
    this.emitProcessNow(id);
    return ok(this.detailProcess(proc));
  }

  async removeProcess(id: string): Promise<Result<void, AgentsError>> {
    const proc = this.processes.get(id);
    if (!proc) return err(processNotFound(id));
    if (proc.emitTimer) {
      clearTimeout(proc.emitTimer);
      proc.emitTimer = null;
    }
    if (proc.child) {
      proc.status = 'stopped';
      await stopChildGracefully(proc.child);
      proc.child = null;
    }
    this.processes.delete(id);
    this.events.emit({ type: 'process_removed', id, timestamp: new Date().toISOString() });
    return ok(undefined);
  }

  async closeAll(): Promise<void> {
    const stops: Promise<void>[] = [];
    for (const term of this.terminals.values()) {
      term.status = 'closed';
      if (term.activeChild) stops.push(stopChildGracefully(term.activeChild));
    }
    for (const proc of this.processes.values()) {
      if (proc.emitTimer) {
        clearTimeout(proc.emitTimer);
        proc.emitTimer = null;
      }
      if (proc.child) {
        proc.status = 'stopped';
        stops.push(stopChildGracefully(proc.child));
      }
    }
    await Promise.all(stops);
    this.terminals.clear();
    this.processes.clear();
  }
}
