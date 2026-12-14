import { useRef, useState, type ChangeEvent } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils.ts';
import { strings } from '@/strings.ts';
import { importPackage } from './importPackage.ts';
import type { DraftFile } from './draft.ts';

const t = strings.editor;

/** Start a new skill from a .md, a .zip or a folder. */
export function ImportDropzone({
  onImport,
}: {
  onImport: (skill: { files: DraftFile[]; name: string }) => void;
}) {
  const zipInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [status, setStatus] = useState<{ text: string; failed: boolean } | null>(null);

  async function load(picked: File[]) {
    if (picked.length === 0) return;
    try {
      const skill = await importPackage(picked);
      onImport(skill);
      setStatus({ text: t.imported(skill.files.length), failed: false });
    } catch (error) {
      setStatus({ text: error instanceof Error ? error.message : String(error), failed: true });
    }
  }

  function onPick(e: ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    void load(files);
  }

  return (
    <section
      aria-labelledby="import-title"
      className={cn(
        'flex flex-col items-start gap-3 rounded-lg border-2 border-dashed p-5',
        over && 'border-primary bg-muted',
      )}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void load([...e.dataTransfer.files]);
      }}
    >
      <h2 id="import-title" className="font-medium">
        {t.importTitle}
      </h2>
      <p className="text-sm text-muted-foreground">{t.importHint}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => zipInput.current?.click()}>
          {t.chooseFile}
        </Button>
        <Button type="button" variant="outline" onClick={() => folderInput.current?.click()}>
          {t.chooseFolder}
        </Button>
      </div>
      <input ref={zipInput} type="file" accept=".zip,.md" hidden onChange={onPick} />
      <input ref={folderInput} type="file" {...{ webkitdirectory: '' }} hidden onChange={onPick} />
      {status !== null && (
        <p
          role={status.failed ? 'alert' : 'status'}
          className={cn('text-sm', status.failed && 'text-destructive')}
        >
          {status.text}
        </p>
      )}
    </section>
  );
}
