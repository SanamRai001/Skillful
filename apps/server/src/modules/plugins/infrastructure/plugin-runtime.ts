import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve, sep } from 'node:path';
import {
  Client,
  SSEClientTransport,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import type {
  PluginEventBus,
  PluginInvokeResult,
  PluginRuntime,
} from '../application/ports.ts';
import {
  buildGatewayToolName,
  type CustomToolDef,
  type DiscoveredPluginTool,
  type McpServerConfig,
  type PluginEnvVar,
  type PluginLogEntry,
  type PluginRecord,
  type PluginRuntimeState,
  redactSecrets,
  slugifyName,
  validateOutboundUrl,
} from '../domain/plugin.ts';

const MAX_LOGS_PER_PLUGIN = 120;
const MAX_OUTPUT_BYTES = 128 * 1024;
const MCP_CONNECT_TIMEOUT_MS = 20_000;

type ConnectedMcp = {
  key: string;
  client: Client;
  close: () => Promise<void>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolveWorkspaceCwd(workspaceRoot: string, relCwd: string | undefined): string {
  const root = resolve(workspaceRoot);
  if (!relCwd || relCwd === '.' || relCwd === './') return root;
  const candidate = resolve(root, relCwd);
  if (candidate !== root && !candidate.startsWith(`${root}${sep}`)) {
    throw new Error('Working directory must stay inside the workspace root.');
  }
  return candidate;
}

function buildEnvMap(pluginEnv: PluginEnvVar[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const item of pluginEnv) {
    if (item.value.length > 0) {
      map[item.key] = item.value;
    } else if (process.env[item.key]) {
      map[item.key] = process.env[item.key] ?? '';
    }
  }
  return map;
}

function interpolateEnv(template: string, envMap: Record<string, string>): string {
  return template
    .replace(/\{\{env\.([A-Za-z_][A-Za-z0-9_]*)\}\}/g, (_, key: string) => envMap[key] ?? '')
    .replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, key: string) => envMap[key] ?? '');
}

function stringifyArg(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

function interpolateTemplate(
  template: string,
  args: Record<string, unknown>,
  envMap: Record<string, string>,
  encodeArg = false,
): string {
  const withEnv = interpolateEnv(template, envMap);
  return withEnv.replace(/\{\{([a-zA-Z_][a-zA-Z0-9_-]*)\}\}/g, (_, name: string) => {
    const raw = stringifyArg(args[name]);
    return encodeArg ? encodeURIComponent(raw) : raw;
  });
}

function resolveArgsWithDefaults(
  tool: CustomToolDef,
  provided: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...provided };
  for (const param of tool.params) {
    if (merged[param.name] === undefined && param.defaultValue !== undefined) {
      merged[param.name] = param.defaultValue;
    }
    if (param.required && (merged[param.name] === undefined || merged[param.name] === '')) {
      throw new Error(`Missing required argument "${param.name}".`);
    }
  }
  return merged;
}

function truncateText(value: string, maxBytes = MAX_OUTPUT_BYTES): string {
  const buf = Buffer.from(value, 'utf8');
  if (buf.byteLength <= maxBytes) return value;
  return `${buf.subarray(0, maxBytes).toString('utf8')}\n… [truncated]`;
}

function extractMcpText(result: unknown): string {
  if (!isRecord(result)) return stringifyArg(result);
  const content = result['content'];
  if (Array.isArray(content)) {
    const lines: string[] = [];
    for (const part of content) {
      if (!isRecord(part)) continue;
      if (part['type'] === 'text' && typeof part['text'] === 'string') {
        lines.push(part['text']);
      } else if (part['type'] === 'image' && typeof part['mimeType'] === 'string') {
        lines.push(`[image: ${part['mimeType']}]`);
      } else {
        lines.push(JSON.stringify(part));
      }
    }
    if (lines.length > 0) return lines.join('\n');
  }
  return JSON.stringify(result, null, 2);
}

export class LocalPluginRuntime implements PluginRuntime {
  readonly workspaceRoot: string;
  private readonly events: PluginEventBus;
  private readonly states = new Map<string, PluginRuntimeState>();
  private readonly connections = new Map<string, Map<string, ConnectedMcp>>();

  constructor(opts: { workspaceRoot: string; events: PluginEventBus }) {
    this.workspaceRoot = resolve(opts.workspaceRoot);
    this.events = opts.events;
  }

  getState(slug: string): PluginRuntimeState | undefined {
    const state = this.states.get(slug);
    if (!state) return undefined;
    return {
      status: state.status,
      lastSyncedAt: state.lastSyncedAt,
      lastError: state.lastError,
      discoveredTools: [...state.discoveredTools],
      logs: [...state.logs],
    };
  }

  private ensureState(slug: string): PluginRuntimeState {
    let state = this.states.get(slug);
    if (!state) {
      state = {
        status: 'idle',
        lastSyncedAt: null,
        lastError: null,
        discoveredTools: [],
        logs: [],
      };
      this.states.set(slug, state);
    }
    return state;
  }

  private appendLog(
    slug: string,
    level: PluginLogEntry['level'],
    rawMessage: string,
    env: PluginEnvVar[],
  ): void {
    const state = this.ensureState(slug);
    const entry: PluginLogEntry = {
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      level,
      message: redactSecrets(rawMessage.trim(), env).slice(0, 2000),
    };
    if (!entry.message) return;
    state.logs.push(entry);
    if (state.logs.length > MAX_LOGS_PER_PLUGIN) {
      state.logs.splice(0, state.logs.length - MAX_LOGS_PER_PLUGIN);
    }
    this.events.publish({ type: 'plugin.log', slug, entry });
  }

  private async connectMcpServer(
    plugin: PluginRecord,
    serverKey: string,
    config: McpServerConfig,
  ): Promise<ConnectedMcp> {
    const envMap = buildEnvMap(plugin.env);
    const client = new Client(
      { name: 'skills-registry-gateway', version: '1.0.0' },
      { capabilities: {} },
    );

    if (config.transport === 'stdio') {
      const command = config.command?.trim();
      if (!command) throw new Error('Missing stdio command.');
      const cwd = resolveWorkspaceCwd(this.workspaceRoot, config.cwd);
      const args = config.args.map((arg) => interpolateEnv(arg, envMap));
      const childEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(process.env)) {
        if (typeof v === 'string') childEnv[k] = v;
      }
      for (const [k, v] of Object.entries(envMap)) {
        childEnv[k] = v;
      }
      const transport = new StdioClientTransport({
        command,
        args,
        cwd,
        env: childEnv,
        stderr: 'pipe',
      });
      transport.stderr?.on('data', (chunk: Buffer | string) => {
        this.appendLog(plugin.slug, 'stderr', String(chunk), plugin.env);
      });
      await this.withTimeout(client.connect(transport), MCP_CONNECT_TIMEOUT_MS, 'MCP connect');
      return {
        key: serverKey,
        client,
        close: async () => {
          try {
            await client.close();
          } catch {
            // Ignore shutdown errors.
          }
        },
      };
    }

    const expandedUrl = interpolateEnv(config.url ?? '', envMap);
    const valid = validateOutboundUrl(expandedUrl);
    if (!valid.ok) throw new Error(valid.error.message);

    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(config.headers)) {
      headers[k] = interpolateEnv(v, envMap);
    }
    const transportOpts = Object.keys(headers).length > 0 ? { requestInit: { headers } } : undefined;
    const targetUrl = new URL(valid.value);

    try {
      const transport = new StreamableHTTPClientTransport(targetUrl, transportOpts);
      await this.withTimeout(client.connect(transport), MCP_CONNECT_TIMEOUT_MS, 'MCP HTTP connect');
      return {
        key: serverKey,
        client,
        close: async () => {
          try {
            await client.close();
          } catch {
            // Ignore shutdown errors.
          }
        },
      };
    } catch {
      const sseClient = new Client(
        { name: 'skills-registry-gateway', version: '1.0.0' },
        { capabilities: {} },
      );
      const sseTransport = new SSEClientTransport(targetUrl, transportOpts);
      await this.withTimeout(
        sseClient.connect(sseTransport),
        MCP_CONNECT_TIMEOUT_MS,
        'MCP SSE connect',
      );
      return {
        key: serverKey,
        client: sseClient,
        close: async () => {
          try {
            await sseClient.close();
          } catch {
            // Ignore shutdown errors.
          }
        },
      };
    }
  }

  private async withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      });
      return await Promise.race([promise, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  private mcpConfigsFor(plugin: PluginRecord): Array<{ key: string; config: McpServerConfig }> {
    if (plugin.kind === 'mcp-server' && plugin.mcpConfig) {
      return [{ key: 'default', config: plugin.mcpConfig }];
    }
    if (plugin.kind === 'bundle' && plugin.bundle) {
      return Object.entries(plugin.bundle.mcpServers).map(([key, config]) => ({ key, config }));
    }
    return [];
  }

  async sync(plugin: PluginRecord): Promise<PluginRuntimeState> {
    const state = this.ensureState(plugin.slug);
    const configs = this.mcpConfigsFor(plugin);

    if (configs.length === 0) {
      state.status = 'connected';
      state.lastError = null;
      state.lastSyncedAt = new Date().toISOString();
      state.discoveredTools = [];
      this.appendLog(plugin.slug, 'info', 'Plugin ready (local tools verified).', plugin.env);
      return this.getState(plugin.slug) ?? state;
    }

    await this.disconnect(plugin.slug);
    state.status = 'connecting';
    state.lastError = null;
    this.events.publish({ type: 'plugin.status', slug: plugin.slug, status: 'connecting' });
    this.appendLog(
      plugin.slug,
      'info',
      `Connecting to ${configs.length} MCP server(s)...`,
      plugin.env,
    );

    const pool = new Map<string, ConnectedMcp>();
    const discovered: DiscoveredPluginTool[] = [];

    try {
      const settled = await Promise.all(
        configs.map(async ({ key, config }) => {
          const connected = await this.connectMcpServer(plugin, key, config);
          pool.set(key, connected);
          const listed = await this.withTimeout(
            connected.client.listTools(),
            MCP_CONNECT_TIMEOUT_MS,
            'MCP listTools',
          );
          return { key, tools: listed.tools };
        }),
      );
      for (const { key, tools } of settled) {
        for (const tool of tools) {
          const qualifiedName = configs.length > 1 ? `${key}_${tool.name}` : tool.name;
          discovered.push({
            name: qualifiedName,
            gatewayName: buildGatewayToolName(plugin.slug, qualifiedName),
            description: tool.description ?? `MCP tool ${tool.name} from ${plugin.name}`,
            inputSchema: isRecord(tool.inputSchema)
              ? tool.inputSchema
              : { type: 'object', properties: {} },
            source: 'mcp',
            serverKey: key,
          });
        }
      }
      this.connections.set(plugin.slug, pool);
      state.status = 'connected';
      state.lastError = null;
      state.lastSyncedAt = new Date().toISOString();
      state.discoveredTools = discovered;
      this.appendLog(
        plugin.slug,
        'info',
        `Connected and discovered ${discovered.length} MCP tool(s).`,
        plugin.env,
      );
      return this.getState(plugin.slug) ?? state;
    } catch (error) {
      await Promise.all([...pool.values()].map((conn) => conn.close()));
      const message = redactSecrets(
        error instanceof Error ? error.message : 'Failed to connect to MCP server.',
        plugin.env,
      );
      state.status = 'error';
      state.lastError = message;
      this.appendLog(plugin.slug, 'error', message, plugin.env);
      throw new Error(message, { cause: error });
    }
  }

  async disconnect(slug: string): Promise<void> {
    const pool = this.connections.get(slug);
    if (pool) {
      this.connections.delete(slug);
      await Promise.all([...pool.values()].map((conn) => conn.close()));
    }
    const state = this.states.get(slug);
    if (state) {
      state.status = 'idle';
      state.discoveredTools = [];
    }
  }

  async invoke(
    plugin: PluginRecord,
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<PluginInvokeResult> {
    const started = performance.now();

    if (plugin.kind === 'custom-tools') {
      const tool = plugin.customTools.find((t) => t.name === toolName);
      if (!tool) {
        return {
          ok: false,
          durationMs: Math.round(performance.now() - started),
          outputText: '',
          error: `Tool "${toolName}" not found in plugin "${plugin.slug}".`,
        };
      }
      return this.runCustomTool(plugin, tool, args, started);
    }

    if (plugin.kind === 'bundle' && plugin.bundle) {
      const cmd = plugin.bundle.commands.find(
        (c) =>
          `command_${slugifyName(c.name).replaceAll('-', '_')}` === toolName || c.name === toolName,
      );
      if (cmd) {
        const argText = stringifyArg(args['arguments'] ?? args['input'] ?? '');
        const rendered = cmd.prompt.replaceAll('{{arguments}}', argText).trim();
        this.appendLog(plugin.slug, 'info', `Rendered slash command /${cmd.name}`, plugin.env);
        return {
          ok: true,
          durationMs: Math.round(performance.now() - started),
          outputText: rendered,
          structuredContent: { command: cmd.name, prompt: rendered },
          error: null,
        };
      }
    }

    const configs = this.mcpConfigsFor(plugin);
    if (configs.length === 0) {
      return {
        ok: false,
        durationMs: Math.round(performance.now() - started),
        outputText: '',
        error: `Tool "${toolName}" not found in plugin "${plugin.slug}".`,
      };
    }

    try {
      if (!this.connections.has(plugin.slug)) {
        await this.sync(plugin);
      }
      const pool = this.connections.get(plugin.slug);
      if (!pool || pool.size === 0) {
        throw new Error('MCP server is not connected.');
      }

      let targetConn: ConnectedMcp | undefined;
      let rawToolName = toolName;
      if (pool.size === 1) {
        targetConn = [...pool.values()][0];
      } else {
        for (const [key, conn] of pool.entries()) {
          if (toolName.startsWith(`${key}_`)) {
            targetConn = conn;
            rawToolName = toolName.slice(key.length + 1);
            break;
          }
        }
        targetConn ??= [...pool.values()][0];
      }
      if (!targetConn) throw new Error('No MCP connection available.');

      const result = await this.withTimeout(
        targetConn.client.callTool({ name: rawToolName, arguments: args }),
        60_000,
        `MCP tool ${rawToolName}`,
      );
      const isErr = isRecord(result) && result['isError'] === true;
      const structuredContent = isRecord(result) ? result['structuredContent'] : undefined;
      const outputText = redactSecrets(truncateText(extractMcpText(result)), plugin.env);
      this.appendLog(
        plugin.slug,
        isErr ? 'warn' : 'info',
        `Invoked MCP tool ${rawToolName} (${isErr ? 'error' : 'ok'})`,
        plugin.env,
      );
      return {
        ok: !isErr,
        durationMs: Math.round(performance.now() - started),
        outputText,
        ...(structuredContent !== undefined ? { structuredContent } : {}),
        error: isErr ? outputText || 'MCP tool returned an error.' : null,
      };
    } catch (error) {
      const message = redactSecrets(
        error instanceof Error ? error.message : 'MCP tool invocation failed.',
        plugin.env,
      );
      this.appendLog(plugin.slug, 'error', `Tool ${toolName} failed: ${message}`, plugin.env);
      return {
        ok: false,
        durationMs: Math.round(performance.now() - started),
        outputText: '',
        error: message,
      };
    }
  }

  private async runCustomTool(
    plugin: PluginRecord,
    tool: CustomToolDef,
    providedArgs: Record<string, unknown>,
    started: number,
  ): Promise<PluginInvokeResult> {
    const envMap = buildEnvMap(plugin.env);
    let args: Record<string, unknown>;
    try {
      args = resolveArgsWithDefaults(tool, providedArgs);
    } catch (error) {
      return {
        ok: false,
        durationMs: Math.round(performance.now() - started),
        outputText: '',
        error: error instanceof Error ? error.message : 'Invalid arguments.',
      };
    }

    if (tool.runner === 'cli') {
      return this.runCliTool(plugin, tool, args, envMap, started);
    }
    return this.runHttpTool(plugin, tool, args, envMap, started);
  }

  private async runCliTool(
    plugin: PluginRecord,
    tool: CustomToolDef,
    args: Record<string, unknown>,
    envMap: Record<string, string>,
    started: number,
  ): Promise<PluginInvokeResult> {
    const command = tool.command?.trim();
    if (!command) {
      return {
        ok: false,
        durationMs: Math.round(performance.now() - started),
        outputText: '',
        error: 'CLI tool is missing a command.',
      };
    }

    let cwd: string;
    try {
      cwd = resolveWorkspaceCwd(this.workspaceRoot, tool.cwd);
    } catch (error) {
      return {
        ok: false,
        durationMs: Math.round(performance.now() - started),
        outputText: '',
        error: error instanceof Error ? error.message : 'Invalid working directory.',
      };
    }

    const argv = tool.args.map((part) => interpolateTemplate(part, args, envMap, false));
    const childEnv: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) {
      if (typeof v === 'string') childEnv[k] = v;
    }
    for (const [k, v] of Object.entries(envMap)) {
      childEnv[k] = v;
    }
    for (const [k, v] of Object.entries(args)) {
      const envKey = `PLUGIN_ARG_${k.replace(/[^a-zA-Z0-9_]/g, '_').toUpperCase()}`;
      childEnv[envKey] = stringifyArg(v);
    }

    return new Promise<PluginInvokeResult>((resolveResult) => {
      let stdout = '';
      let stderr = '';
      let settled = false;
      const child = spawn(command, argv, {
        cwd,
        env: childEnv,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill('SIGKILL');
        const msg = `Command timed out after ${tool.timeoutSec}s.`;
        this.appendLog(plugin.slug, 'error', `${tool.name}: ${msg}`, plugin.env);
        resolveResult({
          ok: false,
          durationMs: Math.round(performance.now() - started),
          outputText: redactSecrets(truncateText(stdout), plugin.env),
          error: msg,
        });
      }, tool.timeoutSec * 1000);

      child.stdout?.on('data', (chunk: Buffer | string) => {
        if (stdout.length < MAX_OUTPUT_BYTES * 2) stdout += String(chunk);
      });
      child.stderr?.on('data', (chunk: Buffer | string) => {
        if (stderr.length < MAX_OUTPUT_BYTES * 2) stderr += String(chunk);
      });

      child.on('error', (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const msg = redactSecrets(error.message, plugin.env);
        this.appendLog(plugin.slug, 'error', `${tool.name}: ${msg}`, plugin.env);
        resolveResult({
          ok: false,
          durationMs: Math.round(performance.now() - started),
          outputText: '',
          error: msg,
        });
      });

      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const combined = [stdout.trim(), stderr.trim()].filter(Boolean).join('\n');
        const cleanOutput = redactSecrets(truncateText(combined), plugin.env);
        const okRun = code === 0;
        this.appendLog(
          plugin.slug,
          okRun ? 'info' : 'warn',
          `Ran ${tool.name} (exit ${code ?? -1})`,
          plugin.env,
        );
        resolveResult({
          ok: okRun,
          durationMs: Math.round(performance.now() - started),
          outputText: cleanOutput,
          structuredContent: {
            exitCode: code ?? -1,
            stdout: redactSecrets(truncateText(stdout), plugin.env),
          },
          error: okRun ? null : cleanOutput || `Command exited with code ${code ?? -1}.`,
        });
      });
    });
  }

  private async runHttpTool(
    plugin: PluginRecord,
    tool: CustomToolDef,
    args: Record<string, unknown>,
    envMap: Record<string, string>,
    started: number,
  ): Promise<PluginInvokeResult> {
    const rawUrl = interpolateTemplate(tool.url ?? '', args, envMap, false);
    const valid = validateOutboundUrl(rawUrl);
    if (!valid.ok) {
      return {
        ok: false,
        durationMs: Math.round(performance.now() - started),
        outputText: '',
        error: valid.error.message,
      };
    }

    const method = tool.method ?? 'GET';
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(tool.headers)) {
      headers[k] = interpolateTemplate(v, args, envMap, false);
    }

    const body =
      method !== 'GET' && tool.bodyTemplate
        ? interpolateTemplate(tool.bodyTemplate, args, envMap, false)
        : undefined;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), tool.timeoutSec * 1000);
    try {
      const response = await fetch(valid.value, {
        method,
        headers,
        ...(body !== undefined ? { body } : {}),
        signal: controller.signal,
      });
      const textBody = redactSecrets(truncateText(await response.text()), plugin.env);
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(textBody);
      } catch {
        parsedJson = undefined;
      }
      this.appendLog(
        plugin.slug,
        response.ok ? 'info' : 'warn',
        `${method} ${valid.value} -> ${response.status}`,
        plugin.env,
      );
      return {
        ok: response.ok,
        durationMs: Math.round(performance.now() - started),
        outputText: parsedJson !== undefined ? JSON.stringify(parsedJson, null, 2) : textBody,
        structuredContent: { status: response.status, data: parsedJson ?? textBody },
        error: response.ok ? null : `HTTP ${response.status}: ${textBody.slice(0, 400)}`,
      };
    } catch (error) {
      const message = redactSecrets(
        error instanceof Error ? error.message : 'HTTP request failed.',
        plugin.env,
      );
      this.appendLog(plugin.slug, 'error', `${tool.name}: ${message}`, plugin.env);
      return {
        ok: false,
        durationMs: Math.round(performance.now() - started),
        outputText: '',
        error: message,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async close(): Promise<void> {
    const slugs = [...this.connections.keys()];
    await Promise.all(slugs.map((slug) => this.disconnect(slug)));
  }
}
