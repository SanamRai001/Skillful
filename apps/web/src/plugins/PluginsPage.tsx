import type { PluginKind } from '@skills/contracts';
import {
  DownloadIcon,
  LayersIcon,
  PlusIcon,
  PuzzleIcon,
  SearchIcon,
  Share2Icon,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { usePluginEvents, usePluginsHub, useTogglePlugin } from '@/api/plugin-queries.ts';
import { ErrorAlert } from '@/components/ErrorAlert.tsx';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { notify } from '@/lib/notify.ts';
import { strings } from '@/strings.ts';
import { ExportPanel } from './ExportPanel.tsx';
import { CreatePluginDialog, ImportPluginDialog } from './PluginDialogs.tsx';
import { PluginInspector } from './PluginInspector.tsx';
import { TemplatesPanel } from './TemplatesPanel.tsx';

type PluginTab = 'installed' | 'templates' | 'export';
type KindFilter = 'all' | PluginKind;

function parseTab(raw: string | null): PluginTab {
  if (raw === 'templates' || raw === 'export') return raw;
  return 'installed';
}

function kindShort(kind: PluginKind): string {
  if (kind === 'mcp-server') return 'MCP';
  if (kind === 'custom-tools') return 'Custom';
  return 'Bundle';
}

/** `/plugins`: Localhost Plugins Hub & Unified MCP Gateway. */
export function PluginsPage() {
  const [params, setParams] = useSearchParams();
  const tab = parseTab(params.get('tab'));
  const hub = usePluginsHub();
  const streamState = usePluginEvents(true);
  const toggleMutation = useTogglePlugin();

  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  function setTab(next: PluginTab) {
    setParams(
      (prev) => {
        const copy = new URLSearchParams(prev);
        if (next === 'installed') copy.delete('tab');
        else copy.set('tab', next);
        return copy;
      },
      { replace: true },
    );
  }

  const plugins = hub.data?.plugins ?? [];
  const filteredPlugins = useMemo(() => {
    const q = query.trim().toLowerCase();
    return plugins.filter((p) => {
      if (kindFilter !== 'all' && p.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [plugins, query, kindFilter]);

  const activePlugin = useMemo(() => {
    if (selectedSlug) {
      const exact = plugins.find((p) => p.slug === selectedSlug);
      if (exact) return exact;
    }
    return filteredPlugins[0] ?? plugins[0] ?? null;
  }, [plugins, filteredPlugins, selectedSlug]);

  const enabledCount = plugins.filter((p) => p.enabled).length;
  const federatedToolCount = plugins
    .filter((p) => p.enabled)
    .reduce((acc, p) => acc + p.discoveredTools.length, 0);
  const installedSlugs = useMemo(() => new Set(plugins.map((p) => p.slug)), [plugins]);

  async function onQuickToggle(slug: string, enabled: boolean) {
    try {
      await toggleMutation.mutateAsync({ slug, enabled });
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Could not update plugin');
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">{strings.plugins.title}</h1>
          <p className="text-sm text-muted-foreground">{strings.plugins.hint}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {hub.data && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-muted-foreground tabular-nums">
              <span
                className={
                  streamState === 'live'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }
              >
                {streamState === 'live' ? 'Live' : 'Connecting'}
              </span>
              <span aria-hidden>·</span>
              <span>
                {enabledCount}/{plugins.length} enabled
              </span>
              <span aria-hidden>·</span>
              <span>{federatedToolCount} MCP tools</span>
            </div>
          )}

          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setImportOpen(true)}>
              <DownloadIcon className="size-3.5" aria-hidden />
              Import
            </Button>
            <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
              <PlusIcon className="size-3.5" aria-hidden />
              New Plugin
            </Button>
          </div>
        </div>
      </div>

      {hub.isError && <ErrorAlert error={hub.error} />}

      {hub.isPending ? (
        <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
          <Skeleton className="h-[480px] rounded-lg" />
          <Skeleton className="h-[480px] rounded-lg" />
        </div>
      ) : (
        <Tabs value={tab} onValueChange={(v) => setTab(parseTab(v))}>
          <TabsList>
            <TabsTrigger value="installed">
              <PuzzleIcon className="size-3.5" aria-hidden />
              Installed ({plugins.length})
            </TabsTrigger>
            <TabsTrigger value="templates">
              <LayersIcon className="size-3.5" aria-hidden />
              Templates ({hub.data?.templates.length ?? 0})
            </TabsTrigger>
            <TabsTrigger value="export">
              <Share2Icon className="size-3.5" aria-hidden />
              Gateway & Export
            </TabsTrigger>
          </TabsList>

          <TabsContent value="installed" className="mt-4">
            {plugins.length === 0 ? (
              <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed p-6">
                <h2 className="text-base font-semibold">No plugins installed yet</h2>
                <p className="max-w-lg text-sm text-muted-foreground">
                  Install a curated template, import an existing .mcp.json or GitHub plugin
                  repository, or build a custom CLI/HTTP tool plugin.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" onClick={() => setTab('templates')}>
                    Browse templates
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setImportOpen(true)}
                  >
                    Import manifest or GitHub
                  </Button>
                </div>
              </div>
            ) : (
              <div className="grid items-start gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
                <aside className="flex flex-col gap-3 rounded-lg border bg-card p-3">
                  <div className="relative">
                    <SearchIcon
                      className="pointer-events-none absolute top-2.5 left-2.5 size-3.5 text-muted-foreground"
                      aria-hidden
                    />
                    <Input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Filter plugins…"
                      aria-label="Filter plugins"
                      className="h-8 pl-8 text-xs"
                    />
                  </div>

                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        ['all', 'All'],
                        ['mcp-server', 'MCP'],
                        ['custom-tools', 'Custom'],
                        ['bundle', 'Bundles'],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setKindFilter(value)}
                        className={`rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                          kindFilter === value
                            ? 'bg-secondary text-secondary-foreground'
                            : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-col gap-1">
                    {filteredPlugins.length === 0 ? (
                      <p className="px-2 py-4 text-xs text-muted-foreground">
                        No plugins match your filter.
                      </p>
                    ) : (
                      filteredPlugins.map((plugin) => {
                        const selected = activePlugin?.slug === plugin.slug;
                        return (
                          <div
                            key={plugin.slug}
                            className={`flex items-start gap-2 rounded-md px-2.5 py-2 transition-colors ${
                              selected ? 'bg-secondary' : 'hover:bg-muted/60'
                            }`}
                          >
                            <Checkbox
                              className="mt-0.5"
                              checked={plugin.enabled}
                              aria-label={`Toggle ${plugin.name}`}
                              onCheckedChange={(checked) =>
                                void onQuickToggle(plugin.slug, checked)
                              }
                            />
                            <button
                              type="button"
                              onClick={() => setSelectedSlug(plugin.slug)}
                              className="flex min-w-0 flex-1 flex-col items-start text-left"
                            >
                              <span className="w-full truncate text-xs font-medium">
                                {plugin.name}
                              </span>
                              <span className="flex flex-wrap items-center gap-x-1.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                                <span>{kindShort(plugin.kind)}</span>
                                <span aria-hidden>·</span>
                                <span>{plugin.discoveredTools.length} tools</span>
                                {!plugin.enabled && (
                                  <>
                                    <span aria-hidden>·</span>
                                    <span>off</span>
                                  </>
                                )}
                              </span>
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </aside>

                {activePlugin ? (
                  <PluginInspector
                    plugin={activePlugin}
                    onDeleted={() => setSelectedSlug(null)}
                  />
                ) : null}
              </div>
            )}
          </TabsContent>

          <TabsContent value="templates" className="mt-4">
            <TemplatesPanel
              templates={hub.data?.templates ?? []}
              installedSlugs={installedSlugs}
              onInstalled={(slug) => {
                setSelectedSlug(slug);
                setTab('installed');
              }}
            />
          </TabsContent>

          <TabsContent value="export" className="mt-4">
            <ExportPanel />
          </TabsContent>
        </Tabs>
      )}

      <CreatePluginDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(slug) => {
          setSelectedSlug(slug);
          setTab('installed');
        }}
      />

      <ImportPluginDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={(firstSlug) => {
          if (firstSlug) setSelectedSlug(firstSlug);
          setTab('installed');
        }}
      />
    </div>
  );
}
