import type {
  CreatePluginRequest,
  CustomToolDef,
  HttpMethod,
  McpTransportKind,
  PluginKind,
} from '@skills/contracts';
import { UploadIcon } from 'lucide-react';
import { type ChangeEvent, useState } from 'react';
import {
  useCreatePlugin,
  useImportGitHubPlugin,
  useImportManifest,
} from '@/api/plugin-queries.ts';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { notify } from '@/lib/notify.ts';

function slugify(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

const HTTP_METHODS = new Set<string>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
function isHttpMethod(value: string): value is HttpMethod {
  return HTTP_METHODS.has(value);
}

export function CreatePluginDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (slug: string) => void;
}) {
  const createMutation = useCreatePlugin();

  const [kind, setKind] = useState<PluginKind>('mcp-server');
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');

  // MCP server fields
  const [transport, setTransport] = useState<McpTransportKind>('stdio');
  const [mcpCommand, setMcpCommand] = useState('npx');
  const [mcpArgs, setMcpArgs] = useState('-y\n@modelcontextprotocol/server-everything');
  const [mcpCwd, setMcpCwd] = useState('.');
  const [mcpUrl, setMcpUrl] = useState('http://localhost:3001/mcp');

  // Custom tool fields
  const [toolName, setToolName] = useState('run_check');
  const [toolDesc, setToolDesc] = useState('Execute a local workspace command or API check');
  const [toolRunner, setToolRunner] = useState<'cli' | 'http'>('cli');
  const [toolCmd, setToolCmd] = useState('node');
  const [toolArgs, setToolArgs] = useState('-v');
  const [toolMethod, setToolMethod] = useState<HttpMethod>('GET');
  const [toolUrl, setToolUrl] = useState('http://localhost:3000/healthz');

  // Bundle fields
  const [cmdName, setCmdName] = useState('review');
  const [cmdDesc, setCmdDesc] = useState('Run a focused review checklist');
  const [cmdPrompt, setCmdPrompt] = useState(
    'Review the current workspace changes and summarize risks. Focus: {{arguments}}',
  );
  const [hookCommand, setHookCommand] = useState('npm run lint');

  function reset() {
    setName('');
    setSlug('');
    setDescription('');
  }

  async function onSubmit() {
    const finalSlug = slugify(slug || name);
    if (!finalSlug || !name.trim()) {
      notify.error('Provide a plugin name and valid kebab-case slug.');
      return;
    }

    let payload: CreatePluginRequest;
    if (kind === 'mcp-server') {
      payload = {
        slug: finalSlug,
        name: name.trim(),
        description: description.trim(),
        version: '1.0.0',
        kind: 'mcp-server',
        enabled: true,
        source: 'manual',
        tags: ['mcp', transport],
        env: [],
        mcpConfig:
          transport === 'stdio'
            ? {
                transport: 'stdio',
                command: mcpCommand.trim(),
                args: mcpArgs
                  .split('\n')
                  .map((l) => l.trim())
                  .filter(Boolean),
                cwd: mcpCwd.trim() || '.',
                headers: {},
              }
            : {
                transport: 'http',
                url: mcpUrl.trim(),
                args: [],
                headers: {},
              },
        customTools: [],
        bundle: null,
      };
    } else if (kind === 'custom-tools') {
      const def: CustomToolDef =
        toolRunner === 'cli'
          ? {
              name: toolName.trim().toLowerCase(),
              description: toolDesc.trim(),
              runner: 'cli',
              params: [],
              command: toolCmd.trim(),
              args: toolArgs
                .split('\n')
                .map((l) => l.trim())
                .filter(Boolean),
              cwd: '.',
              headers: {},
              timeoutSec: 30,
            }
          : {
              name: toolName.trim().toLowerCase(),
              description: toolDesc.trim(),
              runner: 'http',
              params: [],
              args: [],
              method: toolMethod,
              url: toolUrl.trim(),
              headers: {},
              timeoutSec: 20,
            };
      payload = {
        slug: finalSlug,
        name: name.trim(),
        description: description.trim(),
        version: '1.0.0',
        kind: 'custom-tools',
        enabled: true,
        source: 'manual',
        tags: ['custom', toolRunner],
        env: [],
        mcpConfig: null,
        customTools: [def],
        bundle: null,
      };
    } else {
      payload = {
        slug: finalSlug,
        name: name.trim(),
        description: description.trim(),
        version: '1.0.0',
        kind: 'bundle',
        enabled: true,
        source: 'manual',
        tags: ['bundle'],
        env: [],
        mcpConfig: null,
        customTools: [],
        bundle: {
          commands: cmdName.trim()
            ? [
                {
                  name: cmdName.trim(),
                  description: cmdDesc.trim(),
                  prompt: cmdPrompt.trim(),
                },
              ]
            : [],
          hooks: hookCommand.trim()
            ? [
                {
                  event: 'pre-commit',
                  matcher: '*',
                  command: hookCommand.trim(),
                  description: 'Workspace verification hook',
                },
              ]
            : [],
          skillSlugs: [],
          subagentSlugs: [],
          mcpServers: {},
        },
      };
    }

    try {
      const created = await createMutation.mutateAsync(payload);
      notify.success(`Created plugin “${created.name}”`);
      reset();
      onOpenChange(false);
      onCreated(created.slug);
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Could not create plugin');
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>New Plugin</DialogTitle>
          <DialogDescription>
            Register an external MCP server, build a custom CLI/HTTP tool plugin, or create an agent
            plugin bundle.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4 py-1">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['mcp-server', 'External MCP Server'],
                ['custom-tools', 'Custom CLI / HTTP Tool'],
                ['bundle', 'Agent Bundle'],
              ] as const
            ).map(([value, label]) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={kind === value ? 'secondary' : 'outline'}
                onClick={() => setKind(value)}
              >
                {label}
              </Button>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="new-plugin-name">Name</Label>
              <Input
                id="new-plugin-name"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (!slug) setSlug(slugify(e.target.value));
                }}
                placeholder="Linear MCP"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="new-plugin-slug">Slug</Label>
              <Input
                id="new-plugin-slug"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="linear-mcp"
                className="font-mono text-xs"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="new-plugin-desc">Description</Label>
            <Input
              id="new-plugin-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What this plugin gives coding agents"
            />
          </div>

          {kind === 'mcp-server' && (
            <div className="flex flex-col gap-3 border-t pt-3">
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={transport === 'stdio' ? 'secondary' : 'outline'}
                  onClick={() => setTransport('stdio')}
                >
                  Stdio Process
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={transport === 'http' ? 'secondary' : 'outline'}
                  onClick={() => setTransport('http')}
                >
                  HTTP / SSE Endpoint
                </Button>
              </div>
              {transport === 'stdio' ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="new-mcp-cmd">Command</Label>
                      <Input
                        id="new-mcp-cmd"
                        value={mcpCommand}
                        onChange={(e) => setMcpCommand(e.target.value)}
                        className="font-mono text-xs"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="new-mcp-cwd">Working directory</Label>
                      <Input
                        id="new-mcp-cwd"
                        value={mcpCwd}
                        onChange={(e) => setMcpCwd(e.target.value)}
                        className="font-mono text-xs"
                      />
                    </div>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="new-mcp-args">Arguments (one per line)</Label>
                    <Textarea
                      id="new-mcp-args"
                      value={mcpArgs}
                      onChange={(e) => setMcpArgs(e.target.value)}
                      rows={3}
                      className="font-mono text-xs"
                    />
                  </div>
                </>
              ) : (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="new-mcp-url">Server URL</Label>
                  <Input
                    id="new-mcp-url"
                    value={mcpUrl}
                    onChange={(e) => setMcpUrl(e.target.value)}
                    className="font-mono text-xs"
                    placeholder="https://mcp.example.com/mcp"
                  />
                </div>
              )}
            </div>
          )}

          {kind === 'custom-tools' && (
            <div className="flex flex-col gap-3 border-t pt-3">
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={toolRunner === 'cli' ? 'secondary' : 'outline'}
                  onClick={() => setToolRunner('cli')}
                >
                  CLI Command Tool
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={toolRunner === 'http' ? 'secondary' : 'outline'}
                  onClick={() => setToolRunner('http')}
                >
                  HTTP API Tool
                </Button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="new-tool-name">Tool name</Label>
                  <Input
                    id="new-tool-name"
                    value={toolName}
                    onChange={(e) => setToolName(e.target.value)}
                    className="font-mono text-xs"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="new-tool-desc">Tool description</Label>
                  <Input
                    id="new-tool-desc"
                    value={toolDesc}
                    onChange={(e) => setToolDesc(e.target.value)}
                  />
                </div>
              </div>
              {toolRunner === 'cli' ? (
                <>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="new-tool-cmd">Executable command</Label>
                    <Input
                      id="new-tool-cmd"
                      value={toolCmd}
                      onChange={(e) => setToolCmd(e.target.value)}
                      className="font-mono text-xs"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="new-tool-args">Arguments (one per line)</Label>
                    <Textarea
                      id="new-tool-args"
                      value={toolArgs}
                      onChange={(e) => setToolArgs(e.target.value)}
                      rows={2}
                      className="font-mono text-xs"
                    />
                  </div>
                </>
              ) : (
                <div className="grid gap-3 sm:grid-cols-[110px_minmax(0,1fr)]">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="new-tool-method">Method</Label>
                    <select
                      id="new-tool-method"
                      value={toolMethod}
                      onChange={(e) => {
                        if (isHttpMethod(e.target.value)) setToolMethod(e.target.value);
                      }}
                      className="h-9 rounded-md border bg-background px-2 font-mono text-xs"
                    >
                      {(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const).map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="new-tool-url">Target URL</Label>
                    <Input
                      id="new-tool-url"
                      value={toolUrl}
                      onChange={(e) => setToolUrl(e.target.value)}
                      className="font-mono text-xs"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {kind === 'bundle' && (
            <div className="flex flex-col gap-3 border-t pt-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="new-cmd-name">Slash command name</Label>
                  <Input
                    id="new-cmd-name"
                    value={cmdName}
                    onChange={(e) => setCmdName(e.target.value)}
                    className="font-mono text-xs"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="new-cmd-desc">Command summary</Label>
                  <Input
                    id="new-cmd-desc"
                    value={cmdDesc}
                    onChange={(e) => setCmdDesc(e.target.value)}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="new-cmd-prompt">Command prompt template</Label>
                <Textarea
                  id="new-cmd-prompt"
                  value={cmdPrompt}
                  onChange={(e) => setCmdPrompt(e.target.value)}
                  rows={3}
                  className="font-mono text-xs"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="new-hook-cmd">Optional pre-commit hook command</Label>
                <Input
                  id="new-hook-cmd"
                  value={hookCommand}
                  onChange={(e) => setHookCommand(e.target.value)}
                  className="font-mono text-xs"
                />
              </div>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={createMutation.isPending}
            onClick={() => void onSubmit()}
          >
            {createMutation.isPending ? 'Creating…' : 'Create plugin'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ImportPluginDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImported: (firstSlug?: string) => void;
}) {
  const manifestMutation = useImportManifest();
  const githubMutation = useImportGitHubPlugin();

  const [manifestText, setManifestText] = useState('');
  const [overwrite, setOverwrite] = useState(false);

  const [repoInput, setRepoInput] = useState('');
  const [refInput, setRefInput] = useState('');
  const [syncCatalog, setSyncCatalog] = useState(true);

  async function onUploadFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setManifestText(text);
  }

  async function onImportManifest() {
    if (!manifestText.trim()) {
      notify.error('Paste a .mcp.json, plugin.json, or registry plugin manifest first.');
      return;
    }
    try {
      const res = await manifestMutation.mutateAsync({
        raw: manifestText,
        enabled: true,
        overwrite,
      });
      notify.success(
        `Imported ${res.imported.length} plugin(s)${res.skipped.length > 0 ? `, skipped ${res.skipped.length}` : ''}`,
      );
      setManifestText('');
      onOpenChange(false);
      onImported(res.imported[0]?.slug);
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Manifest import failed');
    }
  }

  async function onImportGitHub() {
    if (!repoInput.trim()) {
      notify.error('Enter a public GitHub repository (owner/repo or URL).');
      return;
    }
    try {
      const res = await githubMutation.mutateAsync({
        repo: repoInput.trim(),
        ...(refInput.trim() ? { ref: refInput.trim() } : {}),
        enabled: true,
        syncCatalog,
        overwrite,
      });
      const extras = [
        res.syncedSkills.length > 0 ? `${res.syncedSkills.length} skill(s)` : '',
        res.syncedSubagents.length > 0 ? `${res.syncedSubagents.length} subagent(s)` : '',
      ].filter(Boolean);
      notify.success(
        `Imported ${res.imported.length} plugin(s)${extras.length ? ` and ${extras.join(', ')}` : ''}`,
      );
      setRepoInput('');
      setRefInput('');
      onOpenChange(false);
      onImported(res.imported[0]?.slug);
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'GitHub import failed');
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Import Plugins</DialogTitle>
          <DialogDescription>
            Import from .mcp.json, Claude Code plugin.json, or directly from a public GitHub
            repository.
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="manifest" className="py-1">
          <TabsList className="w-full">
            <TabsTrigger value="manifest" className="flex-1">
              Manifest JSON
            </TabsTrigger>
            <TabsTrigger value="github" className="flex-1">
              GitHub Repository
            </TabsTrigger>
          </TabsList>

          <TabsContent value="manifest" className="mt-3 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="import-manifest-json" className="text-xs">
                Paste .mcp.json or plugin.json
              </Label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-primary underline underline-offset-4">
                <UploadIcon className="size-3.5" aria-hidden />
                Load JSON file
                <input
                  type="file"
                  accept=".json,application/json"
                  className="sr-only"
                  onChange={(e) => void onUploadFile(e)}
                />
              </label>
            </div>
            <Textarea
              id="import-manifest-json"
              value={manifestText}
              onChange={(e) => setManifestText(e.target.value)}
              rows={8}
              className="font-mono text-xs"
              placeholder={'{\n  "mcpServers": {\n    "filesystem": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "."] }\n  }\n}'}
            />
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Checkbox checked={overwrite} onCheckedChange={setOverwrite} />
              Overwrite existing plugins with matching slugs
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={manifestMutation.isPending}
                onClick={() => void onImportManifest()}
              >
                {manifestMutation.isPending ? 'Importing…' : 'Import manifest'}
              </Button>
            </DialogFooter>
          </TabsContent>

          <TabsContent value="github" className="mt-3 flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="import-gh-repo">GitHub repository</Label>
              <Input
                id="import-gh-repo"
                value={repoInput}
                onChange={(e) => setRepoInput(e.target.value)}
                placeholder="owner/repo or https://github.com/owner/repo"
                className="font-mono text-xs"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="import-gh-ref">Branch or tag (optional)</Label>
              <Input
                id="import-gh-ref"
                value={refInput}
                onChange={(e) => setRefInput(e.target.value)}
                placeholder="main"
                className="font-mono text-xs"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Checkbox checked={syncCatalog} onCheckedChange={setSyncCatalog} />
              Sync bundled skills and subagents into local library
            </label>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Checkbox checked={overwrite} onCheckedChange={setOverwrite} />
              Overwrite existing plugins with matching slugs
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                disabled={githubMutation.isPending}
                onClick={() => void onImportGitHub()}
              >
                {githubMutation.isPending ? 'Fetching…' : 'Import from GitHub'}
              </Button>
            </DialogFooter>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
