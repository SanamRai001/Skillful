import { CopyIcon, DownloadIcon } from 'lucide-react';
import { usePluginsExport } from '@/api/plugin-queries.ts';
import { ErrorAlert } from '@/components/ErrorAlert.tsx';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { notify } from '@/lib/notify.ts';

async function copyJson(label: string, value: unknown) {
  try {
    await navigator.clipboard.writeText(JSON.stringify(value, null, 2));
    notify.success(`Copied ${label}`);
  } catch {
    notify.error(`Could not copy ${label}`);
  }
}

function downloadJson(filename: string, value: unknown) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  notify.success(`Downloaded ${filename}`);
}

export function ExportPanel() {
  const query = usePluginsExport();

  if (query.isPending) {
    return <Skeleton className="h-72 w-full rounded-lg" />;
  }

  if (query.isError) {
    return <ErrorAlert error={query.error} />;
  }

  const data = query.data;

  const sections = [
    {
      id: 'gateway',
      label: 'Unified MCP Gateway',
      filename: 'mcp-gateway.json',
      description:
        'Connect Claude Code, Cursor, Codex, or Windsurf once to this single endpoint. Every enabled plugin tool is federated live without editing client configs.',
      value: data.gatewayConfig,
    },
    {
      id: 'standalone',
      label: 'Standalone .mcp.json',
      filename: '.mcp.json',
      description:
        'Portable .mcp.json containing this gateway plus all enabled external MCP servers. Secret env values are safely replaced with ${ENV_VAR} placeholders.',
      value: data.standaloneMcpJson,
    },
    {
      id: 'bundle',
      label: 'Claude Plugin Bundle',
      filename: 'plugin.json',
      description:
        'Consolidated Claude Code plugin.json manifest bundling enabled skills, subagents, slash commands, hooks, and MCP servers.',
      value: data.claudePluginJson,
    },
  ] as const;

  return (
    <div className="flex flex-col gap-4 rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
        <div>
          <h2 className="text-base font-semibold">Client Configuration Export</h2>
          <p className="text-xs text-muted-foreground">
            Gateway endpoint: <code className="font-mono text-foreground">{data.gatewayUrl}</code>
          </p>
        </div>
        <div className="flex items-center gap-2 font-mono text-xs text-muted-foreground tabular-nums">
          <span>{data.enabledCount} enabled</span>
          <span aria-hidden>·</span>
          <span>{data.federatedToolCount} federated tools</span>
        </div>
      </div>

      <Tabs defaultValue="gateway">
        <TabsList variant="line">
          {sections.map((section) => (
            <TabsTrigger key={section.id} value={section.id}>
              {section.label}
            </TabsTrigger>
          ))}
        </TabsList>

        {sections.map((section) => (
          <TabsContent key={section.id} value={section.id} className="mt-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="max-w-2xl text-xs text-muted-foreground">{section.description}</p>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => void copyJson(section.label, section.value)}
                >
                  <CopyIcon className="size-3.5" aria-hidden />
                  Copy JSON
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => downloadJson(section.filename, section.value)}
                >
                  <DownloadIcon className="size-3.5" aria-hidden />
                  Download
                </Button>
              </div>
            </div>
            <pre className="max-h-96 overflow-auto rounded-md border bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-100">
              {JSON.stringify(section.value, null, 2)}
            </pre>
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
