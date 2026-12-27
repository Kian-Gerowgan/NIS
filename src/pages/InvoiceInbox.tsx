import { useState } from 'react';
import { useStore } from '../store';
import { ask, Empty } from '../ui';
import { likelySame, proposalReady, type Proposal } from '../invoiceFetch';
import { CURRENCIES } from '../types';
import type { Currency, InvoiceRecord } from '../types';
import { parseAmount, uid } from '../util';

export const driveFileUrl = (id: string) => `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`;

/** Review › Invoices: the invoices "Fetch data" read from new files. Each waits here until it is added or set aside. */
export function InvoiceInbox() {
  const { data, patchSettings, saveItems } = useStore();
  const stored = data.settings.invoiceInbox || [];
  /** What was typed into the fields and is not saved yet. */
  const [edits, setEdits] = useState<Record<string, Partial<Proposal>>>({});
  const rows = stored.map(p => ({ ...p, ...edits[p.id] }));
  const likely = (p: Proposal) => { const s = likelySame(data, p); return s ? `${s.number || 'no number'} · ${s.date}` : ''; };
  /** Lines taken out of the selection by hand, and lines that are not preselected but were ticked. */
  const [off, setOff] = useState<Set<string>>(new Set());
  const [on, setOn] = useState<Set<string>>(new Set());
  const [done, setDone] = useState<string | null>(null);

  const preselected = (p: Proposal) => !p.cancelled && !likely(p);
  const isChosen = (p: Proposal) => proposalReady(p) && (preselected(p) ? !off.has(p.id) : on.has(p.id));
  const toggle = (p: Proposal) => {
    const flip = (s: Set<string>) => { const n = new Set(s); n.has(p.id) ? n.delete(p.id) : n.add(p.id); return n; };
    if (preselected(p)) setOff(flip); else setOn(flip);
  };
  const up = (id: string, patch: Partial<Proposal>) => setEdits(e => ({ ...e, [id]: { ...e[id], ...patch } }));
  /** Keeps what was typed, so it is still there after leaving the page. */
  const keep = () => { if (Object.keys(edits).length) { patchSettings(() => ({ invoiceInbox: rows })); setEdits({}); } };
  const leave = (ids: Set<string>, aside: string[] = []) => {
    patchSettings(s => ({ invoiceInbox: rows.filter(p => !ids.has(p.id)), seenInvoiceFiles: [...new Set([...(s.seenInvoiceFiles || []), ...aside])] }));
    setEdits({});
  };

  const setAside = (p: Proposal) => { leave(new Set([p.id]), p.fileIds); setDone(null); };
  const setAllAside = async () => {
    if (!(await ask(`Set all ${rows.length} files aside? They are not proposed again. Nothing is added to the app and nothing changes in Drive.`))) return;
    leave(new Set(rows.map(p => p.id)), rows.flatMap(p => p.fileIds));
    setDone(`Set ${rows.length} file${rows.length === 1 ? '' : 's'} aside.`);
  };
  const sel = rows.filter(isChosen);
  const add = () => {
    if (!sel.length) return;
    const items: InvoiceRecord[] = sel.map(p => ({
      id: uid('inv'), side: p.side, party: p.party.trim(), number: p.number.trim(), date: p.date, currency: p.currency,
      gross: Math.abs(parseAmount(p.gross) || 0), sourceFileId: p.id, ...(p.cancelled ? { cancelled: true } : {}), ...(p.proforma ? { proforma: true } : {}),
    }));
    saveItems('invoiceBook', items);
    leave(new Set(sel.map(p => p.id)));
    setDone(`Added ${items.length} invoice${items.length === 1 ? '' : 's'}.`);
  };

  if (!rows.length) {
    return (
      <div className="flex flex-col gap-3">
        {done && <div className="text-[13px] text-earn-strong" role="status">{done}</div>}
        <Empty title="No invoices to check">New invoice files from your Drive folders appear here after “Fetch data”.</Empty>
      </div>
    );
  }

  const cell = 'px-2 py-2 border-t border-line2 align-top';
  const field = '!h-9 !px-2 text-[13px]';
  return (
    <section className="bg-card border border-line rounded-xl overflow-hidden">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 py-2.5 border-b border-line">
        <div className="text-base font-bold">Invoices to check</div>
        <div className="text-[13px] text-note">From your Drive folders · nothing is added before you confirm</div>
      </div>
      {done && <div className="px-4 pt-3 text-[13px] text-earn-strong" role="status">{done}</div>}
      <div className="overflow-auto" onBlur={keep}>
        <table className="w-full min-w-[980px] border-collapse text-[13px] [&_tr>*:first-child]:pl-4 [&_tr>*:last-child]:pr-3">
          <thead><tr className="text-left text-xs text-muted">
            <th className="px-2 py-2.5 w-8"><span className="sr-only">Add</span></th>
            <th className="px-2 py-2.5">File</th>
            <th className="px-2 py-2.5">Customer / supplier</th>
            <th className="px-2 py-2.5">Number</th>
            <th className="px-2 py-2.5">Invoice date</th>
            <th className="px-2 py-2.5">Gross</th>
            <th className="px-2 py-2.5"><span className="sr-only">Set aside</span></th>
          </tr></thead>
          <tbody>
            {rows.map(p => {
              const ready = proposalReady(p);
              const like = likely(p);
              const missing = [!p.party.trim() && 'name', !p.date && 'date', !(parseAmount(p.gross) ?? 0) && 'amount'].filter(Boolean).join(', ');
              return (
                <tr key={p.id}>
                  <td className={cell}><input type="checkbox" className="w-4 h-4 mt-2.5" disabled={!ready} checked={isChosen(p)} onChange={() => toggle(p)} aria-label={`Add ${p.fileName}`} /></td>
                  <td className={`${cell} max-w-[260px]`}>
                    <a href={driveFileUrl(p.id)} target="_blank" rel="noopener noreferrer" className="font-semibold text-ink underline underline-offset-2 break-words">{p.fileName}</a>
                    <div className="text-xs text-note mt-0.5">{p.side === 'debitor' ? 'Debitor · outgoing' : 'Creditor · incoming'}{p.folder ? ` · ${p.folder}` : ''}</div>
                    <div className={`text-xs mt-0.5 ${ready && !like ? 'text-note' : 'text-warn'}`}>
                      {like ? `Looks like an invoice already in the app: ${like} · ` : ''}{p.cancelled ? 'Marked cancelled in the file name · ' : ''}{p.problem || (p.read.length ? `Read from the file: ${p.read.join(', ')}` : '')}{!ready ? `${p.problem || p.read.length ? ' · ' : ''}Missing: ${missing}` : ''}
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
                  <td className={`${cell} whitespace-nowrap text-right`}><button type="button" className="btn btn-ghost btn-sm" title="Not an invoice, or not wanted: this file is not proposed again" onClick={() => setAside(p)}>Not an invoice</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-line">
        <span className="text-[13px] text-note">{sel.length} of {rows.length} ready to add · check the figures against the file before adding</span>
        <div className="flex gap-2">
          <button type="button" className="btn btn-ghost" title="Everything listed here counts as handled; only files added later are proposed" onClick={setAllAside}>Set all aside</button>
          <button type="button" className="btn btn-primary" disabled={!sel.length} onClick={add}>Add {sel.length || ''} invoice{sel.length === 1 ? '' : 's'}</button>
        </div>
      </div>
    </section>
  );
}
