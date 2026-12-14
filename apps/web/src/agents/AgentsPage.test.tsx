import type { AgentsWorkspaceSnapshot, TerminalSessionDetail } from '@skills/contracts';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vite-plus/test';
import { routes } from '@/app/routes.tsx';
import { authConfigHandler, server } from '../../test/msw/handlers.ts';
import { renderWithApp } from '../../test/setup.ts';

const workspaceFixture: AgentsWorkspaceSnapshot = {
  workspaceRoot: '/workspace',
  browserAvailable: true,
  profiles: [
    {
      slug: 'fullstack-builder',
      name: 'Fullstack Builder',
      description: 'Persistent terminal and browser workspace.',
      workspacePath: '.',
      capabilities: { terminal: true, processes: true, browser: true },
      defaultTimeoutSec: 30,
      skills: ['code-review'],
      subagents: [],
      createdAt: '2026-06-01T10:00:00.000Z',
      updatedAt: '2026-06-01T10:00:00.000Z',
    },
  ],
  terminals: [
    {
      id: 'term_1',
      name: 'Main Shell',
      profileSlug: 'fullstack-builder',
      cwd: '.',
      status: 'idle',
      entryCount: 1,
      lastCommand: 'echo hello',
      lastExitCode: 0,
      createdAt: '2026-06-01T10:00:00.000Z',
      lastActivityAt: '2026-06-01T10:01:00.000Z',
    },
  ],
  processes: [],
  browsers: [],
};

const terminalFixture: TerminalSessionDetail = {
  ...workspaceFixture.terminals[0]!,
  entries: [
    {
      id: 'e1',
      command: 'echo hello',
      cwd: '.',
      stdout: 'hello\n',
      stderr: '',
      exitCode: 0,
      timedOut: false,
      durationMs: 14,
      startedAt: '2026-06-01T10:01:00.000Z',
      completedAt: '2026-06-01T10:01:00.014Z',
    },
  ],
};

describe('AgentsPage', () => {
  it('renders terminals workbench, executes a command, and switches to profiles tab', async () => {
    const user = userEvent.setup();
    let executedCmd = '';

    server.use(
      authConfigHandler('none'),
      http.get('/api/agents/workspace', () => HttpResponse.json(workspaceFixture)),
      http.get('/api/agents/terminals/term_1', () => HttpResponse.json(terminalFixture)),
      http.post('/api/agents/terminals/term_1/exec', async ({ request }) => {
        const body: unknown = await request.json();
        if (typeof body === 'object' && body !== null && 'command' in body) {
          executedCmd = String(body.command);
        }
        return HttpResponse.json({
          sessionId: 'term_1',
          cwd: '.',
          entry: {
            id: 'e2',
            command: executedCmd,
            cwd: '.',
            stdout: 'ran ok\n',
            stderr: '',
            exitCode: 0,
            timedOut: false,
            durationMs: 9,
            startedAt: '2026-06-01T10:02:00.000Z',
            completedAt: '2026-06-01T10:02:00.009Z',
          },
        });
      }),
      http.get('/api/skills', () => HttpResponse.json([])),
      http.get('/api/subagents', () => HttpResponse.json([])),
    );

    renderWithApp(routes, {
      route: '/agents',
      me: { login: 'local', role: 'admin' },
    });

    expect(await screen.findByRole('heading', { name: 'Agents' })).toBeTruthy();
    expect(await screen.findByText('echo hello')).toBeTruthy();

    const input = screen.getByLabelText('Terminal command');
    await user.type(input, 'git status{Enter}');
    expect(executedCmd).toBe('git status');

    await user.click(screen.getByRole('tab', { name: /Profiles/i }));
    expect(await screen.findByText('Fullstack Builder')).toBeTruthy();
  });
});
