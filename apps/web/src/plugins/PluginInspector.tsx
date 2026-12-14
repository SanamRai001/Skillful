import type {
  DiscoveredPluginTool,
  InvokePluginToolResponse,
  PluginEnvVarInput,
  PluginView,
} from '@skills/contracts';
import {
  CopyIcon,
  EyeOffIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  SaveIcon,
  Trash2Icon,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  useDeletePlugin,
  useInvokePluginTool,
  useSyncPlugin,
  useTogglePlugin,
  useUpdatePlugin,
} from '@/api/plugin-queries.ts';
import { ConfirmDialog } from '@/components/ConfirmDialog.tsx';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { notify } from '@/lib/notify.ts';

type EnvDraft = {
  key: string;
  value: string;
  description: string;
  isSecret: boolean;
  hasStoredSecret: boolean;
  maskedPreview?: string | undefined;
  clear?: boolean | undefined;
};

function kindLabel(kind: PluginView['kind']): string {
  if (kind === 'mcp-server') return 'MCP Server';
  if (kind === 'custom-tools') return 'Custom Tools';
  return 'Agent Bundle';
}

function statusClass(status: PluginView['runtime']['status'], enabled: boolean): string {
  if (!enabled) return 'text-muted-foreground';
  if (status === 'connected') return 'text-emerald-600 dark:text-emerald-400';
  if (status === 'connecting') return 'text-amber-600 dark:text-amber-400';
  if (status === 'error') return 'text-destructive';
  return 'text-muted-foreground';
}

function statusLabel(status: PluginView['runtime']['status'], enabled: boolean): string {
  if (!enabled) return 'Disabled';
  if (status === 'connected') return 'Connected';
  if (status === 'connecting') return 'Connecting';
  if (status === 'error') return 'Error';
  return 'Idle';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function defaultArgsForTool(tool: DiscoveredPluginTool | undefined): string {
  if (!tool) return '{}';
  const rawProps = tool.inputSchema['properties'];
  const props = isRecord(rawProps) ? rawProps : {};
  const obj: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(props)) {
    const s = isRecord(schema) ? schema : {};
    if (s['default'] !== undefined) {
      obj[key] = s['default'];
    } else if (s['type'] === 'number' || s['type'] === 'integer') {
      obj[key] = 10;
    } else if (s['type'] === 'boolean') {
      obj[key] = false;
    } else {
      obj[key] = '';
    }
  }
  return JSON.stringify(obj, null, 2);
}

function updateEnvDraft(row: EnvDraft, patch: Partial<EnvDraft>): EnvDraft {
  return {
    key: patch.key ?? row.key,
    value: patch.value ?? row.value,
    description: patch.description ?? row.description,
    isSecret: patch.isSecret ?? row.isSecret,
    hasStoredSecret: patch.hasStoredSecret ?? row.hasStoredSecret,
    maskedPreview: patch.maskedPreview ?? row.maskedPreview,
    clear: patch.clear ?? row.clear,
  };
}

async function copyToClipboard(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    notify.success(`Copied ${label}`);
  } catch {
    notify.error(`Could not copy ${label}`);
  }
}

export function PluginInspector({
  plugin,
  onDeleted,
}: {
  plugin: PluginView;
  onDeleted: () => void;
}) {
  const toggleMutation = useTogglePlugin();
  const syncMutation = useSyncPlugin();
  const updateMutation = useUpdatePlugin();
  const deleteMutation = useDeletePlugin();
  const invokeMutation = useInvokePluginTool();

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [selectedToolName, setSelectedToolName] = useState<string>(
    plugin.discoveredTools[0]?.name ?? '',
  );
  const [argsJson, setArgsJson] = useState<string>(() =>
    defaultArgsForTool(plugin.discoveredTools[0]),
  );
  const [lastResult, setLastResult] = useState<InvokePluginToolResponse | null>(null);

  // Editable config state synced when switching plugins
  const [name, setName] = useState(plugin.name);
  const [description, setDescription] = useState(plugin.description);
  const [tagsText, setTagsText] = useState(plugin.tags.join(', '));
  const [mcpCommand, setMcpCommand] = useState(plugin.mcpConfig?.command ?? '');
  const [mcpArgsText, setMcpArgsText] = useState((plugin.mcpConfig?.args ?? []).join('\n'));
  const [mcpCwd, setMcpCwd] = useState(plugin.mcpConfig?.cwd ?? '.');
  const [mcpUrl, setMcpUrl] = useState(plugin.mcpConfig?.url ?? '');
  const [envRows, setEnvRows] = useState<EnvDraft[]>([]);

  useEffect(() => {
    setName(plugin.name);
    setDescription(plugin.description);
    setTagsText(plugin.tags.join(', '));
    setMcpCommand(plugin.mcpConfig?.command ?? '');
    setMcpArgsText((plugin.mcpConfig?.args ?? []).join('\n'));
    setMcpCwd(plugin.mcpConfig?.cwd ?? '.');
    setMcpUrl(plugin.mcpConfig?.url ?? '');
    setEnvRows(
      plugin.env.map((item) => ({
        key: item.key,
        value: item.isSecret ? '' : (item.value ?? ''),
        description: item.description,
        isSecret: item.isSecret,
        hasStoredSecret: item.isSecret && item.hasValue,
        maskedPreview: item.maskedPreview,
      })),
    );
    const first = plugin.discoveredTools[0];
    setSelectedToolName(first?.name ?? '');
    setArgsJson(defaultArgsForTool(first));
    setLastResult(null);
  }, [plugin.slug, plugin.updatedAt]);

  const activeTool = useMemo(
    () => plugin.discoveredTools.find((t) => t.name === selectedToolName) ?? plugin.discoveredTools[0],
    [plugin.discoveredTools, selectedToolName],
  );

  function onSelectTool(tool: DiscoveredPluginTool) {
    setSelectedToolName(tool.name);
    setArgsJson(defaultArgsForTool(tool));
    setLastResult(null);
  }

  async function onToggle() {
    try {
      const updated = await toggleMutation.mutateAsync({
        slug: plugin.slug,
        enabled: !plugin.enabled,
      });
      notify.success(
        updated.enabled ? `Enabled “${updated.name}”` : `Disabled “${updated.name}”`,
      );
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Could not update plugin state');
    }
  }

  async function onSync() {
    try {
      const synced = await syncMutation.mutateAsync(plugin.slug);
      notify.success(
        `Synced “${synced.name}” (${synced.discoveredTools.length} tool${synced.discoveredTools.length === 1 ? '' : 's'})`,
      );
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Could not sync plugin');
    }
  }

  async function onRunTool() {
    if (!activeTool) return;
    let parsedArgs: Record<string, unknown>;
    try {
      const parsed: unknown = argsJson.trim() ? JSON.parse(argsJson) : {};
      if (!isRecord(parsed)) {
        notify.error('Tool arguments must be a JSON object.');
        return;
      }
      parsedArgs = parsed;
    } catch {
      notify.error('Arguments must be valid JSON.');
      return;
    }

    try {
      const res = await invokeMutation.mutateAsync({
        slug: plugin.slug,
        body: { toolName: activeTool.name, arguments: parsedArgs },
      });
      setLastResult(res);
      if (res.ok) notify.success(`Ran ${activeTool.name} in ${res.durationMs}ms`);
      else notify.error(res.error ?? 'Tool execution failed');
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Tool invocation failed');
    }
  }

  async function onSaveConfig() {
    const envPayload: PluginEnvVarInput[] = [];
    for (const r of envRows) {
      const trimmedKey = r.key.trim();
      if (trimmedKey.length === 0) continue;
      envPayload.push({
        key: trimmedKey,
        value: r.isSecret && !r.value ? undefined : r.value,
        description: r.description.trim(),
        isSecret: r.isSecret,
        ...(r.clear ? { clear: true } : {}),
      });
    }

    const mcpConfig =
      plugin.kind === 'mcp-server' && plugin.mcpConfig
        ? plugin.mcpConfig.transport === 'stdio'
          ? {
              transport: 'stdio' as const,
              command: mcpCommand.trim(),
              args: mcpArgsText
                .split('\n')
                .map((l) => l.trim())
                .filter(Boolean),
              cwd: mcpCwd.trim() || '.',
              headers: {},
            }
          : {
              transport: 'http' as const,
              url: mcpUrl.trim(),
              args: [],
              headers: plugin.mcpConfig.headers,
            }
        : undefined;

    try {
      await updateMutation.mutateAsync({
        slug: plugin.slug,
        body: {
          name: name.trim(),
          description: description.trim(),
          tags: tagsText
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
          env: envPayload,
          ...(mcpConfig ? { mcpConfig } : {}),
        },
      });
      notify.success(`Saved configuration for “${name.trim() || plugin.name}”`);
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Could not save plugin configuration');
    }
  }

  async function onDeleteConfirm() {
    try {
      await deleteMutation.mutateAsync(plugin.slug);
      notify.success(`Removed plugin “${plugin.name}”`);
      onDeleted();
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Could not delete plugin');
    }
  }

  const canSync =
    plugin.kind === 'mcp-server' ||
    (plugin.kind === 'bundle' && Object.keys(plugin.bundle?.mcpServers ?? {}).length > 0);

  return (
    <div className="flex min-w-0 flex-1 flex-col rounded-lg border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b px-4 py-3.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-2">
            <h2 className="truncate text-lg font-semibold tracking-tight">{plugin.name}</h2>
            <span className="font-mono text-xs text-muted-foreground">v{plugin.version}</span>
          </div>
          {plugin.description && (
            <p className="mt-1 text-sm text-muted-foreground">{plugin.description}</p>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-muted-foreground tabular-nums">
            <span>{plugin.slug}</span>
            <span aria-hidden>·</span>
            <span>{kindLabel(plugin.kind)}</span>
            <span aria-hidden>·</span>
            <span className={statusClass(plugin.runtime.status, plugin.enabled)}>
              {statusLabel(plugin.runtime.status, plugin.enabled)}
            </span>
            <span aria-hidden>·</span>
            <span>
              {plugin.discoveredTools.length} tool{plugin.discoveredTools.length === 1 ? '' : 's'}
            </span>
            {plugin.sourceRef && (
              <>
                <span aria-hidden>·</span>
                <span className="truncate max-w-[240px]">{plugin.sourceRef}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            type="button"
            variant={plugin.enabled ? 'secondary' : 'default'}
            size="sm"
            disabled={toggleMutation.isPending}
            onClick={() => void onToggle()}
          >
            {plugin.enabled ? 'Disable' : 'Enable'}
          </Button>
          {canSync && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!plugin.enabled || syncMutation.isPending}
              onClick={() => void onSync()}
            >
              <RefreshCwIcon
                className={syncMutation.isPending ? 'animate-spin' : undefined}
                aria-hidden
              />
              {syncMutation.isPending ? 'Syncing…' : 'Connect & Sync'}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={`Delete ${plugin.name}`}
            onClick={() => setConfirmDelete(true)}
          >
            <Trash2Icon aria-hidden />
          </Button>
        </div>
      </div>

      {plugin.runtime.lastError && (
        <div className="border-b bg-destructive/10 px-4 py-2 text-xs text-destructive">
          Last error: {plugin.runtime.lastError}
        </div>
      )}

      <Tabs defaultValue="tools" className="flex min-h-0 flex-1 flex-col">
        <div className="border-b px-4 pt-2">
          <TabsList variant="line">
            <TabsTrigger value="tools">
              Tools & Tester ({plugin.discoveredTools.length})
            </TabsTrigger>
            <TabsTrigger value="config">Config & Env ({plugin.env.length})</TabsTrigger>
            {plugin.kind === 'bundle' && (
              <TabsTrigger value="bundle">
                Bundle Assets (
                {(plugin.bundle?.commands.length ?? 0) + (plugin.bundle?.hooks.length ?? 0)})
              </TabsTrigger>
            )}
            <TabsTrigger value="logs">Activity Logs ({plugin.runtime.logs.length})</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="tools" className="m-0 flex-1 p-4">
          {plugin.discoveredTools.length === 0 ? (
            <div className="flex flex-col items-start gap-3 rounded-md border border-dashed p-5 text-sm text-muted-foreground">
              <p>
                {plugin.kind === 'mcp-server'
                  ? 'No MCP tools discovered yet. Click Connect & Sync to inspect this server and federate its tools onto /mcp.'
                  : 'This plugin currently exposes no executable tools.'}
              </p>
              {canSync && plugin.enabled && (
                <Button type="button" size="sm" onClick={() => void onSync()}>
                  <RefreshCwIcon aria-hidden />
                  Connect & Discover Tools
                </Button>
              )}
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
              <div className="flex flex-col gap-1 border-b pb-3 lg:border-r lg:border-b-0 lg:pr-3 lg:pb-0">
                <div className="mb-1 text-xs font-medium text-muted-foreground">
                  Available tools
                </div>
                {plugin.discoveredTools.map((tool) => {
                  const selected = activeTool?.name === tool.name;
                  return (
                    <button
                      key={tool.name}
                      type="button"
                      onClick={() => onSelectTool(tool)}
                      className={`flex flex-col items-start rounded-md px-2.5 py-2 text-left transition-colors ${
                        selected
                          ? 'bg-secondary text-secondary-foreground'
                          : 'hover:bg-muted/60 text-foreground'
                      }`}
                    >
                      <span className="font-mono text-xs font-medium">{tool.name}</span>
                      <span className="line-clamp-2 text-xs text-muted-foreground">
                        {tool.description}
                      </span>
                    </button>
                  );
                })}
              </div>

              {activeTool && (
                <div className="flex min-w-0 flex-col gap-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono text-sm font-semibold">{activeTool.name}</div>
                      <p className="text-xs text-muted-foreground">{activeTool.description}</p>
                      <div className="mt-1 flex items-center gap-2 font-mono text-xs text-muted-foreground">
                        <span>MCP Gateway name: {activeTool.gatewayName}</span>
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-foreground"
                          onClick={() =>
                            void copyToClipboard(activeTool.gatewayName, 'MCP tool name')
                          }
                        >
                          <CopyIcon className="size-3" aria-hidden />
                          Copy
                        </button>
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      disabled={!plugin.enabled || invokeMutation.isPending}
                      onClick={() => void onRunTool()}
                    >
                      <PlayIcon aria-hidden />
                      {invokeMutation.isPending ? 'Running…' : 'Run Tool'}
                    </Button>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="plugin-tool-args" className="text-xs">
                      Arguments (JSON)
                    </Label>
                    <Textarea
                      id="plugin-tool-args"
                      value={argsJson}
                      onChange={(e) => setArgsJson(e.target.value)}
                      rows={5}
                      className="font-mono text-xs"
                      placeholder="{}"
                    />
                  </div>

                  {lastResult && (
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between font-mono text-xs tabular-nums">
                        <span
                          className={
                            lastResult.ok
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-destructive'
                          }
                        >
                          {lastResult.ok ? 'Succeeded' : 'Failed'} · {lastResult.durationMs}ms
                        </span>
                        <button
                          type="button"
                          className="text-muted-foreground underline underline-offset-2 hover:text-foreground"
                          onClick={() =>
                            void copyToClipboard(
                              lastResult.outputText || lastResult.error || '',
                              'tool output',
                            )
                          }
                        >
                          Copy output
                        </button>
                      </div>
                      <pre className="max-h-72 overflow-auto rounded-md border bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-100 whitespace-pre-wrap">
                        {lastResult.ok
                          ? lastResult.outputText || '(no output)'
                          : lastResult.error || lastResult.outputText}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </TabsContent>

        <TabsContent value="config" className="m-0 flex-1 p-4">
          <div className="flex max-w-2xl flex-col gap-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="cfg-name">Name</Label>
                <Input id="cfg-name" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="cfg-tags">Tags (comma separated)</Label>
                <Input
                  id="cfg-tags"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="mcp, git, api"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cfg-desc">Description</Label>
              <Input
                id="cfg-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            {plugin.kind === 'mcp-server' && plugin.mcpConfig && (
              <div className="flex flex-col gap-3 border-t pt-4">
                <div className="text-sm font-medium">
                  MCP Server Transport ({plugin.mcpConfig.transport.toUpperCase()})
                </div>
                {plugin.mcpConfig.transport === 'stdio' ? (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="cfg-cmd">Command</Label>
                        <Input
                          id="cfg-cmd"
                          value={mcpCommand}
                          onChange={(e) => setMcpCommand(e.target.value)}
                          className="font-mono text-xs"
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="cfg-cwd">Working directory (relative)</Label>
                        <Input
                          id="cfg-cwd"
                          value={mcpCwd}
                          onChange={(e) => setMcpCwd(e.target.value)}
                          className="font-mono text-xs"
                        />
                      </div>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="cfg-args">Arguments (one per line)</Label>
                      <Textarea
                        id="cfg-args"
                        value={mcpArgsText}
                        onChange={(e) => setMcpArgsText(e.target.value)}
                        rows={3}
                        className="font-mono text-xs"
                      />
                    </div>
                  </>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="cfg-url">MCP Endpoint URL</Label>
                    <Input
                      id="cfg-url"
                      value={mcpUrl}
                      onChange={(e) => setMcpUrl(e.target.value)}
                      className="font-mono text-xs"
                    />
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-col gap-3 border-t pt-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-medium">Environment variables & secrets</div>
                  <p className="text-xs text-muted-foreground">
                    Secret values stay on your local server and are masked in the UI and exports.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setEnvRows((prev) => [
                      ...prev,
                      {
                        key: '',
                        value: '',
                        description: '',
                        isSecret: true,
                        hasStoredSecret: false,
                      },
                    ])
                  }
                >
                  <PlusIcon aria-hidden />
                  Add variable
                </Button>
              </div>

              {envRows.length === 0 ? (
                <p className="text-xs text-muted-foreground">No environment variables configured.</p>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {envRows.map((row, idx) => (
                    <div
                      key={`${row.key || 'new'}-${idx}`}
                      className="grid gap-2 rounded-md border p-2.5 sm:grid-cols-[1fr_1fr_auto]"
                    >
                      <Input
                        aria-label="Variable key"
                        value={row.key}
                        onChange={(e) =>
                          setEnvRows((prev) =>
                            prev.map((item, i) =>
                              i === idx ? updateEnvDraft(item, { key: e.target.value }) : item,
                            ),
                          )
                        }
                        placeholder="API_TOKEN"
                        className="font-mono text-xs"
                      />
                      <Input
                        aria-label="Variable value"
                        type={row.isSecret ? 'password' : 'text'}
                        value={row.value}
                        onChange={(e) =>
                          setEnvRows((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? updateEnvDraft(item, { value: e.target.value, clear: false })
                                : item,
                            ),
                          )
                        }
                        placeholder={
                          row.hasStoredSecret && !row.clear
                            ? `${row.maskedPreview ?? '••••••'} (leave blank to keep)`
                            : 'Value'
                        }
                        className="font-mono text-xs"
                      />
                      <div className="flex items-center gap-2">
                        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <Checkbox
                            checked={row.isSecret}
                            onCheckedChange={(checked) =>
                              setEnvRows((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? updateEnvDraft(item, { isSecret: checked }) : item,
                                ),
                              )
                            }
                          />
                          <EyeOffIcon className="size-3.5" aria-hidden />
                          Secret
                        </label>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label="Remove variable"
                          onClick={() =>
                            setEnvRows((prev) => prev.filter((_, i) => i !== idx))
                          }
                        >
                          <Trash2Icon className="size-3.5" aria-hidden />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button
                type="button"
                disabled={updateMutation.isPending}
                onClick={() => void onSaveConfig()}
              >
                <SaveIcon aria-hidden />
                {updateMutation.isPending ? 'Saving…' : 'Save Configuration'}
              </Button>
            </div>
          </div>
        </TabsContent>

        {plugin.kind === 'bundle' && (
          <TabsContent value="bundle" className="m-0 flex-1 p-4">
            <div className="flex flex-col gap-5">
              <div>
                <h3 className="text-sm font-medium">Slash commands</h3>
                {plugin.bundle?.commands.length ? (
                  <div className="mt-2 divide-y rounded-md border">
                    {plugin.bundle.commands.map((cmd) => (
                      <div key={cmd.name} className="flex flex-col gap-1.5 p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold">/{cmd.name}</span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => void copyToClipboard(cmd.prompt, `/${cmd.name} prompt`)}
                          >
                            <CopyIcon className="size-3.5" aria-hidden />
                            Copy prompt
                          </Button>
                        </div>
                        {cmd.description && (
                          <p className="text-xs text-muted-foreground">{cmd.description}</p>
                        )}
                        <pre className="rounded bg-muted/60 p-2 font-mono text-xs whitespace-pre-wrap">
                          {cmd.prompt}
                        </pre>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-1 text-xs text-muted-foreground">No slash commands in bundle.</p>
                )}
              </div>

              <div>
                <h3 className="text-sm font-medium">Lifecycle hooks</h3>
                {plugin.bundle?.hooks.length ? (
                  <div className="mt-2 divide-y rounded-md border">
                    {plugin.bundle.hooks.map((hook, idx) => (
                      <div key={`${hook.event}-${idx}`} className="flex flex-col gap-1 p-3">
                        <div className="flex items-center gap-2 font-mono text-xs">
                          <span className="font-semibold">{hook.event}</span>
                          <span aria-hidden>·</span>
                          <span className="text-muted-foreground">matcher: {hook.matcher}</span>
                        </div>
                        <code className="font-mono text-xs text-foreground">{hook.command}</code>
                        {hook.description && (
                          <p className="text-xs text-muted-foreground">{hook.description}</p>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-1 text-xs text-muted-foreground">No hooks defined.</p>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <h3 className="text-sm font-medium">Linked skills</h3>
                  {plugin.bundle?.skillSlugs.length ? (
                    <div className="mt-2 flex flex-col gap-1 text-sm">
                      {plugin.bundle.skillSlugs.map((slug) => (
                        <Link
                          key={slug}
                          to={`/skills/${encodeURIComponent(slug)}`}
                          className="font-mono text-xs text-primary underline underline-offset-4 hover:text-primary/80"
                        >
                          {slug}
                        </Link>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-1 text-xs text-muted-foreground">None linked.</p>
                  )}
                </div>

                <div>
                  <h3 className="text-sm font-medium">Linked subagents</h3>
                  {plugin.bundle?.subagentSlugs.length ? (
                    <div className="mt-2 flex flex-col gap-1 text-sm">
                      {plugin.bundle.subagentSlugs.map((slug) => (
                        <Link
                          key={slug}
                          to={`/subagents/${encodeURIComponent(slug)}`}
                          className="font-mono text-xs text-primary underline underline-offset-4 hover:text-primary/80"
                        >
                          {slug}
                        </Link>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-1 text-xs text-muted-foreground">None linked.</p>
                  )}
                </div>
              </div>
            </div>
          </TabsContent>
        )}

        <TabsContent value="logs" className="m-0 flex-1 p-4">
          {plugin.runtime.logs.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No runtime activity recorded yet. Sync or invoke a tool to see live output here.
            </p>
          ) : (
            <ScrollArea className="h-80 rounded-md border bg-zinc-950 p-3 text-zinc-100">
              <div className="flex flex-col gap-1.5 font-mono text-xs tabular-nums">
                {plugin.runtime.logs.toReversed().map((entry) => (
                  <div key={entry.id} className="flex gap-2">
                    <span className="shrink-0 text-zinc-500">
                      {entry.timestamp.slice(11, 19)}
                    </span>
                    <span
                      className={
                        entry.level === 'error'
                          ? 'shrink-0 text-red-400'
                          : entry.level === 'warn' || entry.level === 'stderr'
                            ? 'shrink-0 text-amber-400'
                            : 'shrink-0 text-emerald-400'
                      }
                    >
                      [{entry.level}]
                    </span>
                    <span className="break-all text-zinc-100">{entry.message}</span>
                  </div>
                ))}
              </div>
            </ScrollArea>
          )}
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Remove “${plugin.name}”?`}
        description="This disconnects any running MCP session and removes the plugin and its local settings."
        confirmLabel="Remove plugin"
        destructive
        onConfirm={onDeleteConfirm}
      />
    </div>
  );
}
