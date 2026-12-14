import type {
  AgentProfile,
  BackgroundProcessSummary,
  TerminalSessionSummary,
} from '@skills/contracts';
import {
  EraserIcon,
  PlayIcon,
  PlusIcon,
  RotateCwIcon,
  SquareIcon,
  TerminalIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import {
  useClearTerminal,
  useCloseTerminal,
  useCreateTerminal,
  useExecTerminal,
  useProcessDetail,
  useRemoveProcess,
  useRestartProcess,
  useStartProcess,
  useStopProcess,
  useTerminalDetail,
} from '@/api/agent-queries.ts';
import { EmptyState } from '@/components/EmptyState.tsx';
import { ErrorAlert } from '@/components/ErrorAlert.tsx';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { formatRelative } from '@/lib/format.ts';
import { notify } from '@/lib/notify.ts';
import { cn } from '@/lib/utils.ts';

type Selection =
  | { kind: 'terminal'; id: string }
  | { kind: 'process'; id: string }
  | null;

interface TerminalsPanelProps {
  profiles: AgentProfile[];
  terminals: TerminalSessionSummary[];
  processes: BackgroundProcessSummary[];
  selected: Selection;
  onSelect: (next: Selection) => void;
}

const TIMEOUT_OPTIONS = [
  { value: '15', label: '15s' },
  { value: '30', label: '30s' },
  { value: '60', label: '60s' },
  { value: '120', label: '120s' },
];

export function TerminalsPanel({
  profiles,
  terminals,
  processes,
  selected,
  onSelect,
}: TerminalsPanelProps) {
  const [newShellOpen, setNewShellOpen] = useState(false);
  const [shellName, setShellName] = useState('');
  const [shellCwd, setShellCwd] = useState('.');
  const [shellProfile, setShellProfile] = useState('');

  const [newProcOpen, setNewProcOpen] = useState(false);
  const [procName, setProcName] = useState('');
  const [procCommand, setProcCommand] = useState('');
  const [procCwd, setProcCwd] = useState('.');
  const [procProfile, setProcProfile] = useState('');

  const [command, setCommand] = useState('');
  const [timeoutSec, setTimeoutSec] = useState('30');
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);

  const outputRef = useRef<HTMLDivElement>(null);

  const createTerminal = useCreateTerminal();
  const execTerminal = useExecTerminal();
  const clearTerminal = useClearTerminal();
  const closeTerminal = useCloseTerminal();
  const startProcess = useStartProcess();
  const stopProcess = useStopProcess();
  const restartProcess = useRestartProcess();
  const removeProcess = useRemoveProcess();

  // Auto-select the first available terminal or process if current selection disappears.
  const activeSelection: Selection = (() => {
    if (selected?.kind === 'terminal' && terminals.some((t) => t.id === selected.id)) {
      return selected;
    }
    if (selected?.kind === 'process' && processes.some((p) => p.id === selected.id)) {
      return selected;
    }
    if (terminals[0]) return { kind: 'terminal', id: terminals[0].id };
    if (processes[0]) return { kind: 'process', id: processes[0].id };
    return null;
  })();

  const terminalDetail = useTerminalDetail(
    activeSelection?.kind === 'terminal' ? activeSelection.id : null,
  );
  const processDetail = useProcessDetail(
    activeSelection?.kind === 'process' ? activeSelection.id : null,
  );

  const outputCount =
    activeSelection?.kind === 'terminal'
      ? (terminalDetail.data?.entries.length ?? 0)
      : (processDetail.data?.logs.length ?? 0);

  useEffect(() => {
    const el = outputRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [outputCount, activeSelection?.id]);

  async function onCreateShell(e: FormEvent) {
    e.preventDefault();
    try {
      const created = await createTerminal.mutateAsync({
        ...(shellName.trim() ? { name: shellName.trim() } : {}),
        ...(shellCwd.trim() ? { cwd: shellCwd.trim() } : {}),
        ...(shellProfile ? { profileSlug: shellProfile } : {}),
      });
      setNewShellOpen(false);
      setShellName('');
      setShellCwd('.');
      setShellProfile('');
      onSelect({ kind: 'terminal', id: created.id });
      notify.success(`Terminal “${created.name}” created`);
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Could not create terminal');
    }
  }

  async function onStartProcess(e: FormEvent) {
    e.preventDefault();
    if (!procName.trim() || !procCommand.trim()) return;
    try {
      const created = await startProcess.mutateAsync({
        name: procName.trim(),
        command: procCommand.trim(),
        ...(procCwd.trim() ? { cwd: procCwd.trim() } : {}),
        ...(procProfile ? { profileSlug: procProfile } : {}),
      });
      setNewProcOpen(false);
      setProcName('');
      setProcCommand('');
      setProcCwd('.');
      setProcProfile('');
      onSelect({ kind: 'process', id: created.id });
      notify.success(`Started process “${created.name}”`);
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Could not start process');
    }
  }

  async function onRunCommand(e: FormEvent) {
    e.preventDefault();
    if (activeSelection?.kind !== 'terminal') return;
    const trimmed = command.trim();
    if (!trimmed) return;
    setCmdHistory((prev) => [trimmed, ...prev.slice(0, 49)]);
    setHistoryIdx(-1);
    setCommand('');
    try {
      await execTerminal.mutateAsync({
        id: activeSelection.id,
        body: {
          command: trimmed,
          timeoutSec: Number.parseInt(timeoutSec, 10) || 30,
        },
      });
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Command execution failed');
    }
  }

  function onCommandKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowUp' && cmdHistory.length > 0) {
      e.preventDefault();
      const nextIdx = Math.min(cmdHistory.length - 1, historyIdx + 1);
      setHistoryIdx(nextIdx);
      setCommand(cmdHistory[nextIdx] ?? '');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyIdx <= 0) {
        setHistoryIdx(-1);
        setCommand('');
      } else {
        const nextIdx = historyIdx - 1;
        setHistoryIdx(nextIdx);
        setCommand(cmdHistory[nextIdx] ?? '');
      }
    }
  }

  async function onCloseShell(id: string) {
    try {
      await closeTerminal.mutateAsync(id);
      if (activeSelection?.kind === 'terminal' && activeSelection.id === id) {
        onSelect(null);
      }
      notify.success('Terminal closed');
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Could not close terminal');
    }
  }

  async function onRemoveProcess(id: string) {
    try {
      await removeProcess.mutateAsync(id);
      onSelect(null);
      notify.success('Background process removed');
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Could not remove process');
    }
  }

  const profileOptions = [
    { value: '', label: 'None (default workspace)' },
    ...profiles.map((p) => ({ value: p.slug, label: `${p.name} (${p.workspacePath})` })),
  ];

  return (
    <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
      {/* Left rail: Shell sessions + Background processes */}
      <aside className="flex flex-col gap-5 rounded-lg border bg-card p-3.5">
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Shell sessions</h2>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs whitespace-nowrap"
              onClick={() => setNewShellOpen(true)}
            >
              <PlusIcon aria-hidden className="size-3.5" />
              New shell
            </Button>
          </div>
          {terminals.length === 0 ? (
            <p className="px-1 py-2 text-xs text-muted-foreground">
              No active shells. Create one or let an agent call terminal_create.
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {terminals.map((term) => {
                const isSelected =
                  activeSelection?.kind === 'terminal' && activeSelection.id === term.id;
                return (
                  <li key={term.id} className="group flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onSelect({ kind: 'terminal', id: term.id })}
                      className={cn(
                        'flex min-w-0 flex-1 flex-col gap-0.5 rounded-md px-2.5 py-2 text-left transition-colors',
                        isSelected ? 'bg-secondary text-secondary-foreground' : 'hover:bg-muted/60',
                      )}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-medium">{term.name}</span>
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                          {term.status === 'running'
                            ? 'running'
                            : term.lastExitCode !== null
                              ? `exit ${term.lastExitCode}`
                              : 'idle'}
                        </span>
                      </span>
                      <span className="truncate font-mono text-xs text-muted-foreground">
                        {term.cwd} · {term.entryCount} cmds
                      </span>
                    </button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-7 shrink-0 opacity-70 hover:opacity-100"
                      aria-label={`Close ${term.name}`}
                      onClick={() => void onCloseShell(term.id)}
                    >
                      <XIcon aria-hidden className="size-3.5" />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <div className="border-t" />

        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Background processes</h2>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs whitespace-nowrap"
              onClick={() => setNewProcOpen(true)}
            >
              <PlusIcon aria-hidden className="size-3.5" />
              Start
            </Button>
          </div>
          {processes.length === 0 ? (
            <p className="px-1 py-2 text-xs text-muted-foreground">
              No background processes running. Start a dev server or watcher here or via
              process_start.
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {processes.map((proc) => {
                const isSelected =
                  activeSelection?.kind === 'process' && activeSelection.id === proc.id;
                return (
                  <li key={proc.id}>
                    <button
                      type="button"
                      onClick={() => onSelect({ kind: 'process', id: proc.id })}
                      className={cn(
                        'flex w-full min-w-0 flex-col gap-0.5 rounded-md px-2.5 py-2 text-left transition-colors',
                        isSelected ? 'bg-secondary text-secondary-foreground' : 'hover:bg-muted/60',
                      )}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-medium">{proc.name}</span>
                        <span
                          className={cn(
                            'shrink-0 font-mono text-[11px] tabular-nums',
                            proc.status === 'running'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-muted-foreground',
                          )}
                        >
                          {proc.status}
                        </span>
                      </span>
                      <span className="truncate font-mono text-xs text-muted-foreground tabular-nums">
                        {proc.pid ? `PID ${proc.pid} · ` : ''}
                        {proc.command}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </aside>

      {/* Main Pane */}
      <section className="flex min-w-0 flex-col rounded-lg border bg-card">
        {activeSelection === null ? (
          <div className="flex flex-1 items-center justify-center p-8">
            <EmptyState
              icon={TerminalIcon}
              title="No terminal or process selected"
              description="Open a persistent shell session to run commands alongside your coding agent, or start a background dev server."
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  <Button type="button" onClick={() => setNewShellOpen(true)}>
                    <PlusIcon aria-hidden />
                    New shell session
                  </Button>
                  <Button type="button" variant="outline" onClick={() => setNewProcOpen(true)}>
                    Start background process
                  </Button>
                </div>
              }
            />
          </div>
        ) : activeSelection.kind === 'terminal' ? (
          terminalDetail.isError ? (
            <div className="p-4">
              <ErrorAlert error={terminalDetail.error} />
            </div>
          ) : (
            <div className="flex min-h-[540px] flex-1 flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-semibold">
                    {terminalDetail.data?.name ?? 'Loading terminal…'}
                  </h3>
                  <p className="truncate font-mono text-xs text-muted-foreground tabular-nums">
                    {terminalDetail.data
                      ? `${terminalDetail.data.id} · cwd: ${terminalDetail.data.cwd} · ${terminalDetail.data.status}`
                      : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={clearTerminal.isPending}
                    onClick={() => void clearTerminal.mutateAsync(activeSelection.id)}
                  >
                    <EraserIcon aria-hidden className="size-3.5" />
                    Clear
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={closeTerminal.isPending}
                    onClick={() => void onCloseShell(activeSelection.id)}
                  >
                    <XIcon aria-hidden className="size-3.5" />
                    Close
                  </Button>
                </div>
              </div>

              <div
                ref={outputRef}
                className="flex-1 overflow-auto bg-zinc-950 p-4 font-mono text-xs leading-relaxed text-zinc-100"
              >
                {!terminalDetail.data || terminalDetail.data.entries.length === 0 ? (
                  <p className="text-zinc-400">
                    Session ready in{' '}
                    <span className="text-zinc-200">{terminalDetail.data?.cwd ?? '.'}</span>. Run a
                    command below or call <span className="text-zinc-200">terminal_exec</span> over
                    MCP.
                  </p>
                ) : (
                  <div className="flex flex-col gap-4">
                    {terminalDetail.data.entries.map((entry) => (
                      <div key={entry.id} className="flex flex-col gap-1 border-b border-zinc-800/80 pb-3 last:border-b-0">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="font-semibold text-zinc-50">
                            <span className="text-emerald-400">$ </span>
                            {entry.command}
                          </span>
                          <span className="text-[11px] text-zinc-400 tabular-nums">
                            {entry.timedOut
                              ? 'timed out'
                              : `exit ${entry.exitCode ?? '—'}`}{' '}
                            · {entry.durationMs} ms · {entry.cwd}
                          </span>
                        </div>
                        {entry.stdout && (
                          <pre className="whitespace-pre-wrap break-words text-zinc-200">
                            {entry.stdout}
                          </pre>
                        )}
                        {entry.stderr && (
                          <pre className="whitespace-pre-wrap break-words text-red-400">
                            <span className="mr-1.5 text-[10px] uppercase tracking-wider text-red-300">
                              stderr
                            </span>
                            {entry.stderr}
                          </pre>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <form
                onSubmit={(e) => void onRunCommand(e)}
                className="flex flex-wrap items-center gap-2 border-t bg-muted/30 p-3"
              >
                <span className="font-mono text-sm font-semibold text-muted-foreground">$</span>
                <Input
                  aria-label="Terminal command"
                  placeholder="Run a shell command (e.g. ls -la, git status, npm test)…"
                  className="min-w-[200px] flex-1 font-mono text-xs"
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                  onKeyDown={onCommandKeyDown}
                  disabled={execTerminal.isPending || terminalDetail.data?.status === 'running'}
                />
                <Select
                  items={TIMEOUT_OPTIONS}
                  value={timeoutSec}
                  onValueChange={(v) => {
                    if (typeof v === 'string') setTimeoutSec(v);
                  }}
                >
                  <SelectTrigger aria-label="Command timeout" className="w-20 font-mono text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TIMEOUT_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value} className="font-mono text-xs">
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="submit"
                  size="sm"
                  disabled={
                    execTerminal.isPending ||
                    terminalDetail.data?.status === 'running' ||
                    command.trim() === ''
                  }
                >
                  <PlayIcon aria-hidden className="size-3.5" />
                  {execTerminal.isPending ? 'Running…' : 'Run'}
                </Button>
              </form>
            </div>
          )
        ) : processDetail.isError ? (
          <div className="p-4">
            <ErrorAlert error={processDetail.error} />
          </div>
        ) : (
          <div className="flex min-h-[540px] flex-1 flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
              <div className="min-w-0">
                <h3 className="truncate text-sm font-semibold">
                  {processDetail.data?.name ?? 'Loading process…'}
                </h3>
                <p className="truncate font-mono text-xs text-muted-foreground tabular-nums">
                  {processDetail.data
                    ? `${processDetail.data.status} · ${processDetail.data.pid ? `PID ${processDetail.data.pid} · ` : ''}${processDetail.data.cwd} · started ${formatRelative(processDetail.data.startedAt)}`
                    : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {processDetail.data?.status === 'running' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={stopProcess.isPending}
                    onClick={() => void stopProcess.mutateAsync(activeSelection.id)}
                  >
                    <SquareIcon aria-hidden className="size-3.5" />
                    Stop
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={restartProcess.isPending}
                  onClick={() => void restartProcess.mutateAsync(activeSelection.id)}
                >
                  <RotateCwIcon aria-hidden className="size-3.5" />
                  Restart
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={removeProcess.isPending}
                  onClick={() => void onRemoveProcess(activeSelection.id)}
                >
                  <Trash2Icon aria-hidden className="size-3.5" />
                  Remove
                </Button>
              </div>
            </div>
            <div className="border-b bg-muted/20 px-4 py-2 font-mono text-xs text-muted-foreground">
              {processDetail.data?.command}
            </div>
            <div
              ref={outputRef}
              className="flex-1 overflow-auto bg-zinc-950 p-4 font-mono text-xs leading-relaxed text-zinc-100"
            >
              {!processDetail.data || processDetail.data.logs.length === 0 ? (
                <p className="text-zinc-400">Waiting for process output…</p>
              ) : (
                <div className="flex flex-col gap-0.5">
                  {processDetail.data.logs.map((line) => (
                    <div key={line.id} className="flex gap-3">
                      <span className="shrink-0 text-zinc-500 tabular-nums">
                        {line.timestamp.slice(11, 19)}
                      </span>
                      <span
                        className={cn(
                          'min-w-0 whitespace-pre-wrap break-words',
                          line.stream === 'stderr' ? 'text-red-400' : 'text-zinc-200',
                        )}
                      >
                        {line.text}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* New Shell Dialog */}
      <Dialog open={newShellOpen} onOpenChange={setNewShellOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New shell session</DialogTitle>
            <DialogDescription>
              Create a persistent local shell that keeps its working directory across commands.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void onCreateShell(e)} className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="shell-name">Name (optional)</Label>
              <Input
                id="shell-name"
                value={shellName}
                onChange={(e) => setShellName(e.target.value)}
                placeholder="e.g. Build & Test"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="shell-cwd">Workspace directory</Label>
              <Input
                id="shell-cwd"
                value={shellCwd}
                onChange={(e) => setShellCwd(e.target.value)}
                placeholder="."
                className="font-mono text-xs"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="shell-profile">Agent profile (optional)</Label>
              <Select
                items={profileOptions}
                value={shellProfile}
                onValueChange={(v) => {
                  if (typeof v !== 'string') return;
                  setShellProfile(v);
                  const found = profiles.find((p) => p.slug === v);
                  if (found) setShellCwd(found.workspacePath);
                }}
              >
                <SelectTrigger id="shell-profile">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {profileOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setNewShellOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={createTerminal.isPending}>
                {createTerminal.isPending ? 'Creating…' : 'Create shell'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Start Background Process Dialog */}
      <Dialog open={newProcOpen} onOpenChange={setNewProcOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Start background process</DialogTitle>
            <DialogDescription>
              Run a long-lived dev server, watcher, or worker with live log streaming.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void onStartProcess(e)} className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="proc-name">Name</Label>
              <Input
                id="proc-name"
                required
                value={procName}
                onChange={(e) => setProcName(e.target.value)}
                placeholder="e.g. Web Dev Server"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="proc-command">Command</Label>
              <Input
                id="proc-command"
                required
                value={procCommand}
                onChange={(e) => setProcCommand(e.target.value)}
                placeholder="e.g. npm run dev:web"
                className="font-mono text-xs"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="proc-cwd">Workspace directory</Label>
              <Input
                id="proc-cwd"
                value={procCwd}
                onChange={(e) => setProcCwd(e.target.value)}
                placeholder="."
                className="font-mono text-xs"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="proc-profile">Agent profile (optional)</Label>
              <Select
                items={profileOptions}
                value={procProfile}
                onValueChange={(v) => {
                  if (typeof v !== 'string') return;
                  setProcProfile(v);
                  const found = profiles.find((p) => p.slug === v);
                  if (found) setProcCwd(found.workspacePath);
                }}
              >
                <SelectTrigger id="proc-profile">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {profileOptions.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setNewProcOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={startProcess.isPending || !procName.trim() || !procCommand.trim()}
              >
                {startProcess.isPending ? 'Starting…' : 'Start process'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
