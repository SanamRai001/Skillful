import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { InMemoryAgentEventBus } from './event-bus.ts';
import { NodeTerminalRuntime } from './node-terminal-runtime.ts';

describe('NodeTerminalRuntime', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function createWorkspace() {
    const dir = mkdtempSync(join(tmpdir(), 'agent-term-'));
    mkdirSync(join(dir, 'sub'), { recursive: true });
    dirs.push(dir);
    return dir;
  }

  it('persists working directory across commands while staying inside the workspace root', async () => {
    const root = createWorkspace();
    const runtime = new NodeTerminalRuntime({
      workspaceRoot: root,
      events: new InMemoryAgentEventBus(),
    });

    try {
      const created = await runtime.createTerminal({ name: 'Dev Shell' });
      expect(created.ok).toBe(true);
      if (!created.ok) return;

      const r1 = await runtime.execCommand(created.value.id, {
        command: 'cd sub && echo hello-from-sub',
      });
      expect(r1.ok).toBe(true);
      if (!r1.ok) return;
      expect(r1.value.cwd).toBe('sub');
      expect(r1.value.entry.stdout.trim()).toBe('hello-from-sub');
      expect(r1.value.entry.exitCode).toBe(0);

      // Next command remembers cwd === 'sub', and attempting to cd outside root is clamped.
      const r2 = await runtime.execCommand(created.value.id, { command: 'cd / && pwd' });
      expect(r2.ok).toBe(true);
      if (!r2.ok) return;
      expect(r2.value.cwd).toBe('sub');
    } finally {
      await runtime.closeAll();
    }
  });

  it('starts, streams logs from, stops, and removes a background process', async () => {
    const root = createWorkspace();
    const runtime = new NodeTerminalRuntime({
      workspaceRoot: root,
      events: new InMemoryAgentEventBus(),
    });

    try {
      const proc = await runtime.startProcess({
        name: 'Ticker',
        command: 'node -e "console.log(\'bg-ready\'); setInterval(() => {}, 5000)"',
      });
      expect(proc.ok).toBe(true);
      if (!proc.ok) return;
      expect(proc.value.status).toBe('running');

      await new Promise((resolve) => setTimeout(resolve, 250));
      const detail = runtime.getProcess(proc.value.id);
      expect(detail?.logs.some((l) => l.text.includes('bg-ready'))).toBe(true);

      const stopped = await runtime.stopProcess(proc.value.id);
      expect(stopped.ok && stopped.value.status).toBe('stopped');

      const removed = await runtime.removeProcess(proc.value.id);
      expect(removed.ok).toBe(true);
      expect(runtime.listProcesses()).toHaveLength(0);
    } finally {
      await runtime.closeAll();
    }
  });
});
