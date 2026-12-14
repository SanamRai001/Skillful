import {
  DeleteFolderResponse,
  LibraryBackupBundle,
  LibraryImportResponse,
  SkillSummary,
} from '@skills/contracts';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { z } from 'zod';
import { loadConfig } from '../../src/platform/config.ts';
import { buildInMemoryContainer } from '../../src/platform/container.ts';
import { createHttpApp } from '../../src/platform/http/app.ts';
import { seedLocalWorkspace } from '../../src/platform/seed-demo.ts';

const LOCAL_USER = {
  id: '00000000-0000-0000-0000-000000000001',
  login: 'local',
  role: 'admin' as const,
};

const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

async function makeLocalApp() {
  const config = loadConfig({
    DATABASE_URL: 'file://local',
    PUBLIC_URL: 'http://localhost:3000',
    COOKIE_SECURE: 'false',
    LOG_LEVEL: 'silent',
  });
  const container = buildInMemoryContainer(config, { localUser: LOCAL_USER });
  await seedLocalWorkspace(container, LOCAL_USER.id);
  const http = createHttpApp(container, {
    allowDynamicOrigin: true,
    localPrincipal: {
      userId: LOCAL_USER.id,
      login: LOCAL_USER.login,
      role: LOCAL_USER.role,
      via: 'session',
    },
  });
  closers.push(http.close);
  return http.app;
}

async function mcpCall(
  app: Awaited<ReturnType<typeof makeLocalApp>>,
  method: string,
  params: Record<string, unknown>,
) {
  const res = await app.request('http://localhost:3000/mcp', {
    method: 'POST',
    headers: {
      host: 'localhost:3000',
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const raw = await res.text();
  const ct = res.headers.get('content-type') ?? '';
  if (ct.includes('text/event-stream')) {
    const line = raw
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trim())
      .at(-1);
    return { status: res.status, body: line ? JSON.parse(line) : raw };
  }
  return { status: res.status, body: JSON.parse(raw) };
}

describe('auth-free local mode', () => {
  it('reports method none and serves /api without cookies or tokens', async () => {
    const app = await makeLocalApp();

    const cfgRes = await app.request('http://localhost:3000/api/auth/config');
    expect(cfgRes.status).toBe(200);
    expect(await cfgRes.json()).toEqual({ method: 'none' });

    const meRes = await app.request('http://localhost:3000/api/auth/me');
    expect(meRes.status).toBe(200);
    expect(await meRes.json()).toEqual({ login: 'local', role: 'admin' });

    const skillsRes = await app.request('http://localhost:3000/api/skills');
    expect(skillsRes.status).toBe(200);
    const skills = SkillSummary.array().parse(await skillsRes.json());
    expect(skills.map((s) => s.slug)).toContain('code-review');

    const createFolderRes = await app.request('http://localhost:3000/api/folders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        slug: 'ops',
        name: 'Operations',
        description: 'Runbooks and incident playbooks',
      }),
    });
    expect(createFolderRes.status).toBe(201);
  });

  it('still rejects cross-origin mutating requests in local mode', async () => {
    const app = await makeLocalApp();

    const csrfRes = await app.request('http://localhost:3000/api/folders', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://evil.example',
      },
      body: JSON.stringify({
        slug: 'evil',
        name: 'Evil',
        description: 'Should be blocked',
      }),
    });
    expect(csrfRes.status).toBe(403);
  });

  it('exposes read & write MCP tools on localhost and supports full create/update/search flows', async () => {
    const app = await makeLocalApp();

    const listed = await mcpCall(app, 'tools/list', {});
    expect(listed.status).toBe(200);
    const listedTools = z
      .object({ result: z.object({ tools: z.array(z.object({ name: z.string() })) }) })
      .parse(listed.body);
    const toolNames = listedTools.result.tools.map((t) => t.name).toSorted();
    expect(toolNames).toEqual([
      'browser_action',
      'browser_close',
      'browser_list',
      'browser_navigate',
      'browser_open',
      'browser_read',
      'browser_screenshot',
      'call_plugin_tool',
      'create_folder',
      'create_skill',
      'create_subagent',
      'get_plugin',
      'get_skill',
      'get_subagent',
      'install_plugin',
      'list_agents',
      'list_folders',
      'list_plugins',
      'plugin_fullstack_qa_bundle__command_audit_pr',
      'plugin_fullstack_qa_bundle__command_verify_release',
      'plugin_local_http_probe__health_check',
      'plugin_local_http_probe__http_get',
      'plugin_workspace_git__git_diff_stat',
      'plugin_workspace_git__git_log',
      'plugin_workspace_git__git_status',
      'process_list',
      'process_read',
      'process_start',
      'process_stop',
      'search_skills',
      'search_subagents',
      'sync_plugin',
      'terminal_close',
      'terminal_create',
      'terminal_exec',
      'terminal_list',
      'terminal_read',
      'toggle_plugin',
      'update_skill',
      'update_subagent',
    ]);

    const mkFolder = await mcpCall(app, 'tools/call', {
      name: 'create_folder',
      arguments: { slug: 'agents-lab', name: 'Agents Lab', description: 'MCP created folder' },
    });
    expect(mkFolder.body.result.isError).toBeFalsy();

    const mkSkill = await mcpCall(app, 'tools/call', {
      name: 'create_skill',
      arguments: {
        slug: 'mcp-skill',
        folder: 'agents-lab',
        skillMd: '---\nname: mcp-skill\ndescription: Automates deployment rollbacks safely.\n---\n# MCP Skill\n',
        files: [{ path: 'references/checklist.md', content: '# Checklist\n' }],
      },
    });
    expect(mkSkill.body.result.isError).toBeFalsy();
    expect(mkSkill.body.result.structuredContent).toEqual({ slug: 'mcp-skill', version: 1 });

    // Natural stemmed search finds the newly created skill right away
    const foundSkill = await mcpCall(app, 'tools/call', {
      name: 'search_skills',
      arguments: { query: 'automating rollback safely', folders: ['agents-lab'] },
    });
    expect(foundSkill.body.result.structuredContent.results[0]?.slug).toBe('mcp-skill');

    // Update skill preserves existing supporting files by default
    const updSkill = await mcpCall(app, 'tools/call', {
      name: 'update_skill',
      arguments: {
        slug: 'mcp-skill',
        baseVersion: 1,
        skillMd: '---\nname: mcp-skill\ndescription: Automates deployment rollbacks safely v2.\n---\n# v2\n',
      },
    });
    expect(updSkill.body.result.structuredContent).toEqual({ slug: 'mcp-skill', version: 2 });

    const fetched = await mcpCall(app, 'tools/call', {
      name: 'get_skill',
      arguments: { slug: 'mcp-skill' },
    });
    expect(fetched.body.result.structuredContent.files.map((f: { path: string }) => f.path)).toEqual([
      'references/checklist.md',
    ]);

    // Subagent MCP create, update, search, get
    const mkSubagent = await mcpCall(app, 'tools/call', {
      name: 'create_subagent',
      arguments: {
        slug: 'release-guard',
        folder: 'agents-lab',
        content: '---\nname: release-guard\ndescription: Audits release readiness checklists.\n---\nInspect release notes.\n',
      },
    });
    expect(mkSubagent.body.result.structuredContent).toEqual({ slug: 'release-guard', version: 1 });

    const foundSub = await mcpCall(app, 'tools/call', {
      name: 'search_subagents',
      arguments: { query: 'auditing release checklists' },
    });
    expect(foundSub.body.result.structuredContent.results[0]?.slug).toBe('release-guard');

    const gotSub = await mcpCall(app, 'tools/call', {
      name: 'get_subagent',
      arguments: { slug: 'release-guard' },
    });
    expect(gotSub.body.result.structuredContent.slug).toBe('release-guard');
    expect(gotSub.body.result.structuredContent.content).toContain('Inspect release notes.');

    // Disallowed origin is still rejected
    const badOrigin = await app.request('http://localhost:3000/mcp', {
      method: 'POST',
      headers: {
        host: 'localhost:3000',
        origin: 'https://evil.example',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    });
    expect(badOrigin.status).toBe(403);
  });

  it('enforces archive-first permanent deletion for skills, subagents, and folders', async () => {
    const app = await makeLocalApp();

    // Active skill cannot be permanently deleted
    const activeDel = await app.request('http://localhost:3000/api/skills/code-review', {
      method: 'DELETE',
    });
    expect(activeDel.status).toBe(409);

    // Archive, then permanently delete
    const archSkill = await app.request('http://localhost:3000/api/skills/code-review/archive', {
      method: 'POST',
    });
    expect(archSkill.status).toBe(204);
    const delSkill = await app.request('http://localhost:3000/api/skills/code-review', {
      method: 'DELETE',
    });
    expect(delSkill.status).toBe(204);
    const afterSkill = await app.request('http://localhost:3000/api/skills/code-review');
    expect(afterSkill.status).toBe(404);

    // Folder archive + permanent delete cascades archived children
    const mkFolder = await app.request('http://localhost:3000/api/folders', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slug: 'temp-box', name: 'Temp Box', description: 'Disposable' }),
    });
    expect(mkFolder.status).toBe(201);

    const mkSub = await app.request('http://localhost:3000/api/subagents', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        slug: 'temp-agent',
        folder: 'temp-box',
        content: '---\nname: temp-agent\ndescription: Temporary agent.\n---\nHello.\n',
      }),
    });
    expect(mkSub.status).toBe(201);

    expect(
      (await app.request('http://localhost:3000/api/folders/temp-box', { method: 'DELETE' }))
        .status,
    ).toBe(409);

    expect(
      (
        await app.request('http://localhost:3000/api/folders/temp-box/archive', {
          method: 'POST',
        })
      ).status,
    ).toBe(200);

    const delFolderRes = await app.request('http://localhost:3000/api/folders/temp-box', {
      method: 'DELETE',
    });
    expect(delFolderRes.status).toBe(200);
    expect(DeleteFolderResponse.parse(await delFolderRes.json())).toEqual({
      deletedSkills: 0,
      deletedSubagents: 1,
    });
    expect((await app.request('http://localhost:3000/api/subagents/temp-agent')).status).toBe(404);
  });

  it('exports and restores a full local library backup bundle', async () => {
    const app1 = await makeLocalApp();

    const exportRes = await app1.request('http://localhost:3000/api/library/export');
    expect(exportRes.status).toBe(200);
    const bundle = LibraryBackupBundle.parse(await exportRes.json());
    expect(bundle.folders.length).toBeGreaterThan(0);
    expect(bundle.skills.map((s) => s.slug)).toContain('code-review');

    // Import into a brand-new empty local app
    const config = loadConfig({
      DATABASE_URL: 'file://local',
      PUBLIC_URL: 'http://localhost:3000',
      COOKIE_SECURE: 'false',
      LOG_LEVEL: 'silent',
    });
    const freshContainer = buildInMemoryContainer(config, { localUser: LOCAL_USER });
    const http2 = createHttpApp(freshContainer, {
      allowDynamicOrigin: true,
      localPrincipal: {
        userId: LOCAL_USER.id,
        login: LOCAL_USER.login,
        role: LOCAL_USER.role,
        via: 'session',
      },
    });
    closers.push(http2.close);

    const importRes = await http2.app.request('http://localhost:3000/api/library/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ conflictPolicy: 'skip', bundle }),
    });
    expect(importRes.status).toBe(200);
    const stats = LibraryImportResponse.parse(await importRes.json());
    expect(stats.errors).toEqual([]);
    expect(stats.skills.created).toBe(bundle.skills.length);

    // Second import with skip leaves everything untouched
    const skipRes = await http2.app.request('http://localhost:3000/api/library/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ conflictPolicy: 'skip', bundle }),
    });
    const skipStats = LibraryImportResponse.parse(await skipRes.json());
    expect(skipStats.skills.skipped).toBe(bundle.skills.length);
  });

  it('serves agent workspace profiles and lets coding agents drive persistent terminals via MCP', async () => {
    const app = await makeLocalApp();

    const wsRes = await app.request('http://localhost:3000/api/agents/workspace');
    expect(wsRes.status).toBe(200);
    const ws = z
      .object({
        profiles: z.array(z.object({ slug: z.string() })),
        terminals: z.array(z.unknown()),
      })
      .parse(await wsRes.json());
    expect(ws.profiles.map((p) => p.slug)).toContain('fullstack-builder');

    const created = await mcpCall(app, 'tools/call', {
      name: 'terminal_create',
      arguments: { name: 'MCP Test Shell', cwd: '.' },
    });
    expect(created.body.result.isError).toBeFalsy();
    const sessionId: string = created.body.result.structuredContent.id;

    const ran = await mcpCall(app, 'tools/call', {
      name: 'terminal_exec',
      arguments: { sessionId, command: 'echo mcp-agent-ok' },
    });
    expect(ran.body.result.isError).toBeFalsy();
    expect(ran.body.result.structuredContent.stdout.trim()).toBe('mcp-agent-ok');
    expect(ran.body.result.structuredContent.exitCode).toBe(0);

    const closed = await mcpCall(app, 'tools/call', {
      name: 'terminal_close',
      arguments: { sessionId },
    });
    expect(closed.body.result.isError).toBeFalsy();
  });

  it('serves plugins hub, masks secrets, and exposes federated plugin tools directly over MCP', async () => {
    const app = await makeLocalApp();

    const hubRes = await app.request('http://localhost:3000/api/plugins/hub');
    expect(hubRes.status).toBe(200);
    const hub = z
      .object({
        plugins: z.array(z.object({ slug: z.string(), enabled: z.boolean() })),
        templates: z.array(z.object({ id: z.string() })),
      })
      .parse(await hubRes.json());
    expect(hub.plugins.map((p) => p.slug)).toContain('workspace-git');
    expect(hub.templates.length).toBeGreaterThan(4);

    // Create a custom plugin with a secret env var and verify masking + live MCP federation
    const created = await app.request('http://localhost:3000/api/plugins', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        slug: 'secret-echo',
        name: 'Secret Echo',
        kind: 'custom-tools',
        env: [{ key: 'MY_TOKEN', value: 'super_secret_9876', isSecret: true }],
        customTools: [
          {
            name: 'ping',
            description: 'Echo greeting with redacted secret',
            runner: 'cli',
            params: [],
            command: 'node',
            args: ['-e', 'console.log("ok:" + process.env.MY_TOKEN)'],
            cwd: '.',
            timeoutSec: 10,
          },
        ],
      }),
    });
    expect(created.status).toBe(201);
    const createdBody = await created.text();
    expect(createdBody).not.toContain('super_secret_9876');
    expect(createdBody).toContain('••••••9876');

    // Federated tool appears immediately on /mcp without restart and redacts secret output
    const directCall = await mcpCall(app, 'tools/call', {
      name: 'plugin_secret_echo__ping',
      arguments: {},
    });
    expect(directCall.body.result.isError).toBeFalsy();
    expect(directCall.body.result.structuredContent.outputText).toBe('ok:[REDACTED:MY_TOKEN]');

    // Bundle slash command works via call_plugin_tool
    const bundleCall = await mcpCall(app, 'tools/call', {
      name: 'call_plugin_tool',
      arguments: {
        pluginSlug: 'fullstack-qa-bundle',
        toolName: 'command_audit_pr',
        arguments: { arguments: 'plugins gateway' },
      },
    });
    expect(bundleCall.body.result.isError).toBeFalsy();
    expect(bundleCall.body.result.structuredContent.outputText).toContain('plugins gateway');
  });
});
