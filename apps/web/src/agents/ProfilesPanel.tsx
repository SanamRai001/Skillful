import type { AgentProfile } from '@skills/contracts';
import { CopyIcon, CpuIcon, PencilIcon, PlayIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import {
  useCreateAgentProfile,
  useDeleteAgentProfile,
  useUpdateAgentProfile,
} from '@/api/agent-queries.ts';
import { useSkills, useSubagents } from '@/api/queries.ts';
import { ConfirmDialog } from '@/components/ConfirmDialog.tsx';
import { EmptyState } from '@/components/EmptyState.tsx';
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
import { Textarea } from '@/components/ui/textarea';
import { notify } from '@/lib/notify.ts';

interface ProfilesPanelProps {
  profiles: AgentProfile[];
  onLaunchProfile: (profile: AgentProfile) => Promise<void>;
}

function buildAgentPrompt(profile: AgentProfile): string {
  const caps: string[] = [];
  if (profile.capabilities.terminal) caps.push('persistent terminal sessions (terminal_create / terminal_exec)');
  if (profile.capabilities.processes) caps.push('background processes (process_start / process_read)');
  if (profile.capabilities.browser) caps.push('headless browser automation (browser_open / browser_action / browser_screenshot)');

  const lines = [
    `Use the local Skills Registry MCP profile "${profile.slug}" (${profile.name}).`,
    `Workspace directory: ${profile.workspacePath}`,
    `Enabled runtime tools: ${caps.join(', ')}.`,
  ];
  if (profile.skills.length > 0) {
    lines.push(`Load these skills via get_skill when relevant: ${profile.skills.join(', ')}.`);
  }
  if (profile.subagents.length > 0) {
    lines.push(`Linked subagents via get_subagent: ${profile.subagents.join(', ')}.`);
  }
  return lines.join('\n');
}

function toggleSlug(list: string[], value: string, setter: (next: string[]) => void) {
  if (list.includes(value)) setter(list.filter((s) => s !== value));
  else setter([...list, value]);
}

async function onCopyPrompt(profile: AgentProfile) {
  try {
    await navigator.clipboard.writeText(buildAgentPrompt(profile));
    notify.success('Agent instructions copied');
  } catch {
    notify.error('Could not copy to clipboard');
  }
}

export function ProfilesPanel({ profiles, onLaunchProfile }: ProfilesPanelProps) {
  const skillsQuery = useSkills({ status: 'active', q: '' });
  const subagentsQuery = useSubagents({ status: 'active', q: '' });
  const createProfile = useCreateAgentProfile();
  const updateProfile = useUpdateAgentProfile();
  const deleteProfile = useDeleteAgentProfile();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [workspacePath, setWorkspacePath] = useState('.');
  const [capTerminal, setCapTerminal] = useState(true);
  const [capProcesses, setCapProcesses] = useState(true);
  const [capBrowser, setCapBrowser] = useState(true);
  const [defaultTimeoutSec, setDefaultTimeoutSec] = useState('30');
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  const [selectedSubagents, setSelectedSubagents] = useState<string[]>([]);
  const [deleting, setDeleting] = useState<AgentProfile | null>(null);
  const [launchingSlug, setLaunchingSlug] = useState<string | null>(null);

  function openNew() {
    setEditingSlug(null);
    setSlug('');
    setName('');
    setDescription('');
    setWorkspacePath('.');
    setCapTerminal(true);
    setCapProcesses(true);
    setCapBrowser(true);
    setDefaultTimeoutSec('30');
    setSelectedSkills([]);
    setSelectedSubagents([]);
    setDialogOpen(true);
  }

  function openEdit(profile: AgentProfile) {
    setEditingSlug(profile.slug);
    setSlug(profile.slug);
    setName(profile.name);
    setDescription(profile.description);
    setWorkspacePath(profile.workspacePath);
    setCapTerminal(profile.capabilities.terminal);
    setCapProcesses(profile.capabilities.processes);
    setCapBrowser(profile.capabilities.browser);
    setDefaultTimeoutSec(String(profile.defaultTimeoutSec));
    setSelectedSkills(profile.skills);
    setSelectedSubagents(profile.subagents);
    setDialogOpen(true);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const timeout = Math.max(5, Math.min(300, Number.parseInt(defaultTimeoutSec, 10) || 30));
    const capabilities = {
      terminal: capTerminal,
      processes: capProcesses,
      browser: capBrowser,
    };
    try {
      if (editingSlug) {
        await updateProfile.mutateAsync({
          slug: editingSlug,
          body: {
            name: name.trim(),
            description: description.trim(),
            workspacePath: workspacePath.trim() || '.',
            capabilities,
            defaultTimeoutSec: timeout,
            skills: selectedSkills,
            subagents: selectedSubagents,
          },
        });
        notify.success(`Updated profile “${name.trim()}”`);
      } else {
        await createProfile.mutateAsync({
          slug: slug.trim(),
          name: name.trim(),
          description: description.trim(),
          workspacePath: workspacePath.trim() || '.',
          capabilities,
          defaultTimeoutSec: timeout,
          skills: selectedSkills,
          subagents: selectedSubagents,
        });
        notify.success(`Created profile “${name.trim()}”`);
      }
      setDialogOpen(false);
    } catch (error) {
      notify.error(error instanceof Error ? error.message : 'Could not save agent profile');
    }
  }

  async function onLaunch(profile: AgentProfile) {
    setLaunchingSlug(profile.slug);
    try {
      await onLaunchProfile(profile);
    } finally {
      setLaunchingSlug(null);
    }
  }

  const saving = createProfile.isPending || updateProfile.isPending;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Configure reusable coding agent workspaces binding workspace directories, runtime tools,
          skills, and subagents.
        </p>
        <Button type="button" size="sm" onClick={openNew}>
          <PlusIcon aria-hidden className="size-4" />
          New profile
        </Button>
      </div>

      {profiles.length === 0 ? (
        <EmptyState
          icon={CpuIcon}
          title="No agent profiles yet"
          description="Create a profile to bundle a workspace directory, terminal/browser permissions, and skills for your coding agents."
          action={
            <Button type="button" onClick={openNew}>
              Create profile
            </Button>
          }
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {profiles.map((profile) => {
            const capLabels = [
              profile.capabilities.terminal ? 'Terminal' : null,
              profile.capabilities.processes ? 'Processes' : null,
              profile.capabilities.browser ? 'Browser' : null,
            ].filter(Boolean);

            return (
              <article
                key={profile.slug}
                className="flex flex-col justify-between gap-4 rounded-lg border bg-card p-4"
              >
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-base font-semibold tracking-tight">{profile.name}</h3>
                    <span className="font-mono text-xs text-muted-foreground">{profile.slug}</span>
                  </div>
                  {profile.description && (
                    <p className="text-sm text-muted-foreground">{profile.description}</p>
                  )}
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-muted-foreground tabular-nums">
                    <span>cwd: {profile.workspacePath}</span>
                    <span aria-hidden>·</span>
                    <span>{capLabels.join(' / ')}</span>
                    <span aria-hidden>·</span>
                    <span>timeout {profile.defaultTimeoutSec}s</span>
                  </div>
                  {(profile.skills.length > 0 || profile.subagents.length > 0) && (
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      {profile.skills.length > 0 && (
                        <span>
                          Skills:{' '}
                          <span className="font-mono text-foreground">
                            {profile.skills.join(', ')}
                          </span>
                        </span>
                      )}
                      {profile.subagents.length > 0 && (
                        <span>
                          Subagents:{' '}
                          <span className="font-mono text-foreground">
                            {profile.subagents.join(', ')}
                          </span>
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                  <Button
                    type="button"
                    size="sm"
                    disabled={launchingSlug === profile.slug}
                    onClick={() => void onLaunch(profile)}
                  >
                    <PlayIcon aria-hidden className="size-3.5" />
                    {launchingSlug === profile.slug ? 'Launching…' : 'Launch workspace'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void onCopyPrompt(profile)}
                  >
                    <CopyIcon aria-hidden className="size-3.5" />
                    Copy prompt
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => openEdit(profile)}
                  >
                    <PencilIcon aria-hidden className="size-3.5" />
                    Edit
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="ml-auto text-destructive hover:text-destructive"
                    onClick={() => setDeleting(profile)}
                  >
                    <Trash2Icon aria-hidden className="size-3.5" />
                    Delete
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create / Edit Profile Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingSlug ? `Edit ${editingSlug}` : 'New agent profile'}</DialogTitle>
            <DialogDescription>
              Define the workspace root, runtime tools, and linked skills for this agent profile.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void onSubmit(e)} className="flex flex-col gap-3.5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="prof-slug">Slug</Label>
                <Input
                  id="prof-slug"
                  required
                  disabled={editingSlug !== null}
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="frontend-agent"
                  className="font-mono text-xs"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="prof-name">Name</Label>
                <Input
                  id="prof-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Frontend Agent"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="prof-desc">Description</Label>
              <Textarea
                id="prof-desc"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What this agent workspace is tuned for…"
              />
            </div>

            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_8rem]">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="prof-cwd">Workspace path (relative)</Label>
                <Input
                  id="prof-cwd"
                  value={workspacePath}
                  onChange={(e) => setWorkspacePath(e.target.value)}
                  placeholder="."
                  className="font-mono text-xs"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="prof-timeout">Timeout (sec)</Label>
                <Input
                  id="prof-timeout"
                  type="number"
                  min={5}
                  max={300}
                  value={defaultTimeoutSec}
                  onChange={(e) => setDefaultTimeoutSec(e.target.value)}
                  className="font-mono text-xs tabular-nums"
                />
              </div>
            </div>

            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium">Enabled runtime capabilities</legend>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={capTerminal} onCheckedChange={setCapTerminal} />
                  Terminal sessions
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={capProcesses} onCheckedChange={setCapProcesses} />
                  Background processes
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={capBrowser} onCheckedChange={setCapBrowser} />
                  Browser automation
                </label>
              </div>
            </fieldset>

            {(skillsQuery.data?.length ?? 0) > 0 && (
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium">Linked skills</legend>
                <div className="flex max-h-28 flex-wrap gap-3 overflow-auto rounded-md border p-2.5">
                  {skillsQuery.data?.map((s) => (
                    <label key={s.slug} className="flex items-center gap-1.5 font-mono text-xs">
                      <Checkbox
                        checked={selectedSkills.includes(s.slug)}
                        onCheckedChange={() =>
                          toggleSlug(selectedSkills, s.slug, setSelectedSkills)
                        }
                      />
                      {s.slug}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            {(subagentsQuery.data?.length ?? 0) > 0 && (
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium">Linked subagents</legend>
                <div className="flex max-h-28 flex-wrap gap-3 overflow-auto rounded-md border p-2.5">
                  {subagentsQuery.data?.map((sub) => (
                    <label key={sub.slug} className="flex items-center gap-1.5 font-mono text-xs">
                      <Checkbox
                        checked={selectedSubagents.includes(sub.slug)}
                        onCheckedChange={() =>
                          toggleSlug(selectedSubagents, sub.slug, setSelectedSubagents)
                        }
                      />
                      {sub.slug}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Saving…' : editingSlug ? 'Save changes' : 'Create profile'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={deleting ? `Delete profile “${deleting.name}”?` : ''}
        description="This removes the agent workspace profile. Active terminal or browser sessions are not closed."
        confirmLabel="Delete profile"
        destructive
        onConfirm={async () => {
          if (!deleting) return;
          await deleteProfile.mutateAsync(deleting.slug);
          notify.success(`Profile “${deleting.name}” deleted`);
          setDeleting(null);
        }}
      />
    </div>
  );
}
