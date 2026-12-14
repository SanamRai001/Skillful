import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vite-plus/test';
import { routes } from '@/app/routes.tsx';
import { server } from '../../test/msw/handlers.ts';
import { renderWithApp } from '../../test/setup.ts';

const MOCK_HUB = {
  workspaceRoot: '/workspace',
  gatewayUrl: 'http://localhost:3000/mcp',
  plugins: [
    {
      slug: 'workspace-git',
      name: 'Workspace Git Tools',
      description: 'Inspect local git status and commits.',
      version: '1.0.0',
      kind: 'custom-tools',
      enabled: true,
      source: 'template',
      sourceRef: 'workspace-git',
      tags: ['git', 'cli'],
      env: [
        {
          key: 'API_TOKEN',
          description: 'Token',
          isSecret: true,
          hasValue: true,
          maskedPreview: '••••••9999',
        },
      ],
      mcpConfig: null,
      customTools: [
        {
          name: 'git_status',
          description: 'Show git status',
          runner: 'cli',
          params: [],
          command: 'git',
          args: ['status', '--short'],
          cwd: '.',
          headers: {},
          timeoutSec: 15,
        },
      ],
      bundle: null,
      discoveredTools: [
        {
          name: 'git_status',
          gatewayName: 'plugin_workspace_git__git_status',
          description: 'Show git status',
          inputSchema: { type: 'object', properties: {} },
          source: 'custom',
        },
      ],
      runtime: {
        status: 'connected',
        lastSyncedAt: '2026-12-14T00:00:00.000Z',
        lastError: null,
        toolCount: 1,
        logs: [],
      },
      createdAt: '2026-12-14T00:00:00.000Z',
      updatedAt: '2026-12-14T00:00:00.000Z',
    },
  ],
  templates: [
    {
      id: 'mcp-github',
      slug: 'mcp-github',
      name: 'GitHub MCP Server',
      description: 'Connect agents to GitHub.',
      kind: 'mcp-server',
      category: 'MCP Servers',
      tags: ['mcp', 'github'],
      requiresConfig: true,
      envHints: [
        {
          key: 'GITHUB_PERSONAL_ACCESS_TOKEN',
          description: 'GitHub PAT',
          isSecret: true,
        },
      ],
      mcpConfig: {
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-github'],
        cwd: '.',
        headers: {},
      },
      customTools: [],
      bundle: null,
    },
  ],
};

describe('PluginsPage', () => {
  it('renders installed plugins, executes a tool live, and switches to templates tab', async () => {
    server.use(
      http.get('/api/auth/config', () => HttpResponse.json({ method: 'none' })),
      http.get('/api/plugins/hub', () => HttpResponse.json(MOCK_HUB)),
      http.post('/api/plugins/workspace-git/invoke', () =>
        HttpResponse.json({
          pluginSlug: 'workspace-git',
          toolName: 'git_status',
          ok: true,
          durationMs: 18,
          outputText: '## main',
          error: null,
        }),
      ),
    );

    const user = userEvent.setup();
    renderWithApp(routes, {
      route: '/plugins',
      me: { login: 'local', role: 'admin' },
    });

    expect(await screen.findByRole('heading', { name: 'Plugins' })).toBeTruthy();
    expect(await screen.findByText('plugin_workspace_git__git_status', { exact: false })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /Run Tool/i }));
    expect(await screen.findByText('## main')).toBeTruthy();

    await user.click(screen.getByRole('tab', { name: /Templates/i }));
    expect(await screen.findByText('GitHub MCP Server')).toBeTruthy();
  });
});
