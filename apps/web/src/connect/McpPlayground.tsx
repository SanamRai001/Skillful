import { useQueryClient } from '@tanstack/react-query';
import { Code2Icon, PlayIcon } from 'lucide-react';
import { useId, useState } from 'react';
import { agentQueryKeys } from '@/api/agent-queries.ts';
import { useInvalidateLibrary } from '@/api/queries.ts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { strings } from '@/strings.ts';

type ToolName =
  | 'list_folders'
  | 'search_skills'
  | 'get_skill'
  | 'search_subagents'
  | 'get_subagent'
  | 'create_skill'
  | 'update_skill'
  | 'create_subagent'
  | 'update_subagent'
  | 'create_folder'
  | 'list_agents'
  | 'terminal_list'
  | 'terminal_create'
  | 'terminal_exec'
  | 'process_list'
  | 'browser_list'
  | 'browser_open'
  | 'list_plugins'
  | 'get_plugin'
  | 'call_plugin_tool';

const WRITE_TOOLS = new Set<ToolName>([
  'create_skill',
  'update_skill',
  'create_subagent',
  'update_subagent',
  'create_folder',
]);

const AGENT_TOOLS = new Set<ToolName>([
  'terminal_create',
  'terminal_exec',
  'browser_open',
]);

const TOOL_OPTIONS: Array<{ value: ToolName; label: string; group: 'read' | 'write' }> = [
  { value: 'list_folders', label: 'list_folders (read)', group: 'read' },
  { value: 'search_skills', label: 'search_skills (read)', group: 'read' },
  { value: 'get_skill', label: 'get_skill (read)', group: 'read' },
  { value: 'search_subagents', label: 'search_subagents (read)', group: 'read' },
  { value: 'get_subagent', label: 'get_subagent (read)', group: 'read' },
  { value: 'list_agents', label: 'list_agents (read)', group: 'read' },
  { value: 'list_plugins', label: 'list_plugins (read)', group: 'read' },
  { value: 'get_plugin', label: 'get_plugin (read)', group: 'read' },
  { value: 'terminal_list', label: 'terminal_list (read)', group: 'read' },
  { value: 'process_list', label: 'process_list (read)', group: 'read' },
  { value: 'browser_list', label: 'browser_list (read)', group: 'read' },
  { value: 'create_skill', label: 'create_skill (write)', group: 'write' },
  { value: 'update_skill', label: 'update_skill (write)', group: 'write' },
  { value: 'create_subagent', label: 'create_subagent (write)', group: 'write' },
  { value: 'update_subagent', label: 'update_subagent (write)', group: 'write' },
  { value: 'create_folder', label: 'create_folder (write)', group: 'write' },
  { value: 'terminal_create', label: 'terminal_create (agent)', group: 'write' },
  { value: 'terminal_exec', label: 'terminal_exec (agent)', group: 'write' },
  { value: 'browser_open', label: 'browser_open (agent)', group: 'write' },
  { value: 'call_plugin_tool', label: 'call_plugin_tool (plugin)', group: 'write' },
];

const TOOL_NAMES = new Set<string>(TOOL_OPTIONS.map((opt) => opt.value));

function isToolName(value: string): value is ToolName {
  return TOOL_NAMES.has(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const DEFAULT_SKILL_MD = `---
name: sample-skill
description: Describe what this skill does and when an agent should load it.
---

# Sample Skill

Provide clear, step-by-step instructions here.
`;

const DEFAULT_SUBAGENT_MD = `---
name: sample-agent
description: Specialized subagent for reviewing architecture decisions.
model: inherit
---

Review changes concisely and call out edge cases.
`;

interface PlaygroundResult {
  ok: boolean;
  ms: number;
  body: string;
}

/** Parses either a plain JSON or an SSE `data: ...` Streamable HTTP MCP response. */
async function parseMcpHttpResponse(res: Response): Promise<unknown> {
  const ct = res.headers.get('content-type') ?? '';
  const raw = await res.text();
  if (ct.includes('text/event-stream')) {
    const dataLines = raw
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter((line) => line.length > 0);
    const last = dataLines.at(-1);
    if (last) {
      try {
        return JSON.parse(last);
      } catch {
        return last;
      }
    }
    return raw;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

const t = strings.connect.playground;

/** Interactive JSON-RPC 2.0 MCP client built right into `/connect`. */
export function McpPlayground() {
  const queryClient = useQueryClient();
  const invalidateLibrary = useInvalidateLibrary();
  const [tool, setTool] = useState<ToolName>('search_skills');
  const [query, setQuery] = useState('review');
  const [limit, setLimit] = useState('10');
  const [foldersCsv, setFoldersCsv] = useState('');
  const [slug, setSlug] = useState('sample-skill');
  const [filePath, setFilePath] = useState('');
  const [folder, setFolder] = useState('general');
  const [baseVersion, setBaseVersion] = useState('1');
  const [markdown, setMarkdown] = useState(DEFAULT_SKILL_MD);
  const [folderName, setFolderName] = useState('Operations');
  const [folderDesc, setFolderDesc] = useState('Runbooks and operational checklists.');
  const [message, setMessage] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [shellCommand, setShellCommand] = useState('pwd && ls -la');
  const [targetUrl, setTargetUrl] = useState('http://localhost:3000');
  const [showJson, setShowJson] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<PlaygroundResult | null>(null);
  const toolSelectId = useId();

  function buildArguments(): Record<string, unknown> {
    const folderList = foldersCsv
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    switch (tool) {
      case 'list_folders':
      case 'list_agents':
      case 'list_plugins':
      case 'terminal_list':
      case 'process_list':
      case 'browser_list':
        return {};
      case 'search_skills':
      case 'search_subagents': {
        const parsedLimit = Math.max(1, Math.min(25, Number.parseInt(limit, 10) || 10));
        return {
          query: query.trim(),
          limit: parsedLimit,
          ...(folderList.length > 0 ? { folders: folderList } : {}),
        };
      }
      case 'get_skill':
        return {
          slug: slug.trim(),
          ...(filePath.trim() ? { path: filePath.trim() } : {}),
        };
      case 'get_subagent':
        return { slug: slug.trim() };
      case 'create_skill':
        return {
          slug: slug.trim(),
          folder: folder.trim() || 'general',
          skillMd: markdown,
          ...(message.trim() ? { message: message.trim() } : {}),
        };
      case 'update_skill':
        return {
          slug: slug.trim(),
          baseVersion: Math.max(1, Number.parseInt(baseVersion, 10) || 1),
          skillMd: markdown,
          keepOtherFiles: true,
          ...(message.trim() ? { message: message.trim() } : {}),
        };
      case 'create_subagent':
        return {
          slug: slug.trim(),
          folder: folder.trim() || 'general',
          content: markdown,
          ...(message.trim() ? { message: message.trim() } : {}),
        };
      case 'update_subagent':
        return {
          slug: slug.trim(),
          baseVersion: Math.max(1, Number.parseInt(baseVersion, 10) || 1),
          content: markdown,
          ...(message.trim() ? { message: message.trim() } : {}),
        };
      case 'create_folder':
        return {
          slug: slug.trim(),
          name: folderName.trim(),
          description: folderDesc.trim(),
        };
      case 'terminal_create':
        return {
          ...(folderName.trim() ? { name: folderName.trim() } : {}),
          cwd: '.',
        };
      case 'terminal_exec':
        return {
          sessionId: sessionId.trim(),
          command: shellCommand.trim(),
        };
      case 'browser_open':
        return targetUrl.trim() ? { url: targetUrl.trim() } : {};
      case 'get_plugin':
        return { slug: slug.trim() || 'workspace-git' };
      case 'call_plugin_tool':
        return {
          pluginSlug: slug.trim() || 'workspace-git',
          toolName: shellCommand.trim() || 'git_status',
          arguments: {},
        };
      default:
        return {};
    }
  }

  function onToolChange(next: string | null) {
    if (!next || !isToolName(next)) return;
    setTool(next);
    setResult(null);
    if (next === 'create_subagent' || next === 'update_subagent') {
      if (markdown === DEFAULT_SKILL_MD) setMarkdown(DEFAULT_SUBAGENT_MD);
      if (slug === 'sample-skill') setSlug('sample-agent');
    } else if (next === 'create_skill' || next === 'update_skill') {
      if (markdown === DEFAULT_SUBAGENT_MD) setMarkdown(DEFAULT_SKILL_MD);
      if (slug === 'sample-agent') setSlug('sample-skill');
    } else if (next === 'create_folder') {
      if (slug === 'sample-skill' || slug === 'sample-agent') setSlug('operations');
    } else if (next === 'get_plugin' || next === 'call_plugin_tool') {
      setSlug('workspace-git');
      setShellCommand('git_status');
    }
  }

  const rpcPayload = {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name: tool,
      arguments: buildArguments(),
    },
  };

  async function runTool() {
    setRunning(true);
    const started = performance.now();
    try {
      const res = await fetch('/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify(rpcPayload),
      });
      const parsed = await parseMcpHttpResponse(res);
      const elapsed = Math.round(performance.now() - started);
      const rpcObj = isRecord(parsed) ? parsed : null;
      const rpcResult = rpcObj && isRecord(rpcObj['result']) ? rpcObj['result'] : null;
      const isToolError =
        !res.ok || rpcObj?.['error'] !== undefined || rpcResult?.['isError'] === true;

      setResult({
        ok: !isToolError,
        ms: elapsed,
        body: typeof parsed === 'string' ? parsed : JSON.stringify(parsed, null, 2),
      });
      if (!isToolError && WRITE_TOOLS.has(tool)) {
        await invalidateLibrary();
      }
      if (!isToolError && AGENT_TOOLS.has(tool)) {
        await queryClient.invalidateQueries({ queryKey: agentQueryKeys.workspace });
      }
    } catch (error) {
      setResult({
        ok: false,
        ms: Math.round(performance.now() - started),
        body: error instanceof Error ? error.message : 'Request failed',
      });
    } finally {
      setRunning(false);
    }
  }

  return (
    <section className="flex flex-col gap-4 rounded-lg border bg-card p-5">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold tracking-tight">{t.heading}</h2>
        <p className="text-sm text-muted-foreground">{t.hint}</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={toolSelectId}>{t.toolLabel}</Label>
          <Select value={tool} onValueChange={onToolChange}>
            <SelectTrigger id={toolSelectId} className="font-mono text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TOOL_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value} className="font-mono text-xs">
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowJson((prev) => !prev)}
          >
            <Code2Icon aria-hidden />
            {showJson ? t.hideJson : t.showJson}
          </Button>
          <Button type="button" size="sm" disabled={running} onClick={() => void runTool()}>
            <PlayIcon aria-hidden />
            {running ? t.running : t.run}
          </Button>
        </div>
      </div>

      {(tool === 'search_skills' || tool === 'search_subagents') && (
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_6rem_12rem]">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mcp-query">query</Label>
            <Input
              id="mcp-query"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="code review checklist"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mcp-limit">limit</Label>
            <Input
              id="mcp-limit"
              type="number"
              min={1}
              max={25}
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              className="tabular-nums"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mcp-folders">folders (optional CSV)</Label>
            <Input
              id="mcp-folders"
              value={foldersCsv}
              onChange={(e) => setFoldersCsv(e.target.value)}
              placeholder="general, engineering"
              className="font-mono text-xs"
            />
          </div>
        </div>
      )}

      {(tool === 'get_skill' || tool === 'get_subagent') && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mcp-slug">slug</Label>
            <Input
              id="mcp-slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              className="font-mono text-xs"
            />
          </div>
          {tool === 'get_skill' && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mcp-path">path (optional)</Label>
              <Input
                id="mcp-path"
                value={filePath}
                onChange={(e) => setFilePath(e.target.value)}
                placeholder="references/checklist.md"
                className="font-mono text-xs"
              />
            </div>
          )}
        </div>
      )}

      {(tool === 'create_skill' ||
        tool === 'update_skill' ||
        tool === 'create_subagent' ||
        tool === 'update_subagent') && (
        <div className="flex flex-col gap-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mcp-write-slug">slug</Label>
              <Input
                id="mcp-write-slug"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                className="font-mono text-xs"
              />
            </div>
            {tool === 'create_skill' || tool === 'create_subagent' ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="mcp-write-folder">folder</Label>
                <Input
                  id="mcp-write-folder"
                  value={folder}
                  onChange={(e) => setFolder(e.target.value)}
                  className="font-mono text-xs"
                />
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="mcp-base-version">baseVersion</Label>
                <Input
                  id="mcp-base-version"
                  type="number"
                  min={1}
                  value={baseVersion}
                  onChange={(e) => setBaseVersion(e.target.value)}
                  className="tabular-nums"
                />
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mcp-message">message (optional)</Label>
              <Input
                id="mcp-message"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="Updated via MCP"
              />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mcp-markdown">
              {tool === 'create_skill' || tool === 'update_skill' ? 'skillMd' : 'content'}
            </Label>
            <Textarea
              id="mcp-markdown"
              rows={7}
              value={markdown}
              onChange={(e) => setMarkdown(e.target.value)}
              className="font-mono text-xs leading-relaxed"
            />
          </div>
        </div>
      )}

      {tool === 'create_folder' && (
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mcp-folder-slug">slug</Label>
            <Input
              id="mcp-folder-slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              className="font-mono text-xs"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mcp-folder-name">name</Label>
            <Input
              id="mcp-folder-name"
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mcp-folder-desc">description</Label>
            <Input
              id="mcp-folder-desc"
              value={folderDesc}
              onChange={(e) => setFolderDesc(e.target.value)}
            />
          </div>
        </div>
      )}

      {tool === 'terminal_exec' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mcp-session-id">sessionId</Label>
            <Input
              id="mcp-session-id"
              value={sessionId}
              onChange={(e) => setSessionId(e.target.value)}
              placeholder="term_..."
              className="font-mono text-xs"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mcp-shell-cmd">command</Label>
            <Input
              id="mcp-shell-cmd"
              value={shellCommand}
              onChange={(e) => setShellCommand(e.target.value)}
              className="font-mono text-xs"
            />
          </div>
        </div>
      )}

      {tool === 'browser_open' && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mcp-browser-url">url</Label>
          <Input
            id="mcp-browser-url"
            value={targetUrl}
            onChange={(e) => setTargetUrl(e.target.value)}
            placeholder="http://localhost:3000"
            className="font-mono text-xs"
          />
        </div>
      )}

      {tool === 'get_plugin' && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mcp-plugin-slug">slug</Label>
          <Input
            id="mcp-plugin-slug"
            value={slug}
            onChange={(e) => setSlug(e.target.value)}
            placeholder="workspace-git"
            className="font-mono text-xs"
          />
        </div>
      )}

      {tool === 'call_plugin_tool' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mcp-call-plugin-slug">pluginSlug</Label>
            <Input
              id="mcp-call-plugin-slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="workspace-git"
              className="font-mono text-xs"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mcp-call-plugin-tool">toolName</Label>
            <Input
              id="mcp-call-plugin-tool"
              value={shellCommand}
              onChange={(e) => setShellCommand(e.target.value)}
              placeholder="git_status"
              className="font-mono text-xs"
            />
          </div>
        </div>
      )}

      {showJson && (
        <pre className="max-h-56 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs leading-relaxed">
          <code>{JSON.stringify(rpcPayload, null, 2)}</code>
        </pre>
      )}

      <div className="flex flex-col gap-1.5 border-t pt-4">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-foreground">{t.responseLabel}</span>
          {result && (
            <span className="flex items-center gap-2 font-mono tabular-nums">
              <span className={result.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive'}>
                {result.ok ? t.okBadge : t.errorBadge}
              </span>
              <span className="text-muted-foreground">·</span>
              <span className="text-muted-foreground">{t.ms(result.ms)}</span>
            </span>
          )}
        </div>
        {result ? (
          <pre className="max-h-80 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
            <code>{result.body}</code>
          </pre>
        ) : (
          <p className="rounded-md border border-dashed px-3 py-4 text-xs text-muted-foreground">
            {t.emptyResponse}
          </p>
        )}
      </div>
    </section>
  );
}
