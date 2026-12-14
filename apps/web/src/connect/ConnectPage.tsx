import { CopyIcon } from 'lucide-react';
import { CopyField } from '@/components/CopyField.tsx';
import { Button } from '@/components/ui/button';
import { notify } from '@/lib/notify.ts';
import { strings } from '@/strings.ts';
import { LibraryBackupSection } from './LibraryBackupSection.tsx';
import { McpPlayground } from './McpPlayground.tsx';

/**
 * `/connect`: localhost MCP connection instructions, interactive MCP Playground,
 * local library backup/restore, and MCP tool reference.
 */
export function ConnectPage() {
  const mcpUrl = `${window.location.origin}/mcp`;
  const claudeCommand = `claude mcp add --transport http skills ${mcpUrl}`;
  const mcpJson = JSON.stringify(
    {
      mcpServers: {
        skills: {
          type: 'http',
          url: mcpUrl,
        },
      },
    },
    null,
    2,
  );

  async function copyConfig() {
    try {
      await navigator.clipboard.writeText(mcpJson);
      notify.success(strings.copy.copied);
    } catch {
      notify.error(strings.copy.failed);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <header className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold tracking-tight">{strings.connect.title}</h1>
        <p className="text-sm text-muted-foreground">{strings.connect.hint}</p>
      </header>

      <section className="flex flex-col gap-4 rounded-lg border bg-card p-5">
        <CopyField label={strings.connect.endpointLabel} value={mcpUrl} />
        <CopyField label={strings.connect.claudeCommandLabel} value={claudeCommand} />
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-medium">{strings.connect.configLabel}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void copyConfig()}>
              <CopyIcon aria-hidden />
              {strings.connect.copyConfig}
            </Button>
          </div>
          <pre className="overflow-x-auto rounded-md border bg-muted/40 p-3 font-mono text-xs leading-relaxed">
            <code>{mcpJson}</code>
          </pre>
        </div>
      </section>

      <McpPlayground />

      <LibraryBackupSection />

      <section className="flex flex-col gap-2.5">
        <h2 className="text-sm font-semibold">{strings.connect.toolsHeading}</h2>
        <dl className="divide-y rounded-lg border bg-card">
          {strings.connect.tools.map((tool) => (
            <div
              key={tool.name}
              className="grid gap-1 px-4 py-3 sm:grid-cols-[13rem_minmax(0,1fr)] sm:items-baseline sm:gap-4"
            >
              <dt className="flex items-baseline gap-2 font-mono text-xs font-medium text-foreground">
                <span>{tool.name}</span>
                <span className="text-muted-foreground">· {tool.mode}</span>
              </dt>
              <dd className="text-sm text-muted-foreground">{tool.description}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
