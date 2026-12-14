import type {
  AgentProfile,
  BrowserActionType,
  BrowserSessionSummary,
} from '@skills/contracts';
import {
  ArrowLeftIcon,
  CameraIcon,
  GlobeIcon,
  PlayIcon,
  PlusIcon,
  RefreshCwIcon,
  XIcon,
} from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import {
  useBrowserDetail,
  useCaptureBrowserScreenshot,
  useCloseBrowser,
  useNavigateBrowser,
  useOpenBrowser,
  useRunBrowserAction,
} from '@/api/agent-queries.ts';
import { EmptyState } from '@/components/EmptyState.tsx';
import { ErrorAlert } from '@/components/ErrorAlert.tsx';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { notify } from '@/lib/notify.ts';
import { cn } from '@/lib/utils.ts';

interface BrowserPanelProps {
  browserAvailable: boolean;
  profiles: AgentProfile[];
  browsers: BrowserSessionSummary[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

const VIEWPORT_PRESETS = [
  { value: '1280x800', label: '1280 × 800 (Desktop)', width: 1280, height: 800 },
  { value: '1440x900', label: '1440 × 900 (Wide)', width: 1440, height: 900 },
  { value: '390x844', label: '390 × 844 (Mobile)', width: 390, height: 844 },
] as const;

const ACTION_OPTIONS: Array<{ value: BrowserActionType; label: string }> = [
  { value: 'click', label: 'Click element' },
  { value: 'fill', label: 'Fill input' },
  { value: 'type', label: 'Type text' },
  { value: 'press', label: 'Press key' },
  { value: 'scroll', label: 'Scroll page' },
  { value: 'wait', label: 'Wait for selector / delay' },
  { value: 'evaluate', label: 'Evaluate JavaScript' },
];

const ACTION_SET = new Set<string>(ACTION_OPTIONS.map((a) => a.value));

function isActionType(v: string): v is BrowserActionType {
  return ACTION_SET.has(v);
}

export function BrowserPanel({
  browserAvailable,
  profiles,
  browsers,
  selectedId,
  onSelect,
}: BrowserPanelProps) {
  const [newOpen, setNewOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState(() =>
    typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000',
  );
  const [newViewport, setNewViewport] = useState('1280x800');
  const [newProfile, setNewProfile] = useState('');

  const [addressUrl, setAddressUrl] = useState('');
  const [actionType, setActionType] = useState<BrowserActionType>('click');
  const [selector, setSelector] = useState('');
  const [targetText, setTargetText] = useState('');
  const [valueInput, setValueInput] = useState('');
  const [keyInput, setKeyInput] = useState('Enter');
  const [scrollY, setScrollY] = useState('500');
  const [expression, setExpression] = useState('document.title');
  const [evalOutput, setEvalOutput] = useState<string | null>(null);
  const [drawerTab, setDrawerTab] = useState('interact');

  const activeId =
    selectedId && browsers.some((b) => b.id === selectedId) ? selectedId : (browsers[0]?.id ?? null);

  const detail = useBrowserDetail(activeId);
  const openBrowser = useOpenBrowser();
  const navigateBrowser = useNavigateBrowser();
  const runAction = useRunBrowserAction();
  const captureShot = useCaptureBrowserScreenshot();
  const closeBrowser = useCloseBrowser();

  useEffect(() => {
    if (detail.data?.url && detail.data.url !== 'about:blank') {
      setAddressUrl(detail.data.url);
    }
  }, [detail.data?.id, detail.data?.url]);

  async function onCreateBrowser(e: FormEvent) {
    e.preventDefault();
    const preset = VIEWPORT_PRESETS.find((p) => p.value === newViewport) ?? VIEWPORT_PRESETS[0];
    try {
      const created = await openBrowser.mutateAsync({
        ...(newName.trim() ? { name: newName.trim() } : {}),
        ...(newUrl.trim() ? { url: newUrl.trim() } : {}),
        ...(newProfile ? { profileSlug: newProfile } : {}),
        viewport: { width: preset.width, height: preset.height },
      });
      setNewOpen(false);
      setNewName('');
      onSelect(created.id);
      notify.success(`Browser “${created.name}” launched`);
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Could not launch browser');
    }
  }

  async function onNavigate(e: FormEvent) {
    e.preventDefault();
    if (!activeId || !addressUrl.trim()) return;
    try {
      await navigateBrowser.mutateAsync({
        id: activeId,
        body: { url: addressUrl.trim(), waitUntil: 'domcontentloaded' },
      });
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Navigation failed');
    }
  }

  async function onRunAction(e: FormEvent) {
    e.preventDefault();
    if (!activeId) return;
    setEvalOutput(null);
    try {
      const res = await runAction.mutateAsync({
        id: activeId,
        body: {
          action: actionType,
          ...(selector.trim() ? { selector: selector.trim() } : {}),
          ...(targetText.trim() ? { text: targetText.trim() } : {}),
          ...(valueInput ? { value: valueInput } : {}),
          ...(actionType === 'press' && keyInput.trim() ? { key: keyInput.trim() } : {}),
          ...(actionType === 'scroll' ? { deltaY: Number.parseInt(scrollY, 10) || 500 } : {}),
          ...(actionType === 'evaluate' && expression.trim()
            ? { expression: expression.trim() }
            : {}),
        },
      });
      if (res.result !== undefined) {
        setEvalOutput(
          typeof res.result === 'string' ? res.result : JSON.stringify(res.result, null, 2),
        );
      }
      notify.success(`Action “${actionType}” completed`);
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Browser action failed');
    }
  }

  async function onClose(id: string) {
    try {
      await closeBrowser.mutateAsync(id);
      if (activeId === id) onSelect(null);
      notify.success('Browser session closed');
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Could not close browser');
    }
  }

  const profileOptions = [
    { value: '', label: 'None' },
    ...profiles.map((p) => ({ value: p.slug, label: p.name })),
  ];

  const busy =
    navigateBrowser.isPending ||
    runAction.isPending ||
    captureShot.isPending ||
    detail.data?.status === 'busy';

  return (
    <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
      {/* Left rail: Active browser sessions */}
      <aside className="flex flex-col gap-3 rounded-lg border bg-card p-3.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Browser sessions</h2>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs whitespace-nowrap"
            disabled={!browserAvailable}
            onClick={() => setNewOpen(true)}
          >
            <PlusIcon aria-hidden className="size-3.5" />
            New browser
          </Button>
        </div>
        {!browserAvailable && (
          <p className="rounded-md border border-dashed p-2.5 text-xs text-muted-foreground">
            Chromium binary was not detected. Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH to enable
            browser automation.
          </p>
        )}
        {browsers.length === 0 ? (
          <p className="px-1 py-2 text-xs text-muted-foreground">
            No active browsers. Launch one here or let an agent call browser_open.
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {browsers.map((b) => {
              const isSelected = activeId === b.id;
              return (
                <li key={b.id} className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onSelect(b.id)}
                    className={cn(
                      'flex min-w-0 flex-1 flex-col gap-0.5 rounded-md px-2.5 py-2 text-left transition-colors',
                      isSelected ? 'bg-secondary text-secondary-foreground' : 'hover:bg-muted/60',
                    )}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium">{b.name}</span>
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                        {b.viewport.width}×{b.viewport.height}
                      </span>
                    </span>
                    <span className="truncate font-mono text-xs text-muted-foreground">
                      {b.url}
                    </span>
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      {b.actionCount} actions · {b.errorCount} errors
                    </span>
                  </button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-7 shrink-0 opacity-70 hover:opacity-100"
                    aria-label={`Close ${b.name}`}
                    onClick={() => void onClose(b.id)}
                  >
                    <XIcon aria-hidden className="size-3.5" />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </aside>

      {/* Main Browser Viewport + Inspector */}
      <section className="flex min-w-0 flex-col rounded-lg border bg-card">
        {activeId === null ? (
          <div className="flex flex-1 items-center justify-center p-8">
            <EmptyState
              icon={GlobeIcon}
              title="No browser session open"
              description="Launch an isolated headless Chromium session to test localhost apps, click UI elements, inspect console errors, and capture live screenshots."
              action={
                <Button
                  type="button"
                  disabled={!browserAvailable}
                  onClick={() => setNewOpen(true)}
                >
                  <PlusIcon aria-hidden />
                  Launch browser
                </Button>
              }
            />
          </div>
        ) : detail.isError ? (
          <div className="p-4">
            <ErrorAlert error={detail.error} />
          </div>
        ) : (
          <div className="flex flex-col">
            {/* Address & controls bar */}
            <form
              onSubmit={(e) => void onNavigate(e)}
              className="flex flex-wrap items-center gap-2 border-b p-3"
            >
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-8"
                aria-label="Back"
                disabled={busy}
                onClick={() =>
                  void runAction.mutateAsync({ id: activeId, body: { action: 'back' } })
                }
              >
                <ArrowLeftIcon aria-hidden className="size-4" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-8"
                aria-label="Reload"
                disabled={busy}
                onClick={() =>
                  void runAction.mutateAsync({ id: activeId, body: { action: 'reload' } })
                }
              >
                <RefreshCwIcon aria-hidden className={cn('size-4', busy && 'animate-spin')} />
              </Button>
              <Input
                type="url"
                aria-label="Browser URL"
                placeholder="http://localhost:3000"
                className="min-w-[200px] flex-1 font-mono text-xs"
                value={addressUrl}
                onChange={(e) => setAddressUrl(e.target.value)}
              />
              <Button type="submit" size="sm" disabled={busy || !addressUrl.trim()}>
                Go
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void captureShot.mutateAsync({ id: activeId })}
              >
                <CameraIcon aria-hidden className="size-3.5" />
                Capture
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={closeBrowser.isPending}
                onClick={() => void onClose(activeId)}
              >
                <XIcon aria-hidden className="size-3.5" />
                Close
              </Button>
            </form>

            {/* Page meta strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/20 px-4 py-2 text-xs text-muted-foreground">
              <span className="truncate font-medium text-foreground">
                {detail.data?.title || 'Untitled page'}
              </span>
              <span className="font-mono tabular-nums">
                {detail.data
                  ? `${detail.data.id} · ${detail.data.viewport.width}×${detail.data.viewport.height} · frame #${detail.data.screenshotSeq}`
                  : ''}
              </span>
            </div>

            {/* Live Screenshot Viewport */}
            <div className="flex min-h-[340px] items-center justify-center bg-zinc-950/95 p-4">
              {detail.data?.lastScreenshotBase64 ? (
                <img
                  src={`data:image/png;base64,${detail.data.lastScreenshotBase64}`}
                  alt={detail.data.title || detail.data.url}
                  referrerPolicy="no-referrer"
                  className="max-h-[460px] w-auto rounded border border-zinc-800 object-contain shadow-sm"
                />
              ) : (
                <div className="flex flex-col items-center gap-2 py-12 text-center text-xs text-zinc-400">
                  <GlobeIcon aria-hidden className="size-6 opacity-60" />
                  <span>Navigate to a URL or click Capture to render the live viewport.</span>
                </div>
              )}
            </div>

            {/* Inspector & Action Tabs */}
            <div className="border-t p-4">
              <Tabs value={drawerTab} onValueChange={(v) => typeof v === 'string' && setDrawerTab(v)}>
                <TabsList>
                  <TabsTrigger value="interact">Interact</TabsTrigger>
                  <TabsTrigger value="elements">
                    Elements ({detail.data?.elements.length ?? 0})
                  </TabsTrigger>
                  <TabsTrigger value="console">
                    Console ({detail.data?.consoleLogs.length ?? 0})
                  </TabsTrigger>
                  <TabsTrigger value="actions">
                    Action log ({detail.data?.actionHistory.length ?? 0})
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="interact" className="mt-3">
                  <form onSubmit={(e) => void onRunAction(e)} className="flex flex-col gap-3">
                    <div className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)_auto] sm:items-end">
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="brw-action">Action</Label>
                        <Select
                          items={ACTION_OPTIONS}
                          value={actionType}
                          onValueChange={(v) => {
                            if (typeof v === 'string' && isActionType(v)) setActionType(v);
                          }}
                        >
                          <SelectTrigger id="brw-action">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {ACTION_OPTIONS.map((opt) => (
                              <SelectItem key={opt.value} value={opt.value}>
                                {opt.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      {(actionType === 'click' ||
                        actionType === 'fill' ||
                        actionType === 'type' ||
                        actionType === 'wait' ||
                        actionType === 'press') && (
                        <div className="flex flex-col gap-1.5">
                          <Label htmlFor="brw-selector">
                            CSS selector{actionType === 'click' || actionType === 'press' ? ' (optional)' : ''}
                          </Label>
                          <Input
                            id="brw-selector"
                            value={selector}
                            onChange={(e) => setSelector(e.target.value)}
                            placeholder="e.g. button[type='submit'], #search"
                            className="font-mono text-xs"
                          />
                        </div>
                      )}

                      {actionType === 'scroll' && (
                        <div className="flex flex-col gap-1.5">
                          <Label htmlFor="brw-scroll">Scroll delta Y (px)</Label>
                          <Input
                            id="brw-scroll"
                            type="number"
                            value={scrollY}
                            onChange={(e) => setScrollY(e.target.value)}
                            className="font-mono text-xs tabular-nums"
                          />
                        </div>
                      )}

                      {actionType === 'evaluate' && (
                        <div className="flex flex-col gap-1.5">
                          <Label htmlFor="brw-eval">JavaScript expression</Label>
                          <Input
                            id="brw-eval"
                            value={expression}
                            onChange={(e) => setExpression(e.target.value)}
                            className="font-mono text-xs"
                          />
                        </div>
                      )}

                      <Button type="submit" size="sm" disabled={busy}>
                        <PlayIcon aria-hidden className="size-3.5" />
                        Run action
                      </Button>
                    </div>

                    {actionType === 'click' && (
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="brw-text">Or click by visible text</Label>
                        <Input
                          id="brw-text"
                          value={targetText}
                          onChange={(e) => setTargetText(e.target.value)}
                          placeholder="e.g. New skill"
                        />
                      </div>
                    )}

                    {(actionType === 'fill' || actionType === 'type') && (
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="brw-value">Text value</Label>
                        <Input
                          id="brw-value"
                          value={valueInput}
                          onChange={(e) => setValueInput(e.target.value)}
                          placeholder="Text to enter"
                        />
                      </div>
                    )}

                    {actionType === 'press' && (
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="brw-key">Key name</Label>
                        <Input
                          id="brw-key"
                          value={keyInput}
                          onChange={(e) => setKeyInput(e.target.value)}
                          placeholder="Enter, Tab, Escape"
                          className="font-mono text-xs"
                        />
                      </div>
                    )}

                    {evalOutput !== null && (
                      <pre className="max-h-40 overflow-auto rounded-md border bg-muted/40 p-3 font-mono text-xs">
                        {evalOutput}
                      </pre>
                    )}
                  </form>
                </TabsContent>

                <TabsContent value="elements" className="mt-3">
                  {!detail.data || detail.data.elements.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No interactive elements extracted on this page.
                    </p>
                  ) : (
                    <div className="max-h-60 overflow-auto rounded-md border">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b bg-muted/40 text-muted-foreground">
                          <tr>
                            <th className="px-3 py-2 font-medium">Tag</th>
                            <th className="px-3 py-2 font-medium">Text / Label</th>
                            <th className="px-3 py-2 font-medium">Selector</th>
                            <th className="px-3 py-2 text-right font-medium">Use</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {detail.data.elements.map((el, idx) => (
                            <tr key={`${el.selector}-${idx}`} className="hover:bg-muted/30">
                              <td className="px-3 py-1.5 font-mono text-muted-foreground">
                                {el.tag}
                              </td>
                              <td className="max-w-[220px] truncate px-3 py-1.5">
                                {el.text || el.href || '—'}
                              </td>
                              <td className="max-w-[240px] truncate px-3 py-1.5 font-mono text-muted-foreground">
                                {el.selector}
                              </td>
                              <td className="px-3 py-1.5 text-right">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="h-6 px-2 text-xs"
                                  onClick={() => {
                                    setSelector(el.selector);
                                    setActionType(el.tag === 'input' || el.tag === 'textarea' ? 'fill' : 'click');
                                    setDrawerTab('interact');
                                  }}
                                >
                                  Target
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="console" className="mt-3">
                  <div className="flex flex-col gap-3">
                    {detail.data && detail.data.pageErrors.length > 0 && (
                      <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3">
                        <p className="mb-1 text-xs font-semibold text-destructive">
                          Uncaught page errors ({detail.data.pageErrors.length})
                        </p>
                        <ul className="flex flex-col gap-1 font-mono text-xs text-destructive">
                          {detail.data.pageErrors.map((errMsg, idx) => (
                            <li key={idx} className="break-words">
                              {errMsg}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {!detail.data || detail.data.consoleLogs.length === 0 ? (
                      <p className="text-xs text-muted-foreground">No console messages captured yet.</p>
                    ) : (
                      <div className="max-h-60 overflow-auto rounded-md border bg-zinc-950 p-3 font-mono text-xs text-zinc-200">
                        {detail.data.consoleLogs.map((entry) => (
                          <div key={entry.id} className="flex gap-3 py-0.5">
                            <span className="shrink-0 text-zinc-500 tabular-nums">
                              {entry.timestamp.slice(11, 19)}
                            </span>
                            <span
                              className={cn(
                                'w-12 shrink-0',
                                entry.level === 'error'
                                  ? 'text-red-400'
                                  : entry.level === 'warning'
                                    ? 'text-amber-400'
                                    : 'text-zinc-400',
                              )}
                            >
                              {entry.level}
                            </span>
                            <span className="min-w-0 break-words">{entry.text}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </TabsContent>

                <TabsContent value="actions" className="mt-3">
                  {!detail.data || detail.data.actionHistory.length === 0 ? (
                    <p className="text-xs text-muted-foreground">No browser actions recorded yet.</p>
                  ) : (
                    <ul className="flex max-h-60 flex-col divide-y overflow-auto rounded-md border text-xs">
                      {detail.data.actionHistory.toReversed().map((act) => (
                        <li
                          key={act.id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                        >
                          <span className="flex min-w-0 items-center gap-2 font-mono">
                            <span
                              className={
                                act.ok
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-destructive'
                              }
                            >
                              {act.ok ? 'OK' : 'FAIL'}
                            </span>
                            <span className="font-semibold text-foreground">{act.action}</span>
                            <span className="truncate text-muted-foreground">{act.target}</span>
                          </span>
                          <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
                            {act.durationMs} ms · {act.timestamp.slice(11, 19)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </TabsContent>
              </Tabs>
            </div>
          </div>
        )}
      </section>

      {/* New Browser Dialog */}
      <Dialog open={newOpen} onOpenChange={setNewOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Launch browser session</DialogTitle>
            <DialogDescription>
              Start an isolated headless Chromium context to inspect and automate web pages.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void onCreateBrowser(e)} className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="new-brw-name">Name (optional)</Label>
              <Input
                id="new-brw-name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Local App Preview"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="new-brw-url">Initial URL (optional)</Label>
              <Input
                id="new-brw-url"
                type="url"
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
                placeholder="http://localhost:3000"
                className="font-mono text-xs"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="new-brw-vp">Viewport</Label>
                <Select
                  items={VIEWPORT_PRESETS.map((p) => ({ value: p.value, label: p.label }))}
                  value={newViewport}
                  onValueChange={(v) => {
                    if (typeof v === 'string') setNewViewport(v);
                  }}
                >
                  <SelectTrigger id="new-brw-vp">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {VIEWPORT_PRESETS.map((p) => (
                      <SelectItem key={p.value} value={p.value}>
                        {p.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="new-brw-profile">Agent profile (optional)</Label>
                <Select
                  items={profileOptions}
                  value={newProfile}
                  onValueChange={(v) => {
                    if (typeof v === 'string') setNewProfile(v);
                  }}
                >
                  <SelectTrigger id="new-brw-profile">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {profileOptions.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setNewOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={openBrowser.isPending}>
                {openBrowser.isPending ? 'Launching…' : 'Launch browser'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
