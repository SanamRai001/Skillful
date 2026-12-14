import type { SkillView } from '@skills/contracts';
import { CopyIcon, DownloadIcon } from 'lucide-react';
import { fileUrl, MAX_INLINE_FILE_BYTES, useSkillFile } from '@/api/queries.ts';
import { ErrorAlert } from '@/components/ErrorAlert.tsx';
import { Button, buttonVariants } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { formatBytes } from '@/lib/format.ts';
import { notify } from '@/lib/notify.ts';
import { strings } from '@/strings.ts';

export interface FileViewProps {
  slug: string;
  file: SkillView['files'][number];
  /** The version being viewed; omitted for the current one. */
  version?: number | undefined;
}

/**
 * One skill file: text in a monospace block with copy/download actions; a binary file or one over
 * 1 MiB is not fetched, only its size and a "Download" link are shown.
 */
export function FileView({ slug, file, version }: FileViewProps) {
  const inline = !file.binary && file.size <= MAX_INLINE_FILE_BYTES;
  const content = useSkillFile(slug, file.path, version, inline);
  const href = fileUrl(slug, file.path, version);

  async function copyContent() {
    if (content.data === undefined) return;
    try {
      await navigator.clipboard.writeText(content.data);
      notify.success(strings.copy.copied);
    } catch {
      notify.error(strings.copy.failed);
    }
  }

  return (
    <section aria-label={file.path} className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="truncate font-mono text-sm font-medium">{file.path}</h2>
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground tabular-nums">
            {formatBytes(file.size)}
          </span>
          {inline && content.data !== undefined && content.data !== '' && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void copyContent()}
            >
              <CopyIcon aria-hidden />
              {strings.skill.copyFile}
            </Button>
          )}
        </div>
      </div>
      {!inline ? (
        <div className="flex flex-col items-start gap-3 rounded-lg border p-4">
          <p className="text-sm text-muted-foreground">
            {file.binary ? strings.skill.binary : strings.skill.tooLarge}
          </p>
          <a href={href} download className={buttonVariants({ variant: 'outline' })}>
            <DownloadIcon aria-hidden />
            {strings.skill.download}
          </a>
        </div>
      ) : content.isError ? (
        <ErrorAlert error={content.error} />
      ) : content.data === undefined ? (
        <Skeleton className="h-40 w-full" aria-label={strings.common.loading} />
      ) : content.data === '' ? (
        <p className="text-sm text-muted-foreground">{strings.skill.emptyFile}</p>
      ) : (
        <pre className="max-h-[70vh] overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words">
          {content.data}
        </pre>
      )}
    </section>
  );
}
