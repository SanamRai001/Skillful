import {
  LibraryBackupBundle,
  type LibraryConflictPolicy,
  type LibraryImportResponse,
} from '@skills/contracts';
import { DownloadIcon, UploadIcon } from 'lucide-react';
import { type ChangeEvent, useId, useState } from 'react';
import { useImportLibrary } from '@/api/queries.ts';
import { ErrorAlert } from '@/components/ErrorAlert.tsx';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { notify } from '@/lib/notify.ts';
import { strings } from '@/strings.ts';

const t = strings.connect.library;

/** Export the local library as a JSON snapshot or restore from an existing backup file. */
export function LibraryBackupSection() {
  const importLib = useImportLibrary();
  const [exporting, setExporting] = useState(false);
  const [policy, setPolicy] = useState<LibraryConflictPolicy>('skip');
  const [parsedBundle, setParsedBundle] = useState<LibraryBackupBundle | null>(null);
  const [fileName, setFileName] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);
  const [result, setResult] = useState<LibraryImportResponse | null>(null);
  const fileId = useId();
  const policyId = useId();

  async function onExport() {
    setExporting(true);
    try {
      const res = await fetch('/api/library/export', { credentials: 'same-origin' });
      if (!res.ok) throw new Error('export failed');
      const blob = await res.blob();
      const date = new Date().toISOString().slice(0, 10);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `skills-registry-backup-${date}.json`;
      a.click();
      URL.revokeObjectURL(url);
      notify.success(t.exported);
    } catch {
      notify.error(t.exportFailed);
    } finally {
      setExporting(false);
    }
  }

  async function onFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    setParseError(null);
    setResult(null);
    setParsedBundle(null);
    setFileName(file?.name ?? '');
    if (!file) return;
    try {
      const json: unknown = JSON.parse(await file.text());
      const parsed = LibraryBackupBundle.safeParse(json);
      if (!parsed.success) {
        setParseError(t.invalidJson);
        return;
      }
      setParsedBundle(parsed.data);
    } catch {
      setParseError(t.invalidJson);
    }
  }

  async function onRestore() {
    if (!parsedBundle) return;
    const summary = await importLib.mutateAsync({
      conflictPolicy: policy,
      bundle: parsedBundle,
    });
    setResult(summary);
    notify.success(t.restoredToast);
  }

  return (
    <section className="flex flex-col gap-4 rounded-lg border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-base font-semibold tracking-tight">{t.heading}</h2>
          <p className="text-sm text-muted-foreground">{t.hint}</p>
        </div>
        <Button type="button" variant="outline" disabled={exporting} onClick={() => void onExport()}>
          <DownloadIcon aria-hidden />
          {exporting ? t.exporting : t.exportButton}
        </Button>
      </div>

      <div className="grid gap-3 border-t pt-4 sm:grid-cols-[minmax(0,1fr)_14rem] sm:items-end">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={fileId}>{t.fileLabel}</Label>
          <Input
            id={fileId}
            type="file"
            accept=".json,application/json"
            onChange={(e) => void onFileChange(e)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={policyId}>{t.conflictLabel}</Label>
          <Select
            value={policy}
            onValueChange={(v) => {
              if (v === 'skip' || v === 'overwrite') setPolicy(v);
            }}
          >
            <SelectTrigger id={policyId}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="skip">{t.conflictSkip}</SelectItem>
              <SelectItem value="overwrite">{t.conflictOverwrite}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {parsedBundle && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-muted/30 px-3 py-2.5 text-xs text-muted-foreground tabular-nums">
          <span>
            <span className="font-mono text-foreground">{fileName}</span> ·{' '}
            {parsedBundle.folders.length} folders · {parsedBundle.skills.length} skills ·{' '}
            {parsedBundle.subagents.length} subagents
          </span>
          <Button
            type="button"
            size="sm"
            disabled={importLib.isPending}
            onClick={() => void onRestore()}
          >
            <UploadIcon aria-hidden />
            {importLib.isPending ? t.importing : t.importButton}
          </Button>
        </div>
      )}

      {parseError && <ErrorAlert error={new Error(parseError)} message={parseError} />}
      {importLib.isError && <ErrorAlert error={importLib.error} />}

      {result && (
        <div className="flex flex-col gap-1.5 rounded-md border bg-muted/30 p-3 text-xs tabular-nums">
          <p className="font-medium text-foreground">
            Folders: {t.summary(result.folders.created, result.folders.updated, result.folders.skipped)}
          </p>
          <p className="font-medium text-foreground">
            Skills: {t.summary(result.skills.created, result.skills.updated, result.skills.skipped)}
          </p>
          <p className="font-medium text-foreground">
            Subagents:{' '}
            {t.summary(
              result.subagents.created,
              result.subagents.updated,
              result.subagents.skipped,
            )}
          </p>
          {result.errors.length > 0 && (
            <ul className="mt-1 list-disc pl-4 text-destructive">
              {result.errors.map((errMsg, idx) => (
                <li key={idx}>{errMsg}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
