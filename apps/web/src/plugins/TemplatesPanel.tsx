import type { PluginEnvVarInput, PluginTemplate } from '@skills/contracts';
import { CheckIcon, DownloadIcon } from 'lucide-react';
import { useState } from 'react';
import { useInstallTemplate } from '@/api/plugin-queries.ts';
import { Button } from '@/components/ui/button';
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
import { notify } from '@/lib/notify.ts';

const CATEGORIES = ['All', 'Local Workspace', 'MCP Servers', 'Agent Bundles'] as const;

export function TemplatesPanel({
  templates,
  installedSlugs,
  onInstalled,
}: {
  templates: PluginTemplate[];
  installedSlugs: Set<string>;
  onInstalled: (slug: string) => void;
}) {
  const installMutation = useInstallTemplate();
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>('All');
  const [configuring, setConfiguring] = useState<PluginTemplate | null>(null);
  const [slugInput, setSlugInput] = useState('');
  const [envValues, setEnvValues] = useState<Record<string, string>>({});

  const filtered =
    category === 'All' ? templates : templates.filter((t) => t.category === category);

  function openInstallModal(template: PluginTemplate) {
    setConfiguring(template);
    setSlugInput(
      installedSlugs.has(template.slug) ? `${template.slug}-2` : template.slug,
    );
    const defaults: Record<string, string> = {};
    for (const hint of template.envHints) {
      defaults[hint.key] = hint.defaultValue ?? '';
    }
    setEnvValues(defaults);
  }

  async function onConfirmInstall() {
    if (!configuring) return;
    const env: PluginEnvVarInput[] = configuring.envHints.map((hint) => ({
      key: hint.key,
      value: envValues[hint.key] ?? '',
      description: hint.description,
      isSecret: hint.isSecret,
    }));
    try {
      const installed = await installMutation.mutateAsync({
        id: configuring.id,
        body: {
          slug: slugInput.trim() || configuring.slug,
          enabled: true,
          env,
        },
      });
      notify.success(`Installed “${installed.name}”`);
      setConfiguring(null);
      onInstalled(installed.slug);
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Could not install template');
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {CATEGORIES.map((cat) => (
          <Button
            key={cat}
            type="button"
            variant={category === cat ? 'secondary' : 'ghost'}
            size="sm"
            onClick={() => setCategory(cat)}
          >
            {cat}
          </Button>
        ))}
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {filtered.map((template) => {
          const alreadyInstalled = installedSlugs.has(template.slug);
          return (
            <div
              key={template.id}
              className="flex flex-col justify-between gap-3 rounded-lg border bg-card p-4"
            >
              <div className="flex flex-col gap-1.5">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-sm font-semibold">{template.name}</h3>
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">
                    {template.category}
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {template.description}
                </p>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-muted-foreground">
                  <span>{template.slug}</span>
                  <span aria-hidden>·</span>
                  <span>
                    {template.kind === 'mcp-server'
                      ? `MCP (${template.mcpConfig?.transport ?? 'stdio'})`
                      : template.kind === 'custom-tools'
                        ? `${template.customTools.length} tools`
                        : `${template.bundle?.commands.length ?? 0} commands`}
                  </span>
                  {template.requiresConfig && (
                    <>
                      <span aria-hidden>·</span>
                      <span>Requires credentials</span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between border-t pt-3">
                <span className="text-xs text-muted-foreground">
                  {alreadyInstalled ? 'Installed in hub' : 'Ready to install'}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant={alreadyInstalled ? 'outline' : 'default'}
                  onClick={() => openInstallModal(template)}
                >
                  {alreadyInstalled ? (
                    <>
                      <CheckIcon className="size-3.5" aria-hidden />
                      Install copy
                    </>
                  ) : (
                    <>
                      <DownloadIcon className="size-3.5" aria-hidden />
                      Install
                    </>
                  )}
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      <Dialog open={configuring !== null} onOpenChange={(open) => !open && setConfiguring(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Install {configuring?.name}</DialogTitle>
            <DialogDescription>{configuring?.description}</DialogDescription>
          </DialogHeader>

          {configuring && (
            <div className="flex flex-col gap-3 py-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="tpl-slug">Plugin slug</Label>
                <Input
                  id="tpl-slug"
                  value={slugInput}
                  onChange={(e) => setSlugInput(e.target.value)}
                  className="font-mono text-xs"
                />
              </div>

              {configuring.envHints.map((hint) => (
                <div key={hint.key} className="flex flex-col gap-1.5">
                  <Label htmlFor={`tpl-env-${hint.key}`} className="font-mono text-xs">
                    {hint.key} {hint.isSecret ? '(secret)' : ''}
                  </Label>
                  <Input
                    id={`tpl-env-${hint.key}`}
                    type={hint.isSecret ? 'password' : 'text'}
                    value={envValues[hint.key] ?? ''}
                    onChange={(e) =>
                      setEnvValues((prev) => ({ ...prev, [hint.key]: e.target.value }))
                    }
                    placeholder={hint.description}
                    className="font-mono text-xs"
                  />
                  <p className="text-xs text-muted-foreground">{hint.description}</p>
                </div>
              ))}
            </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfiguring(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              disabled={installMutation.isPending}
              onClick={() => void onConfirmInstall()}
            >
              {installMutation.isPending ? 'Installing…' : 'Install plugin'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
