import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { ask } from '../ui';
import { downloadForRead, hasReadToken, listFolderDeep, loadGoogleSignIn, resolveFolder, signInRead } from '../drive';
import { INVOICE_FILE, canRead, groupFiles, invoiceKnown, proformaName, propose, skipNames, type InvoiceFile, type Proposal } from '../invoiceFetch';
import { loadFile } from '../importers';
import type { Page } from '../App';

export { driveFileUrl } from './InvoiceInbox';

/** Tells the Review page to open on its Invoices segment. */
export const REVIEW_SEGMENT = 'nl:review-segment';

/** "Fetch invoices": reads the invoice files in your Drive folders that are new, once, and puts them into Review › Invoices. Nothing is added to the invoice list here. */
export function InvoiceFetchPanel({ go, auto = 0 }: { go: (p: Page) => void; /** Changes when a fetch should start by itself. */ auto?: number }) {
  const { data, patchSettings, deleteItems } = useStore();
  const folders = data.settings.invoiceFolders || [];
  const waiting = (data.settings.invoiceInbox || []).length;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** How many new invoices the last fetch found; null before a fetch. */
  const [found, setFound] = useState<number | null>(null);
  const [known, setKnown] = useState(0);
  /** Proformas found in this fetch: never proposed, and remembered so they are not read again. */
  const [proformas, setProformas] = useState(0);
  const [done, setDone] = useState<string | null>(null);
  /** Files in subfolders that are left out (Settings): never proposed; invoices added from them earlier can be removed. */
  const [leftOut, setLeftOut] = useState<Set<string>>(new Set());

  useEffect(() => { loadGoogleSignIn().catch(() => {}); }, []);

  const run = async () => {
    setError(null); setDone(null); setFound(null); setProformas(0);
    try {
      if (!hasReadToken()) { setBusy('Waiting for Google…'); await signInRead(); }
      const files: InvoiceFile[] = [];
      const out0 = new Set<string>();
      const updated = [...folders];
      for (let i = 0; i < updated.length; i++) {
        const f = updated[i];
        setBusy(`Looking for ${f.side} invoices…`);
        if (!f.folderId) updated[i] = { ...f, folderId: await resolveFolder(f.path) };
        const skip = skipNames(f.skip);
        for (const x of await listFolderDeep(updated[i].folderId!)) {
          if (!INVOICE_FILE.test(x.name)) continue;
          if (x.sub.some(s => skip.includes(s.trim().toLowerCase()))) { out0.add(x.id); continue; }
          files.push({ id: x.id, name: x.name, side: f.side, sub: x.sub });
        }
      }
      setLeftOut(out0);
      const groups = groupFiles(files);
      // What waits in Review stays there as long as its file is still in the folders; it is not read again.
      const listed = new Set(files.map(x => x.id));
      const inbox = (data.settings.invoiceInbox || []).filter(p => p.fileIds.some(id => listed.has(id)));
      const waitingIds = new Set(inbox.flatMap(p => p.fileIds));
      const fresh = groups.filter(g => !invoiceKnown(data, g) && !g.some(x => waitingIds.has(x.id)));
      setKnown(groups.length - fresh.length - inbox.length);
      const out: Proposal[] = [];
      const pro: string[] = [];
      for (let i = 0; i < fresh.length; i++) {
        const f = fresh[i][0];
        if (fresh[i].some(x => proformaName(x.name))) { pro.push(...fresh[i].map(x => x.id)); continue; }
        setBusy(`Reading invoices · ${i + 1} of ${fresh.length} · ${f.name}`);
        if (!canRead(f.name)) { out.push(propose(data, fresh[i], undefined, 'Picture · fill in by hand')); continue; }
        try {
          const blob = await downloadForRead(f.id);
          const loaded = await loadFile(new File([blob], f.name, { type: blob.type }));
          const p = propose(data, fresh[i], loaded);
          if (p.proforma) { pro.push(...p.fileIds); continue; }
          out.push(p.read.length ? p : { ...p, problem: 'No text in the file · fill in by hand' });
        } catch (e: any) { out.push(propose(data, fresh[i], undefined, `Could not read: ${e?.message || String(e)}`)); }
      }
      const foldersChanged = updated.some((f, i) => f.folderId !== folders[i].folderId);
      out.sort((a, b) => (a.side === b.side ? (a.date < b.date ? 1 : a.date > b.date ? -1 : a.fileName.localeCompare(b.fileName)) : a.side === 'debitor' ? -1 : 1));
      if (out.length || pro.length || foldersChanged || inbox.length !== (data.settings.invoiceInbox || []).length) {
        // From the settings as they are now: the statement fetch runs at the same time and saves too.
        patchSettings(s => {
          const have = new Set(out.map(p => p.id));
          return {
            ...(foldersChanged ? { invoiceFolders: updated } : {}),
            invoiceInbox: [...out, ...(s.invoiceInbox || []).filter(p => !have.has(p.id) && p.fileIds.some(id => listed.has(id)))],
            seenInvoiceFiles: [...new Set([...(s.seenInvoiceFiles || []), ...pro])],
          };
        });
      }
      setProformas(new Set(pro).size);
      setFound(out.length);
    } catch (e: any) {
      setError(e?.message || String(e));
    } finally { setBusy(null); }
  };

  useEffect(() => { if (auto && folders.length && hasReadToken()) run(); }, [auto]); // eslint-disable-line react-hooks/exhaustive-deps

  const toReview = () => { try { sessionStorage.setItem(REVIEW_SEGMENT, 'invoices'); } catch { /* no storage: Review opens on its first segment */ } go('review'); window.dispatchEvent(new Event(REVIEW_SEGMENT)); };
  const fromLeftOut = (data.invoiceBook || []).filter(i => i.sourceFileId && leftOut.has(i.sourceFileId));
  const removeLeftOut = async () => {
    const n = fromLeftOut.length;
    if (!(await ask(`Remove ${n} invoice${n === 1 ? '' : 's'} that came from folders you leave out? ${fromLeftOut.map(i => `${i.number || 'no number'} · ${i.party}`).join(', ')}. The files in Drive stay as they are.`))) return;
    deleteItems('invoiceBook', fromLeftOut.map(i => i.id));
    setDone(`Removed ${n} invoice${n === 1 ? '' : 's'} from left-out folders.`);
  };
  if (!folders.length) {
    return (
      <section className="bg-card border border-line rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div><div className="font-semibold">Fetch invoices from Google Drive</div><div className="text-[13px] text-muted">Add your invoice folders in Settings first.</div></div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => go('settings')}>Set up folders</button>
      </section>
    );
  }

  return (
    <section className="bg-card border border-line rounded-xl p-4 sm:p-5 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="font-semibold">Fetch invoices from Google Drive</div>
          <div className="text-[13px] text-note">{folders.map(f => (f.side === 'debitor' ? 'Debitor' : 'Creditor')).join(' · ')} folders · only new files are read · proformas are left out · new invoices wait in Review until you confirm</div>
        </div>
        <button type="button" className="btn btn-primary" onClick={run} disabled={!!busy}>{busy ? 'Fetching…' : 'Fetch invoices'}</button>
      </div>
      {busy && <div className="text-[13px] text-soft" role="status">{busy}</div>}
      {error && <div className="text-[13px] text-danger" role="alert">{error}</div>}
      {fromLeftOut.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-warn/40 bg-warn/10 rounded-xl px-3 py-2">
          <div className="text-[13px] min-w-0">
            <div className="font-semibold text-warn">{fromLeftOut.length} invoice{fromLeftOut.length === 1 ? '' : 's'} in the app came from a folder you now leave out</div>
            <div className="text-note">{fromLeftOut.map(i => `${i.number || 'no number'} · ${i.party}`).join(' · ')}</div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={removeLeftOut}>Remove {fromLeftOut.length === 1 ? 'it' : 'them'}</button>
        </div>
      )}
      {done && <div className="text-[13px] text-earn-strong" role="status">{done}</div>}

      {found != null && (
        <div className="text-[13px] text-muted" role="status">
          {found ? `${found} new invoice${found === 1 ? '' : 's'} · check ${found === 1 ? 'it' : 'them'} in Review` : 'No new invoice files'}{known ? ` · ${known} already in the app` : ''}{proformas ? ` · ${proformas} proforma file${proformas === 1 ? '' : 's'} left out` : ''}.
        </div>
      )}
      {waiting > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-line rounded-xl px-3 py-2">
          <div className="text-[13px]"><b>{waiting}</b> invoice{waiting === 1 ? '' : 's'} waiting in Review</div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={toReview}>Open Review</button>
        </div>
      )}
    </section>
  );
}
