import { useEffect, useState } from 'react';
import { useStore } from '../store';
import { ask } from '../ui';
import { downloadForRead, hasReadToken, listFolderDeep, loadGoogleSignIn, resolveFolder, signInRead } from '../drive';
import { INVOICE_FILE, canRead, groupFiles, invoiceKnown, proformaName, proposalReady, propose, skipNames, type InvoiceFile, type Proposal } from '../invoiceFetch';
import { loadFile } from '../importers';
import { CURRENCIES } from '../types';
import type { Currency, InvoiceRecord } from '../types';
import { parseAmount, uid } from '../util';
import type { Page } from '../App';

export const driveFileUrl = (id: string) => `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`;

/** "Fetch invoices": proposes the invoice files in your Drive folders that are not in the app yet. You check each line, then add. */
export function InvoiceFetchPanel({ go, auto = 0 }: { go: (p: Page) => void; /** Changes when a fetch should start by itself. */ auto?: number }) {
  const { data, saveSettings, saveItems, deleteItems } = useStore();
  const folders = data.settings.invoiceFolders || [];
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<Proposal[] | null>(null);
  const [known, setKnown] = useState(0);
  /** Proformas found in this fetch: never proposed, and remembered so they are not read again. */
  const [proformas, setProformas] = useState(0);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [done, setDone] = useState<string | null>(null);
  /** Files in subfolders that are left out (Settings): never proposed; invoices added from them earlier can be removed. */
  const [leftOut, setLeftOut] = useState<Set<string>>(new Set());

  useEffect(() => { loadGoogleSignIn().catch(() => {}); }, []);

  const run = async () => {
    setError(null); setDone(null); setRows(null); setProformas(0);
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
      const fresh = groups.filter(g => !invoiceKnown(data, g));
      setKnown(groups.length - fresh.length);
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
      if (pro.length || foldersChanged) saveSettings({ ...data.settings, invoiceFolders: updated, seenInvoiceFiles: [...new Set([...(data.settings.seenInvoiceFiles || []), ...pro])] });
      setProformas(new Set(pro).size);
      out.sort((a, b) => (a.side === b.side ? (a.date < b.date ? 1 : a.date > b.date ? -1 : a.fileName.localeCompare(b.fileName)) : a.side === 'debitor' ? -1 : 1));
      setRows(out);
      setChosen(new Set(out.filter(p => !p.cancelled && !p.likely && proposalReady(p)).map(p => p.id)));
    } catch (e: any) {
      setError(e?.message || String(e));
    } finally { setBusy(null); }
  };

  useEffect(() => { if (auto && folders.length && hasReadToken()) run(); }, [auto]); // eslint-disable-line react-hooks/exhaustive-deps

  const up = (id: string, patch: Partial<Proposal>) => setRows(r => r && r.map(p => (p.id === id ? { ...p, ...patch } : p)));
  const toggle = (id: string) => setChosen(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const setAside = (p: Proposal) => {
    saveSettings({ ...data.settings, seenInvoiceFiles: [...(data.settings.seenInvoiceFiles || []), ...p.fileIds] });
    setRows(r => r && r.filter(x => x.id !== p.id));
    setChosen(s => { const n = new Set(s); n.delete(p.id); return n; });
  };
  // For the first fetch: everything filed so far counts as handled, so only files added later are proposed.
  const setAllAside = async () => {
    if (!rows || !(await ask(`Set all ${rows.length} files aside? They are not proposed again. Nothing is added to the app and nothing changes in Drive.`))) return;
    saveSettings({ ...data.settings, seenInvoiceFiles: [...(data.settings.seenInvoiceFiles || []), ...rows.flatMap(p => p.fileIds)] });
    setDone(`Set ${rows.length} file${rows.length === 1 ? '' : 's'} aside.`);
    setRows(null); setChosen(new Set());
  };
  const fromLeftOut = (data.invoiceBook || []).filter(i => i.sourceFileId && leftOut.has(i.sourceFileId));
  const removeLeftOut = async () => {
    const n = fromLeftOut.length;
    if (!(await ask(`Remove ${n} invoice${n === 1 ? '' : 's'} that came from folders you leave out? ${fromLeftOut.map(i => `${i.number || 'no number'} · ${i.party}`).join(', ')}. The files in Drive stay as they are.`))) return;
    deleteItems('invoiceBook', fromLeftOut.map(i => i.id));
    setDone(`Removed ${n} invoice${n === 1 ? '' : 's'} from left-out folders.`);
  };
  const sel = (rows || []).filter(p => chosen.has(p.id) && proposalReady(p));
  const add = () => {
    if (!sel.length) return;
    const items: InvoiceRecord[] = sel.map(p => ({
      id: uid('inv'), side: p.side, party: p.party.trim(), number: p.number.trim(), date: p.date, currency: p.currency,
      gross: Math.abs(parseAmount(p.gross) || 0), sourceFileId: p.id, ...(p.cancelled ? { cancelled: true } : {}), ...(p.proforma ? { proforma: true } : {}),
    }));
    saveItems('invoiceBook', items);
    const ids = new Set(sel.map(p => p.id));
    const left = (rows || []).filter(p => !ids.has(p.id));
    setDone(`Added ${items.length} invoice${items.length === 1 ? '' : 's'}.`);
    setRows(left.length ? left : null);
    setChosen(new Set());
  };

  if (!folders.length) {
    return (
      <section className="bg-card border border-line rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div><div className="font-semibold">Fetch invoices from Google Drive</div><div className="text-[13px] text-muted">Add your invoice folders in Settings first.</div></div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => go('settings')}>Set up folders</button>
      </section>
    );
  }

  const cell = 'px-2 py-2 border-b border-line2 align-top';
  const field = '!h-9 !px-2 text-[13px]';
  return (
    <section className="bg-card border border-line rounded-xl p-4 sm:p-5 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="font-semibold">Fetch invoices from Google Drive</div>
          <div className="text-[13px] text-note">{folders.map(f => (f.side === 'debitor' ? 'Debitor' : 'Creditor')).join(' · ')} folders · only invoices not in the app yet · proformas are left out · nothing is added before you confirm</div>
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

      {rows && (rows.length === 0 ? (
        <div className="text-[13px] text-muted">No new invoice files{known ? ` · ${known} already in the app` : ''}{proformas ? ` · ${proformas} proforma file${proformas === 1 ? '' : 's'} left out` : ''}.</div>
      ) : (
        <>
          <div className="border border-line rounded-xl overflow-auto max-h-[520px]">
            <table className="w-full min-w-[980px] border-collapse text-[13px]">
              <thead className="sticky top-0 z-[1] bg-card"><tr className="text-left text-xs text-muted">
                <th className="px-2 py-2 border-b border-line w-8"><span className="sr-only">Add</span></th>
                <th className="px-2 py-2 border-b border-line">File</th>
                <th className="px-2 py-2 border-b border-line">Customer / supplier</th>
                <th className="px-2 py-2 border-b border-line">Number</th>
                <th className="px-2 py-2 border-b border-line">Invoice date</th>
                <th className="px-2 py-2 border-b border-line">Gross</th>
                <th className="px-2 py-2 border-b border-line"><span className="sr-only">Set aside</span></th>
              </tr></thead>
              <tbody>
                {rows.map(p => {
                  const ready = proposalReady(p);
                  const missing = [!p.party.trim() && 'name', !p.date && 'date', !(parseAmount(p.gross) ?? 0) && 'amount'].filter(Boolean).join(', ');
                  return (
                    <tr key={p.id}>
                      <td className={cell}><input type="checkbox" className="w-4 h-4 mt-2.5" disabled={!ready} checked={ready && chosen.has(p.id)} onChange={() => toggle(p.id)} aria-label={`Add ${p.fileName}`} /></td>
                      <td className={`${cell} max-w-[260px]`}>
                        <a href={driveFileUrl(p.id)} target="_blank" rel="noopener noreferrer" className="font-semibold text-ink underline underline-offset-2 break-words">{p.fileName}</a>
                        <div className="text-xs text-note mt-0.5">{p.side === 'debitor' ? 'Debitor · outgoing' : 'Creditor · incoming'}{p.folder ? ` · ${p.folder}` : ''}</div>
                        <div className={`text-xs mt-0.5 ${ready && !p.likely ? 'text-note' : 'text-warn'}`}>
                          {p.likely ? `Looks like an invoice already in the app: ${p.likely} · ` : ''}{p.cancelled ? 'Marked cancelled in the file name · ' : ''}{p.proforma ? 'Proforma: listed, left out of totals · ' : ''}{p.problem || (p.read.length ? `Read from the file: ${p.read.join(', ')}` : '')}{!ready ? `${p.problem || p.read.length ? ' · ' : ''}Missing: ${missing}` : ''}
                        </div>
                      </td>
                      <td className={cell}><input className={`input ${field} min-w-[170px]`} aria-label="Customer or supplier" value={p.party} onChange={e => up(p.id, { party: e.target.value })} /></td>
                      <td className={cell}><input className={`input ${field} !w-32`} aria-label="Invoice number" value={p.number} onChange={e => up(p.id, { number: e.target.value })} /></td>
                      <td className={cell}><input className={`input ${field} !w-40`} type="date" aria-label="Invoice date" value={p.date} onChange={e => up(p.id, { date: e.target.value })} /></td>
                      <td className={cell}>
                        <div className="flex gap-1">
                          <input className={`input ${field} tnum text-right !w-28`} inputMode="decimal" aria-label="Gross amount" value={p.gross} onChange={e => up(p.id, { gross: e.target.value })} />
                          <select className={`input ${field} !w-[4.75rem]`} aria-label="Currency" value={p.currency} onChange={e => up(p.id, { currency: e.target.value as Currency })}>{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select>
                        </div>
                      </td>
                      <td className={`${cell} whitespace-nowrap`}><button type="button" className="btn btn-ghost btn-sm" title="Not an invoice, or not wanted: this file is not proposed again" onClick={() => setAside(p)}>Not an invoice</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[13px] text-note">{sel.length} of {rows.length} ready to add{known ? ` · ${known} already in the app` : ''}{proformas ? ` · ${proformas} proforma file${proformas === 1 ? '' : 's'} left out` : ''} · check the figures against the file before adding</span>
            <div className="flex gap-2">
              <button type="button" className="btn btn-ghost" title="Everything listed here counts as handled; only files added later are proposed" onClick={setAllAside}>Set all aside</button>
              <button type="button" className="btn btn-ghost" onClick={() => setRows(null)}>Close</button>
              <button type="button" className="btn btn-primary" disabled={!sel.length} onClick={add}>Add {sel.length || ''} invoice{sel.length === 1 ? '' : 's'}</button>
            </div>
          </div>
        </>
      ))}
    </section>
  );
}
