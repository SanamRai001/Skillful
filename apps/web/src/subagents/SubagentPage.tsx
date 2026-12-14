import {
  CopyIcon,
  DownloadIcon,
  FolderInputIcon,
  HistoryIcon,
  PencilIcon,
  Trash2Icon,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { isApiError } from '@/api/errors.ts';
import { useDeleteSubagent, useSubagent } from '@/api/queries.ts';
import { ConfirmDialog } from '@/components/ConfirmDialog.tsx';
import { CopyField } from '@/components/CopyField.tsx';
import { EmptyState } from '@/components/EmptyState.tsx';
import { ErrorAlert } from '@/components/ErrorAlert.tsx';
import { PageSkeleton } from '@/components/PageSkeleton.tsx';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { formatDateTime, formatRelative } from '@/lib/format.ts';
import { withoutFrontMatter } from '@/lib/frontMatter.ts';
import { notify } from '@/lib/notify.ts';
import { parseVersion } from '@/lib/versionParam.ts';
import { strings } from '@/strings.ts';
import { ArchiveButton } from '@/skills/ArchiveButton.tsx';
import { Markdown } from '@/skills/Markdown.tsx';
import { MoveSkillDialog } from '@/skills/MoveSkillDialog.tsx';

/** `/subagents/:slug[?version=N]`: header with actions, model, tools, skills, the rendered prompt. */
export function SubagentPage() {
  const { slug = '' } = useParams();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const version = parseVersion(params.get('version'));
  const subagent = useSubagent(slug, version);
  const remove = useDeleteSubagent(slug);
  const [moving, setMoving] = useState(false);

  if (subagent.isError) {
    const code = isApiError(subagent.error) ? subagent.error.code : undefined;
    if (code === 'subagent_not_found') {
      return (
        <EmptyState title={strings.subagent.notFound} description={strings.subagent.notFoundHint} />
      );
    }
    if (code === 'version_not_found') {
      return <EmptyState title={strings.subagent.versionNotFound} />;
    }
    return <ErrorAlert error={subagent.error} />;
  }
  if (subagent.data === undefined) return <PageSkeleton />;

  const data = subagent.data;
  const archived = data.status === 'archived';
  const base = `/subagents/${encodeURIComponent(data.slug)}`;

  async function copyMarkdown() {
    try {
      await navigator.clipboard.writeText(data.content);
      notify.success(strings.copy.copied);
    } catch {
      notify.error(strings.copy.failed);
    }
  }

  function exportMarkdown() {
    const blob = new Blob([data.content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${data.slug}-SUBAGENT.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight break-words">{data.name}</h1>
              {archived && <Badge variant="secondary">{strings.subagent.archivedBadge}</Badge>}
            </div>
            <p className="flex flex-wrap gap-x-3 text-sm text-muted-foreground tabular-nums">
              <Link
                to={`/subagents?folder=${encodeURIComponent(data.folder.slug)}${archived ? '&status=archived' : ''}`}
                className="underline-offset-2 hover:underline"
              >
                {data.folder.name}
              </Link>
              <span className="font-mono">{data.slug}</span>
              <span>{strings.subagent.version(data.version)}</span>
              <time dateTime={data.updatedAt} title={formatDateTime(data.updatedAt)}>
                {strings.subagent.updated(formatRelative(data.updatedAt))}
              </time>
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => void copyMarkdown()}>
              <CopyIcon aria-hidden />
              {strings.subagent.copyMarkdown}
            </Button>
            <Button type="button" variant="outline" onClick={exportMarkdown}>
              <DownloadIcon aria-hidden />
              {strings.subagent.exportMarkdown}
            </Button>
            {!archived && (
              <Link to={`${base}/edit`} className={buttonVariants({ variant: 'outline' })}>
                <PencilIcon aria-hidden />
                {strings.subagent.edit}
              </Link>
            )}
            <Link to={`${base}/history`} className={buttonVariants({ variant: 'outline' })}>
              <HistoryIcon aria-hidden />
              {strings.subagent.history}
            </Link>
            {!archived && (
              <Button variant="outline" onClick={() => setMoving(true)}>
                <FolderInputIcon aria-hidden />
                {strings.subagent.move}
              </Button>
            )}
            <ArchiveButton
              kind="subagent"
              slug={data.slug}
              archived={archived}
              folder={data.folder}
            />
            {archived && (
              <ConfirmDialog
                trigger={
                  <Button type="button" variant="destructive">
                    <Trash2Icon aria-hidden />
                    {strings.subagent.delete}
                  </Button>
                }
                title={strings.subagent.deleteTitle(data.name)}
                description={strings.subagent.deleteDescription}
                confirmLabel={strings.subagent.delete}
                destructive
                onConfirm={async () => {
                  await remove.mutateAsync();
                  notify.success(strings.subagent.deleted);
                  void navigate('/subagents?status=archived', { replace: true });
                }}
              />
            )}
          </div>
        </div>
        {data.description && <p className="text-muted-foreground">{data.description}</p>}
      </header>
      {!archived && moving && (
        <MoveSkillDialog
          kind="subagent"
          slug={data.slug}
          current={data.folder}
          open={moving}
          onOpenChange={setMoving}
        />
      )}
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]">
        <dt className="text-muted-foreground">{strings.subagent.model}</dt>
        <dd>{data.model}</dd>
        <dt className="text-muted-foreground">{strings.subagent.tools}</dt>
        <dd className="flex flex-wrap gap-1">
          {data.tools === null ? (
            <span>{strings.subagent.allTools}</span>
          ) : (
            data.tools.map((tool) => (
              <Badge key={tool} variant="secondary" className="font-mono">
                {tool}
              </Badge>
            ))
          )}
        </dd>
        {data.skills.length > 0 && (
          <>
            <dt className="text-muted-foreground">{strings.subagent.skills}</dt>
            <dd className="flex flex-wrap gap-x-3 gap-y-1">
              {data.skills.map((skill) => (
                <Link
                  key={skill}
                  to={`/skills/${encodeURIComponent(skill)}`}
                  className="underline underline-offset-2"
                >
                  {skill}
                </Link>
              ))}
            </dd>
          </>
        )}
      </dl>
      <CopyField
        label={strings.subagent.installCommand}
        value={`skills-registry subagent install ${data.slug}`}
      />
      <section aria-label={strings.subagent.prompt} className="min-w-0">
        <Markdown source={withoutFrontMatter(data.content)} />
      </section>
    </div>
  );
}
