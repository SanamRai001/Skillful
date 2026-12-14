import { describe, expect, it } from 'vite-plus/test';
import {
  buildGatewayToolName,
  buildPluginsExport,
  createPluginRecord,
  maskEnvVars,
  maskSecretPreview,
  mergeEnvVars,
  normalizeRelativeCwd,
  parsePluginManifest,
  redactSecrets,
  slugifyName,
  toPluginPublicView,
  updatePluginRecord,
  validateOutboundUrl,
  validatePluginSlug,
} from './plugin.ts';

const NOW = '2026-12-14T00:00:00.000Z';

describe('plugin domain', () => {
  it('validates slugs, relative working directories, and outbound URLs', () => {
    expect(validatePluginSlug('github-mcp').ok).toBe(true);
    expect(validatePluginSlug('Bad Slug!').ok).toBe(false);
    expect(slugifyName('My Cool Plugin!!')).toBe('my-cool-plugin');
    expect(slugifyName('!!!')).toBe('plugin');

    expect(normalizeRelativeCwd(undefined)).toEqual({ ok: true, value: undefined });
    expect(normalizeRelativeCwd('./apps/web')).toEqual({ ok: true, value: 'apps/web' });
    expect(normalizeRelativeCwd('../etc').ok).toBe(false);
    expect(normalizeRelativeCwd('/etc/passwd').ok).toBe(false);

    expect(validateOutboundUrl('http://localhost:3000/api/{{path}}').ok).toBe(true);
    expect(validateOutboundUrl('https://mcp.context7.com/mcp').ok).toBe(true);
    expect(validateOutboundUrl('file:///etc/passwd').ok).toBe(false);
    expect(validateOutboundUrl('http://169.254.169.254/latest/meta-data/').ok).toBe(false);
    expect(validateOutboundUrl('http://metadata.google.internal/').ok).toBe(false);
    expect(validateOutboundUrl('').ok).toBe(false);
    expect(validateOutboundUrl('not a url').ok).toBe(false);
  });

  it('creates, updates, masks, and redacts plugin env secrets', () => {
    const created = createPluginRecord(
      {
        slug: 'github-mcp',
        name: 'GitHub MCP',
        description: 'GitHub integration',
        kind: 'mcp-server',
        env: [
          { key: 'GITHUB_TOKEN', value: 'ghp_supersecret1234', description: 'PAT', isSecret: true },
          { key: 'GITHUB_ORG', value: 'acme', description: 'Org', isSecret: false },
        ],
        mcpConfig: {
          transport: 'stdio',
          command: 'npx',
          args: ['-y', '@modelcontextprotocol/server-github'],
          cwd: '.',
          headers: {},
        },
      },
      NOW,
    );
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const masked = maskEnvVars(created.value.env);
    expect(masked[0]).toEqual({
      key: 'GITHUB_TOKEN',
      description: 'PAT',
      isSecret: true,
      hasValue: true,
      maskedPreview: '••••••1234',
    });
    expect(masked[1]).toEqual({
      key: 'GITHUB_ORG',
      description: 'Org',
      isSecret: false,
      hasValue: true,
      value: 'acme',
    });
    expect(maskSecretPreview('abc')).toBe('••••');
    expect(maskSecretPreview('')).toBe('');

    expect(redactSecrets('failed using ghp_supersecret1234 now', created.value.env)).toBe(
      'failed using [REDACTED:GITHUB_TOKEN] now',
    );

    // Updating without providing a new secret value preserves the stored secret
    const kept = updatePluginRecord(
      created.value,
      {
        name: 'GitHub MCP v2',
        env: [
          { key: 'GITHUB_TOKEN', value: '', isSecret: true },
          { key: 'GITHUB_ORG', value: 'acme-2', isSecret: false },
        ],
      },
      NOW,
    );
    expect(kept.ok).toBe(true);
    if (!kept.ok) return;
    expect(kept.value.env[0]?.value).toBe('ghp_supersecret1234');
    expect(kept.value.env[1]?.value).toBe('acme-2');

    // Clearing a secret removes its value
    const cleared = mergeEnvVars(kept.value.env, [
      { key: 'GITHUB_TOKEN', isSecret: true, clear: true },
    ]);
    expect(cleared.ok).toBe(true);
    if (cleared.ok) expect(cleared.value[0]?.value).toBe('');
  });

  it('rejects invalid plugin configurations across all kinds', () => {
    expect(
      createPluginRecord({ slug: 'a', name: '', kind: 'mcp-server' }, NOW).ok,
    ).toBe(false);
    expect(
      createPluginRecord({ slug: 'a', name: 'A', kind: 'mcp-server', mcpConfig: null }, NOW).ok,
    ).toBe(false);
    expect(
      createPluginRecord(
        {
          slug: 'a',
          name: 'A',
          kind: 'mcp-server',
          mcpConfig: { transport: 'stdio', command: '', args: [], headers: {} },
        },
        NOW,
      ).ok,
    ).toBe(false);
    expect(
      createPluginRecord({ slug: 'b', name: 'B', kind: 'custom-tools', customTools: [] }, NOW).ok,
    ).toBe(false);
    expect(
      createPluginRecord(
        {
          slug: 'b',
          name: 'B',
          kind: 'custom-tools',
          customTools: [
            {
              name: 'Bad Name',
              description: 'x',
              runner: 'cli',
              params: [],
              command: 'echo',
              args: [],
              headers: {},
              timeoutSec: 10,
            },
          ],
        },
        NOW,
      ).ok,
    ).toBe(false);
    expect(
      createPluginRecord(
        {
          slug: 'b',
          name: 'B',
          kind: 'custom-tools',
          customTools: [
            {
              name: 'dup',
              description: 'x',
              runner: 'cli',
              params: [],
              command: 'echo',
              args: [],
              headers: {},
              timeoutSec: 10,
            },
            {
              name: 'dup',
              description: 'y',
              runner: 'http',
              params: [],
              args: [],
              method: 'GET',
              url: 'http://localhost:3000',
              headers: {},
              timeoutSec: 10,
            },
          ],
        },
        NOW,
      ).ok,
    ).toBe(false);
    expect(
      createPluginRecord(
        {
          slug: 'b',
          name: 'B',
          kind: 'custom-tools',
          customTools: [
            {
              name: 'check',
              description: 'x',
              runner: 'cli',
              params: [],
              command: '',
              args: [],
              headers: {},
              timeoutSec: 10,
            },
          ],
        },
        NOW,
      ).ok,
    ).toBe(false);
    expect(
      mergeEnvVars([], [{ key: '123BAD', value: 'x', isSecret: false }]).ok,
    ).toBe(false);
  });

  it('derives custom and bundle tools, parses .mcp.json / plugin.json / registry JSON, and builds safe exports', () => {
    const custom = createPluginRecord(
      {
        slug: 'git-tools',
        name: 'Git Tools',
        kind: 'custom-tools',
        customTools: [
          {
            name: 'status',
            description: 'Git status',
            runner: 'cli',
            params: [
              {
                name: 'short',
                type: 'boolean',
                description: 'Short output',
                required: true,
                defaultValue: true,
              },
            ],
            command: 'git',
            args: ['status'],
            cwd: '.',
            headers: {},
            timeoutSec: 15,
          },
        ],
      },
      NOW,
    );
    expect(custom.ok).toBe(true);
    if (!custom.ok) return;

    const view = toPluginPublicView(custom.value);
    expect(view.discoveredTools[0]?.gatewayName).toBe(buildGatewayToolName('git-tools', 'status'));
    expect(view.runtime.status).toBe('connected');

    // Parse .mcp.json
    const mcpJson = parsePluginManifest(
      JSON.stringify({
        mcpServers: {
          fs: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '.'] },
          remote: { url: 'https://mcp.context7.com/mcp', headers: { Authorization: 'Bearer x' } },
        },
      }),
    );
    expect(mcpJson.ok).toBe(true);
    if (mcpJson.ok) {
      expect(mcpJson.value.format).toBe('mcp-json');
      expect(mcpJson.value.plugins).toHaveLength(2);
    }

    // Parse Claude Code plugin.json
    const claudePlugin = parsePluginManifest(
      JSON.stringify({
        name: 'Team QA',
        description: 'QA helpers',
        skills: ['code-review'],
        agents: ['pr-reviewer'],
        commands: [{ name: 'audit', description: 'Audit code', prompt: 'Audit {{arguments}}' }],
        hooks: [{ event: 'pre-commit', matcher: '*.ts', command: 'npm run lint' }],
        mcpServers: { docs: { url: 'https://mcp.context7.com/mcp' } },
      }),
    );
    expect(claudePlugin.ok).toBe(true);
    if (claudePlugin.ok) {
      expect(claudePlugin.value.format).toBe('claude-plugin');
      expect(claudePlugin.value.plugins[0]?.bundle?.commands).toHaveLength(1);
    }

    // Parse native registry plugin JSON
    const native = parsePluginManifest(
      JSON.stringify({
        slug: 'my-http',
        name: 'My HTTP',
        kind: 'custom-tools',
        env: [{ key: 'API_KEY', value: 'secret123', isSecret: true }],
        customTools: [
          {
            name: 'ping',
            description: 'Ping',
            runner: 'http',
            params: [],
            args: [],
            method: 'GET',
            url: 'http://localhost:3000/healthz',
            headers: {},
            timeoutSec: 10,
          },
        ],
      }),
    );
    expect(native.ok).toBe(true);
    if (native.ok) expect(native.value.format).toBe('registry-plugin');

    expect(parsePluginManifest('{bad json').ok).toBe(false);
    expect(parsePluginManifest('[]').ok).toBe(false);
    expect(parsePluginManifest('{}').ok).toBe(false);

    // Export replaces secrets with ${VAR} placeholders
    const mcpCreated = createPluginRecord(
      {
        slug: 'gh',
        name: 'GH',
        kind: 'mcp-server',
        env: [{ key: 'GH_TOKEN', value: 'topsecret', isSecret: true }],
        mcpConfig: { transport: 'stdio', command: 'npx', args: ['gh'], cwd: '.', headers: {} },
      },
      NOW,
    );
    const bundleCreated = createPluginRecord(
      {
        slug: 'qa',
        name: 'QA',
        kind: 'bundle',
        bundle: {
          commands: [{ name: 'check', description: 'Check', prompt: 'Run checks' }],
          hooks: [{ event: 'on-test', matcher: '*', command: 'npm test', description: 'Test' }],
          skillSlugs: ['code-review'],
          subagentSlugs: ['pr-reviewer'],
          mcpServers: { docs: { transport: 'http', url: 'https://mcp.context7.com/mcp', args: [], headers: {} } },
        },
      },
      NOW,
    );
    expect(mcpCreated.ok && bundleCreated.ok).toBe(true);
    if (!mcpCreated.ok || !bundleCreated.ok) return;

    const exported = buildPluginsExport(
      [view, toPluginPublicView(mcpCreated.value), toPluginPublicView(bundleCreated.value)],
      'http://localhost:3000/mcp',
    );
    expect(exported.enabledCount).toBe(3);
    expect(JSON.stringify(exported.standaloneMcpJson)).not.toContain('topsecret');
    expect(JSON.stringify(exported.standaloneMcpJson)).toContain('${GH_TOKEN}');
  });

  it('covers edge branches in validation, updates, views, manifest parsing, and export', () => {
    // Working dir & URL edge cases
    expect(normalizeRelativeCwd('.')).toEqual({ ok: true, value: '.' });
    expect(normalizeRelativeCwd('./')).toEqual({ ok: true, value: '.' });
    expect(normalizeRelativeCwd('C:\\Windows')).toMatchObject({ ok: false });
    expect(validateOutboundUrl('{{env.BASE_URL}}/healthz')).toMatchObject({ ok: true });
    expect(validateOutboundUrl('http://169.254.0.1/meta')).toMatchObject({ ok: false });

    // Custom tools error branches & schema features
    expect(
      createPluginRecord(
        {
          slug: 'ct-err',
          name: 'CT',
          kind: 'custom-tools',
          customTools: [
            {
              name: 'ok_tool',
              description: '   ',
              runner: 'cli',
              params: [],
              command: 'echo',
              args: [],
              headers: {},
              timeoutSec: 10,
            },
          ],
        },
        NOW,
      ).ok,
    ).toBe(false);

    expect(
      createPluginRecord(
        {
          slug: 'ct-cwd',
          name: 'CT',
          kind: 'custom-tools',
          customTools: [
            {
              name: 'ok_tool',
              description: 'desc',
              runner: 'cli',
              params: [],
              command: 'echo',
              args: [],
              cwd: '../outside',
              headers: {},
              timeoutSec: 10,
            },
          ],
        },
        NOW,
      ).ok,
    ).toBe(false);

    expect(
      createPluginRecord(
        {
          slug: 'ct-url',
          name: 'CT',
          kind: 'custom-tools',
          customTools: [
            {
              name: 'ok_tool',
              description: 'desc',
              runner: 'http',
              params: [],
              args: [],
              url: 'ftp://bad',
              headers: {},
              timeoutSec: 10,
            },
          ],
        },
        NOW,
      ).ok,
    ).toBe(false);

    // MCP server config validation errors
    expect(
      createPluginRecord(
        {
          slug: 'mcp-bad-cwd',
          name: 'MCP',
          kind: 'mcp-server',
          mcpConfig: { transport: 'stdio', command: 'npx', args: [], cwd: '/abs', headers: {} },
        },
        NOW,
      ).ok,
    ).toBe(false);

    expect(
      createPluginRecord(
        {
          slug: 'mcp-bad-url',
          name: 'MCP',
          kind: 'mcp-server',
          mcpConfig: { transport: 'http', url: 'http://169.254.169.254/x', args: [], headers: {} },
        },
        NOW,
      ).ok,
    ).toBe(false);

    // Bundle validation error on nested MCP server
    expect(
      createPluginRecord(
        {
          slug: 'bad-bundle',
          name: 'Bad Bundle',
          kind: 'bundle',
          bundle: {
            commands: [],
            hooks: [],
            skillSlugs: [],
            subagentSlugs: [],
            mcpServers: {
              broken: { transport: 'stdio', command: '', args: [], headers: {} },
            },
          },
        },
        NOW,
      ).ok,
    ).toBe(false);

    // Default empty bundle & secret merge duplicate/empty branches
    const emptyBundle = createPluginRecord(
      {
        slug: 'empty-bundle',
        name: 'Empty Bundle',
        kind: 'bundle',
        enabled: false,
        env: [
          { key: 'DUP_KEY', value: 'v1', isSecret: false },
          { key: 'DUP_KEY', value: 'v2', isSecret: false },
          { key: 'EMPTY_SECRET', isSecret: true },
        ],
      },
      NOW,
    );
    expect(emptyBundle.ok).toBe(true);
    if (!emptyBundle.ok) return;
    expect(emptyBundle.value.env).toHaveLength(2);
    expect(maskEnvVars(emptyBundle.value.env)[1]).toEqual({
      key: 'EMPTY_SECRET',
      description: '',
      isSecret: true,
      hasValue: false,
    });

    // Disabled view & dynamic tool deduplication
    const disabledView = toPluginPublicView(emptyBundle.value, {
      status: 'connected',
      lastSyncedAt: NOW,
      lastError: null,
      discoveredTools: [
        {
          name: 'dyn_tool',
          gatewayName: 'plugin_empty_bundle__dyn_tool',
          description: 'Dynamic',
          inputSchema: { type: 'object', properties: {} },
          source: 'mcp',
        },
        {
          name: 'dyn_tool',
          gatewayName: 'plugin_empty_bundle__dyn_tool',
          description: 'Duplicate',
          inputSchema: { type: 'object', properties: {} },
          source: 'mcp',
        },
      ],
      logs: [],
    });
    expect(disabledView.runtime.status).toBe('idle');
    expect(disabledView.discoveredTools).toHaveLength(1);

    // Update branches across all plugin kinds
    expect(updatePluginRecord(emptyBundle.value, { name: '' }, NOW).ok).toBe(false);
    expect(
      updatePluginRecord(emptyBundle.value, { env: [{ key: '9BAD', isSecret: false }] }, NOW).ok,
    ).toBe(false);
    expect(
      updatePluginRecord(
        emptyBundle.value,
        {
          bundle: {
            commands: [{ name: 'run', description: '', prompt: 'Hi', argumentHint: 'arg' }],
            hooks: [{ event: 'pre-tool', matcher: '', command: 'echo ok', description: '' }],
            skillSlugs: ['s1'],
            subagentSlugs: ['a1'],
            mcpServers: {
              local: { transport: 'stdio', command: 'npx', args: ['srv'], cwd: '.', headers: {} },
              remote: {
                transport: 'http',
                url: 'https://mcp.example.com/mcp',
                args: [],
                headers: { 'X-Key': '1' },
              },
            },
          },
          version: '2.0.0',
          description: 'Updated',
          tags: ['One', 'one'],
          enabled: true,
        },
        NOW,
      ).ok,
    ).toBe(true);
    expect(updatePluginRecord(emptyBundle.value, { bundle: null }, NOW).ok).toBe(true);
    expect(
      updatePluginRecord(
        emptyBundle.value,
        {
          bundle: {
            commands: [],
            hooks: [],
            skillSlugs: [],
            subagentSlugs: [],
            mcpServers: { bad: { transport: 'http', url: 'bad', args: [], headers: {} } },
          },
        },
        NOW,
      ).ok,
    ).toBe(false);

    const httpMcp = createPluginRecord(
      {
        slug: 'http-mcp',
        name: 'HTTP MCP',
        kind: 'mcp-server',
        mcpConfig: {
          transport: 'http',
          url: 'https://mcp.example.com/mcp',
          args: [],
          headers: { Authorization: 'Bearer tok' },
        },
      },
      NOW,
    );
    expect(httpMcp.ok).toBe(true);
    if (httpMcp.ok) {
      expect(updatePluginRecord(httpMcp.value, { mcpConfig: null }, NOW).ok).toBe(false);
      expect(
        updatePluginRecord(
          httpMcp.value,
          { mcpConfig: { transport: 'http', url: 'not-a-url', args: [], headers: {} } },
          NOW,
        ).ok,
      ).toBe(false);
      expect(
        updatePluginRecord(
          httpMcp.value,
          { mcpConfig: { transport: 'stdio', command: 'node', args: ['a.js'], headers: {} } },
          NOW,
        ).ok,
      ).toBe(true);
    }

    const customPlugin = createPluginRecord(
      {
        slug: 'custom-upd',
        name: 'Custom',
        kind: 'custom-tools',
        customTools: [
          {
            name: 'api_call',
            description: 'Call API',
            runner: 'http',
            params: [
              {
                name: 'mode',
                type: 'string',
                description: 'Mode',
                required: false,
                enumValues: ['fast', 'full'],
              },
            ],
            args: [],
            method: 'POST',
            url: 'http://localhost:3000/api',
            headers: { 'Content-Type': 'application/json' },
            bodyTemplate: '{"mode":"{{arg.mode}}"}',
            timeoutSec: 200,
          },
        ],
      },
      NOW,
    );
    expect(customPlugin.ok).toBe(true);
    if (customPlugin.ok) {
      expect(updatePluginRecord(customPlugin.value, { customTools: [] }, NOW).ok).toBe(false);
      expect(
        updatePluginRecord(
          customPlugin.value,
          {
            customTools: [
              {
                name: 'BAD NAME!',
                description: 'x',
                runner: 'cli',
                params: [],
                command: 'echo',
                args: [],
                headers: {},
                timeoutSec: 10,
              },
            ],
          },
          NOW,
        ).ok,
      ).toBe(false);
      expect(
        updatePluginRecord(
          customPlugin.value,
          {
            customTools: [
              {
                name: 'ok_two',
                description: 'Second',
                runner: 'cli',
                params: [],
                command: 'node',
                args: ['-v'],
                headers: {},
                timeoutSec: 10,
              },
            ],
          },
          NOW,
        ).ok,
      ).toBe(true);
    }

    // Manifest parsing edge cases: registry bundle + custom-tools with all param types & HTTP methods
    const regBundle = parsePluginManifest(
      JSON.stringify({
        kind: 'bundle',
        name: 'Reg Bundle',
        env: [null, { key: 'TOKEN', value: 'abc', description: 'tok', isSecret: true }],
        bundle: {
          commands: [null, { name: 'go', description: 'Go', prompt: 'Go {{arguments}}', argumentHint: 'target' }],
          hooks: [
            null,
            { event: 'post-edit', matcher: '*.ts', command: 'echo 1', description: 'edit' },
            { event: 'unknown-event', command: 'echo 2' },
          ],
          skillSlugs: ['s1'],
          subagentSlugs: ['a1'],
          mcpServers: {
            invalid: 'skip',
            empty: {},
            srv: { command: 'npx', args: ['x'], cwd: '.', env: { API_TOKEN: '${API_TOKEN}' } },
          },
        },
      }),
    );
    expect(regBundle.ok).toBe(true);
    if (regBundle.ok) {
      expect(regBundle.value.plugins[0]?.bundle?.hooks[1]?.event).toBe('pre-tool');
      expect(regBundle.value.plugins[0]?.bundle?.mcpServers['srv']?.transport).toBe('stdio');
    }

    const regCustom = parsePluginManifest(
      JSON.stringify({
        kind: 'custom-tools',
        customTools: [
          null,
          {
            name: 'post_api',
            description: 'Post API',
            runner: 'http',
            method: 'POST',
            url: 'http://localhost:3000/test',
            headers: { Accept: 'application/json', Ignored: 123 },
            bodyTemplate: '{}',
            timeoutSec: 15,
            params: [
              null,
              { name: 'count', type: 'number', description: 'n', required: true, defaultValue: 5 },
              { name: 'flag', type: 'boolean', defaultValue: true },
              { name: 'kind', type: 'string', enumValues: ['a', 'b'] },
            ],
          },
        ],
      }),
    );
    expect(regCustom.ok).toBe(true);
    if (regCustom.ok) {
      expect(regCustom.value.plugins[0]?.slug).toBe('imported-plugin');
      expect(regCustom.value.plugins[0]?.customTools[0]?.params).toHaveLength(3);
    }

    // Empty .mcp.json returns invalid_manifest
    expect(parsePluginManifest(JSON.stringify({ mcpServers: { bad: {}, skip: 'x' } })).ok).toBe(false);

    // Claude plugin with multiple servers sharing env keys and invalid hook event
    const claudeMulti = parsePluginManifest(
      JSON.stringify({
        name: 'Multi Bundle',
        keywords: ['qa'],
        mcpServers: {
          skip: 42,
          empty: {},
          one: { command: 'npx', args: ['a'], env: { API_KEY: '${API_KEY}', MODE: 'dev' } },
          two: { url: 'https://mcp.example.com/mcp', env: { API_KEY: 'dup' } },
        },
        commands: [null, { name: 'c1', prompt: 'hi' }],
        hooks: [null, { event: 'bad-event', command: 'echo hi' }],
      }),
    );
    expect(claudeMulti.ok).toBe(true);
    if (claudeMulti.ok) {
      expect(claudeMulti.value.plugins[0]?.env).toHaveLength(2);
      expect(claudeMulti.value.plugins[0]?.bundle?.hooks[0]?.event).toBe('pre-tool');
    }

    // Export covering HTTP MCP, bundle stdio+http MCP, and disabled plugin filtering
    const updatedBundle = updatePluginRecord(
      emptyBundle.value,
      {
        enabled: true,
        env: [{ key: 'PLAIN', value: 'yes', isSecret: false }],
        bundle: {
          commands: [{ name: 'c', description: 'd', prompt: 'p' }],
          hooks: [],
          skillSlugs: [],
          subagentSlugs: [],
          mcpServers: {
            s1: { transport: 'stdio', command: 'node', args: ['s.js'], cwd: '.', headers: {} },
            h1: { transport: 'http', url: 'https://mcp.example.com', args: [], headers: { X: '1' } },
          },
        },
      },
      NOW,
    );
    if (httpMcp.ok && updatedBundle.ok) {
      const exp = buildPluginsExport(
        [
          toPluginPublicView(httpMcp.value),
          toPluginPublicView(updatedBundle.value),
          disabledView,
        ],
        'http://localhost:3000/mcp',
      );
      expect(exp.enabledCount).toBe(2);
      expect(JSON.stringify(exp.standaloneMcpJson)).toContain('empty-bundle-s1');
      expect(JSON.stringify(exp.standaloneMcpJson)).toContain('empty-bundle-h1');
    }
  });
});

