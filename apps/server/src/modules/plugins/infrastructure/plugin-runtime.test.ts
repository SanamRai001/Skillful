import { describe, expect, it } from 'vite-plus/test';
import { createPluginRecord } from '../domain/plugin.ts';
import { InMemoryPluginEventBus } from './event-bus.ts';
import { LocalPluginRuntime } from './plugin-runtime.ts';

const NOW = '2026-12-14T00:00:00.000Z';

describe('LocalPluginRuntime', () => {
  it('executes custom CLI tools inside the workspace and redacts secrets from output', async () => {
    const events = new InMemoryPluginEventBus();
    const runtime = new LocalPluginRuntime({ workspaceRoot: process.cwd(), events });

    const plugin = createPluginRecord(
      {
        slug: 'echo-test',
        name: 'Echo Test',
        kind: 'custom-tools',
        env: [{ key: 'SECRET_KEY', value: 'my-secret-value-999', isSecret: true }],
        customTools: [
          {
            name: 'echo_msg',
            description: 'Echo message and secret',
            runner: 'cli',
            params: [
              {
                name: 'msg',
                type: 'string',
                description: 'Message',
                required: true,
              },
            ],
            command: 'node',
            args: [
              '-e',
              'console.log(process.env.PLUGIN_ARG_MSG + " " + process.env.SECRET_KEY)',
            ],
            cwd: '.',
            headers: {},
            timeoutSec: 10,
          },
        ],
      },
      NOW,
    );
    expect(plugin.ok).toBe(true);
    if (!plugin.ok) return;

    const res = await runtime.invoke(plugin.value, 'echo_msg', { msg: 'hello' });
    expect(res.ok).toBe(true);
    expect(res.outputText).toBe('hello [REDACTED:SECRET_KEY]');
    expect(res.outputText).not.toContain('my-secret-value-999');

    await runtime.close();
  });

  it('renders bundle slash commands with argument substitution', async () => {
    const events = new InMemoryPluginEventBus();
    const runtime = new LocalPluginRuntime({ workspaceRoot: process.cwd(), events });

    const bundle = createPluginRecord(
      {
        slug: 'qa-bundle',
        name: 'QA Bundle',
        kind: 'bundle',
        bundle: {
          commands: [
            {
              name: 'audit-pr',
              description: 'Audit PR',
              prompt: 'Audit changes focusing on: {{arguments}}',
            },
          ],
          hooks: [],
          skillSlugs: [],
          subagentSlugs: [],
          mcpServers: {},
        },
      },
      NOW,
    );
    expect(bundle.ok).toBe(true);
    if (!bundle.ok) return;

    const res = await runtime.invoke(bundle.value, 'command_audit_pr', {
      arguments: 'security boundaries',
    });
    expect(res.ok).toBe(true);
    expect(res.outputText).toBe('Audit changes focusing on: security boundaries');

    await runtime.close();
  });
});
