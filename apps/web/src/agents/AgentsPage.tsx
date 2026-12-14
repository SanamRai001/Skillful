import type { AgentProfile } from '@skills/contracts';
import { GlobeIcon, SlidersHorizontalIcon, TerminalIcon } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  useAgentEvents,
  useAgentsWorkspace,
  useCreateTerminal,
  useOpenBrowser,
} from '@/api/agent-queries.ts';
import { ErrorAlert } from '@/components/ErrorAlert.tsx';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { notify } from '@/lib/notify.ts';
import { strings } from '@/strings.ts';
import { BrowserPanel } from './BrowserPanel.tsx';
import { ProfilesPanel } from './ProfilesPanel.tsx';
import { TerminalsPanel } from './TerminalsPanel.tsx';

type AgentTab = 'terminals' | 'browser' | 'profiles';

function parseTab(raw: string | null): AgentTab {
  if (raw === 'browser' || raw === 'profiles') return raw;
  return 'terminals';
}

/** `/agents`: Localhost Agents Workbench (Terminals & Background Processes, Browser Automation, Profiles). */
export function AgentsPage() {
  const [params, setParams] = useSearchParams();
  const tab = parseTab(params.get('tab'));
  const workspace = useAgentsWorkspace();
  const streamState = useAgentEvents(true);
  const createTerminal = useCreateTerminal();
  const openBrowser = useOpenBrowser();

  const [terminalSelection, setTerminalSelection] = useState<
    { kind: 'terminal'; id: string } | { kind: 'process'; id: string } | null
  >(null);
  const [browserSelection, setBrowserSelection] = useState<string | null>(null);

  function setTab(next: AgentTab) {
    setParams(
      (prev) => {
        const copy = new URLSearchParams(prev);
        if (next === 'terminals') copy.delete('tab');
        else copy.set('tab', next);
        return copy;
      },
      { replace: true },
    );
  }

  async function onLaunchProfile(profile: AgentProfile) {
    try {
      if (profile.capabilities.terminal) {
        const term = await createTerminal.mutateAsync({
          name: `${profile.name} Shell`,
          cwd: profile.workspacePath,
          profileSlug: profile.slug,
        });
        setTerminalSelection({ kind: 'terminal', id: term.id });
      }
      if (profile.capabilities.browser && workspace.data?.browserAvailable) {
        const brw = await openBrowser.mutateAsync({
          name: `${profile.name} Browser`,
          url: typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000',
          profileSlug: profile.slug,
        });
        setBrowserSelection(brw.id);
      }
      setTab(profile.capabilities.terminal ? 'terminals' : 'browser');
      notify.success(`Launched workspace for “${profile.name}”`);
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Could not launch agent workspace');
    }
  }

  const runningProcesses =
    workspace.data?.processes.filter((p) => p.status === 'running').length ?? 0;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">{strings.agents.title}</h1>
          <p className="text-sm text-muted-foreground">{strings.agents.hint}</p>
        </div>
        {workspace.data && (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-xs text-muted-foreground tabular-nums">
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
            <span>{workspace.data.terminals.length} shells</span>
            <span aria-hidden>·</span>
            <span>{runningProcesses} running</span>
            <span aria-hidden>·</span>
            <span>{workspace.data.browsers.length} browsers</span>
          </div>
        )}
      </div>

      {workspace.isError ? (
        <ErrorAlert error={workspace.error} />
      ) : workspace.data === undefined ? (
        <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]" aria-busy="true">
          <Skeleton className="h-[480px] w-full" />
          <Skeleton className="h-[480px] w-full" />
        </div>
      ) : (
        <Tabs
          value={tab}
          onValueChange={(v) => {
            if (v === 'terminals' || v === 'browser' || v === 'profiles') setTab(v);
          }}
        >
          <TabsList>
            <TabsTrigger value="terminals" className="gap-1.5">
              <TerminalIcon aria-hidden className="size-3.5" />
              Terminals ({workspace.data.terminals.length + workspace.data.processes.length})
            </TabsTrigger>
            <TabsTrigger value="browser" className="gap-1.5">
              <GlobeIcon aria-hidden className="size-3.5" />
              Browser ({workspace.data.browsers.length})
            </TabsTrigger>
            <TabsTrigger value="profiles" className="gap-1.5">
              <SlidersHorizontalIcon aria-hidden className="size-3.5" />
              Profiles ({workspace.data.profiles.length})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="terminals" className="mt-4">
            <TerminalsPanel
              profiles={workspace.data.profiles}
              terminals={workspace.data.terminals}
              processes={workspace.data.processes}
              selected={terminalSelection}
              onSelect={setTerminalSelection}
            />
          </TabsContent>

          <TabsContent value="browser" className="mt-4">
            <BrowserPanel
              browserAvailable={workspace.data.browserAvailable}
              profiles={workspace.data.profiles}
              browsers={workspace.data.browsers}
              selectedId={browserSelection}
              onSelect={setBrowserSelection}
            />
          </TabsContent>

          <TabsContent value="profiles" className="mt-4">
            <ProfilesPanel profiles={workspace.data.profiles} onLaunchProfile={onLaunchProfile} />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
