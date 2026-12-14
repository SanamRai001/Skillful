import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vite-plus/test';
import { routes } from '@/app/routes.tsx';
import { authConfigHandler, server } from '../../test/msw/handlers.ts';
import { renderWithApp } from '../../test/setup.ts';

function readToolName(raw: unknown): string | undefined {
  if (typeof raw !== 'object' || raw === null || !('params' in raw)) return undefined;
  const params = raw.params;
  if (typeof params !== 'object' || params === null || !('name' in params)) return undefined;
  return typeof params.name === 'string' ? params.name : undefined;
}

describe('local no-auth mode & Connect page', () => {
  it('hides Tokens, Users, and Sign out and shows Connect, Playground, and Backup in local mode', async () => {
    server.use(
      authConfigHandler('none'),
      http.get('/api/skills', () => HttpResponse.json([])),
      http.post('/mcp', async ({ request }) => {
        const name = readToolName(await request.json());
        return HttpResponse.json({
          jsonrpc: '2.0',
          id: 1,
          result: {
            content: [{ type: 'text', text: '{"results":[]}' }],
            structuredContent: { invokedTool: name, results: [] },
          },
        });
      }),
    );
    renderWithApp(routes, {
      route: '/connect',
      me: { login: 'local', role: 'admin' },
    });

    expect(await screen.findByRole('heading', { level: 1, name: 'Connect' })).toBeTruthy();

    const nav = await screen.findByRole('navigation', { name: 'Navigation' });
    await waitFor(() => {
      expect(within(nav).getByRole('link', { name: 'Connect' })).toBeTruthy();
      expect(within(nav).queryByRole('link', { name: 'Tokens' })).toBeNull();
      expect(within(nav).queryByRole('link', { name: 'Users' })).toBeNull();
    });
    expect(screen.queryByRole('button', { name: 'local' })).toBeNull();

    const endpoint = screen.getByLabelText('MCP endpoint URL');
    expect(endpoint.getAttribute('value')).toBe(`${window.location.origin}/mcp`);
    expect(screen.getByText('list_folders')).toBeTruthy();
    expect(screen.getByText('search_subagents')).toBeTruthy();
    expect(screen.getByText('create_skill')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'MCP Playground' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Local library backup & restore' })).toBeTruthy();

    // Run a live tool call through the MCP Playground
    fireEvent.click(screen.getByRole('button', { name: 'Run tool' }));
    expect(await screen.findByText('OK')).toBeTruthy();
    expect(await screen.findByText(/"invokedTool": "search_skills"/)).toBeTruthy();
  });

  it('redirects /login straight to /skills when auth method is none', async () => {
    server.use(
      authConfigHandler('none'),
      http.get('/api/skills', () => HttpResponse.json([])),
    );
    const { router } = renderWithApp(routes, {
      route: '/login',
      me: { login: 'local', role: 'admin' },
    });
    await waitFor(() => expect(router.state.location.pathname).toBe('/skills'));
  });
});
