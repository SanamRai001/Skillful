import { UploadIcon } from 'lucide-react';
import { type ChangeEvent, useId, useState } from 'react';
import { useNavigate } from 'react-router';
import { isApiError } from '@/api/errors.ts';
import { useFolders, useSaveSkill } from '@/api/queries.ts';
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
import { notify } from '@/lib/notify.ts';
import { FolderPicker } from '@/skills/FolderPicker.tsx';
import { strings } from '@/strings.ts';

interface PreparedFile {
  path: string;
  file: File;
}

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FRONTMATTER_NAME_RE = /^---\r?\n[\s\S]*?^name:\s*['"]?([a-z0-9-]+)['"]?\s*$/m;

function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/\.md$/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function normalizeSelectedFiles(list: FileList): PreparedFile[] {
  const raw = Array.from(list).map((file) => {
    const rel = (file.webkitRelativePath || file.name).replace(/\\/g, '/').replace(/^\/+/, '');
    return { rel, file };
  });
  if (raw.length === 0) return [];

  // Single markdown file: treat as SKILL.md regardless of its filename.
  if (raw.length === 1 && raw[0]!.rel.toLowerCase().endsWith('.md')) {
    return [{ path: 'SKILL.md', file: raw[0]!.file }];
  }

  // Strip a common leading folder segment if all selected files share one.
  const firstSegments = raw.map((r) => (r.rel.includes('/') ? r.rel.split('/')[0] : null));
  const commonRoot =
    firstSegments[0] !== null && firstSegments.every((seg) => seg === firstSegments[0])
      ? `${firstSegments[0]}/`
      : '';

  return raw.map(({ rel, file }) => {
    const stripped = commonRoot && rel.startsWith(commonRoot) ? rel.slice(commonRoot.length) : rel;
    return { path: stripped || file.name, file };
  });
}

export interface ImportSkillDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultFolder?: string | undefined;
}

/** Browser file picker modal for importing a SKILL.md (and optional supporting files) as a new skill. */
export function ImportSkillDialog({ open, onOpenChange, defaultFolder }: ImportSkillDialogProps) {
  const navigate = useNavigate();
  const save = useSaveSkill();
  const folders = useFolders('active');
  const [files, setFiles] = useState<PreparedFile[]>([]);
  const [slug, setSlug] = useState('');
  const [folder, setFolder] = useState(defaultFolder ?? '');
  const [localError, setLocalError] = useState<string | null>(null);
  const fileInputId = useId();
  const slugId = useId();

  const activeFolders = folders.data ?? [];
  const effectiveFolder =
    folder !== '' && activeFolders.some((f) => f.slug === folder)
      ? folder
      : (activeFolders.find((f) => f.slug === 'general')?.slug ?? activeFolders[0]?.slug ?? '');

  async function onFilesChange(e: ChangeEvent<HTMLInputElement>) {
    const list = e.target.files;
    if (!list || list.length === 0) return;
    setLocalError(null);
    const prepared = normalizeSelectedFiles(list);
    setFiles(prepared);

    const skillEntry = prepared.find((p) => p.path === 'SKILL.md');
    if (skillEntry) {
      try {
        const text = await skillEntry.file.text();
        const match = FRONTMATTER_NAME_RE.exec(text);
        if (match?.[1]) {
          setSlug(match[1]);
          return;
        }
      } catch {
        // Fallback to filename below.
      }
      const fallback = slugify(skillEntry.file.name);
      if (fallback && fallback !== 'skill') setSlug(fallback);
    }
  }

  function submit() {
    setLocalError(null);
    if (!files.some((f) => f.path === 'SKILL.md')) {
      setLocalError(strings.importSkill.missingSkillMd);
      return;
    }
    const cleanSlug = slug.trim();
    if (!SLUG_RE.test(cleanSlug)) {
      setLocalError(strings.editor.slugInvalid);
      return;
    }
    if (!effectiveFolder) {
      setLocalError(strings.editor.folderRequired);
      return;
    }

    const form = new FormData();
    form.append('slug', cleanSlug);
    form.append('folder', effectiveFolder);
    form.append('message', 'Imported from files');
    for (const item of files) {
      form.append(item.path, item.file, item.path.split('/').at(-1) ?? item.path);
    }

    save.mutate(
      { slug: undefined, form },
      {
        onSuccess: (ref) => {
          notify.success(strings.importSkill.imported(ref.slug));
          onOpenChange(false);
          void navigate(`/skills/${encodeURIComponent(ref.slug)}`);
        },
      },
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (save.isPending) return;
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{strings.importSkill.title}</DialogTitle>
          <DialogDescription>{strings.importSkill.hint}</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={fileInputId}>{strings.importSkill.filesLabel}</Label>
            <Input
              id={fileInputId}
              type="file"
              multiple
              onChange={(e) => void onFilesChange(e)}
            />
            {files.length > 0 && (
              <div className="flex flex-col gap-1 rounded-md border bg-muted/30 p-2.5">
                <span className="text-xs font-medium text-muted-foreground tabular-nums">
                  {strings.importSkill.detected(files.length)}
                </span>
                <ul className="max-h-28 overflow-auto font-mono text-xs text-foreground">
                  {files.map((item) => (
                    <li key={item.path} className="truncate">
                      {item.path}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor={slugId}>{strings.importSkill.slugLabel}</Label>
            <Input
              id={slugId}
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="code-review"
              className="font-mono"
            />
            <p className="text-xs text-muted-foreground">{strings.importSkill.slugHint}</p>
          </div>

          <FolderPicker
            folders={activeFolders}
            value={effectiveFolder}
            onChange={setFolder}
            label={strings.importSkill.folderLabel}
          />

          {localError && <ErrorAlert error={new Error(localError)} message={localError} />}
          {save.isError && (
            <ErrorAlert
              error={save.error}
              message={
                isApiError(save.error) ? strings.editor.serverErrors[save.error.code] : undefined
              }
            />
          )}
        </div>

        <DialogFooter>
          <Button
            type="button"
            disabled={files.length === 0 || slug.trim() === '' || save.isPending}
            onClick={submit}
          >
            <UploadIcon aria-hidden />
            {save.isPending ? strings.importSkill.submitting : strings.importSkill.submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
