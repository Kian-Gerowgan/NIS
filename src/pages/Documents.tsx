import { useState } from 'react';
import { useStore } from '../store';
import type { DocRecord } from '../types';
import { Empty, Icon, Modal, ask } from '../ui';
import { longDate, today, uid } from '../util';

const GROUPS = ['Company', 'Contracts', 'Personal'];
const shortLong = (iso: string) => longDate(iso).slice(5);

/** Where a document stands today: valid, close to its expiry (within its reminder), expired, or without an expiry. */
export function docState(x: DocRecord, now = today()): { state: 'none' | 'ok' | 'soon' | 'expired'; days: number } {
  if (!x.expires) return { state: 'none', days: Infinity };
  const days = Math.round((Date.parse(x.expires + 'T12:00:00Z') - Date.parse(now + 'T12:00:00Z')) / 86400000);
  return { state: days < 0 ? 'expired' : days <= (x.remindDays ?? 60) ? 'soon' : 'ok', days };
}

/** Important papers with their expiry dates. The files stay in the user's own Drive; only the link is kept here. */
export function Documents() {
  const { data } = useStore();
  const docs = data.documents || [];
  const [edit, setEdit] = useState<DocRecord | null | undefined>(undefined);
  const rows = docs.map(x => ({ x, st: docState(x) }));
  const soon = rows.filter(r => r.st.state === 'soon').sort((a, b) => a.st.days - b.st.days);
  const expired = rows.filter(r => r.st.state === 'expired');
  const noLink = docs.filter(x => !x.url).length;
  const groups = [...new Set([...GROUPS.filter(g => docs.some(x => x.group === g)), ...docs.map(x => x.group)])];
  const agreements = new Map((data.agreements || []).map(a => [a.id, a.title]));
  const tone = { none: 'text-note', ok: 'text-pos', soon: 'text-warn', expired: 'text-danger' };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap justify-between items-start gap-3">
        <div>
          <h1 className="m-0 text-2xl font-bold">Documents</h1>
          <div className="text-note mt-1">Important papers with their expiry dates. The files stay in your Drive.</div>
        </div>
        <button type="button" className="btn btn-ghost" onClick={() => setEdit(null)}>{Icon.plus}Add document</button>
      </div>

      {docs.length === 0 ? <Empty title="No documents yet">Add your licence, contracts and IDs with their expiry dates and a link to the file.</Empty> : <>
        <div className="kpi-cols">
          <div className="kpi"><div className="kpi-label">Documents</div><div className="kpi-value">{docs.length}</div><div className="kpi-sub">in {groups.length} {groups.length === 1 ? 'group' : 'groups'}</div></div>
          <div className="kpi"><div className="kpi-label">Expiring soon</div><div className={`kpi-value ${soon.length ? 'text-warn' : ''}`}>{soon.length}</div><div className="kpi-sub">{soon.length ? `next: ${shortLong(soon[0].x.expires!)}` : 'none within the reminder'}</div></div>
          <div className="kpi"><div className="kpi-label">Expired</div><div className={`kpi-value ${expired.length ? 'text-danger' : ''}`}>{expired.length}</div><div className="kpi-sub">{expired.length ? 'needs renewal' : 'none'}</div></div>
          <div className="kpi"><div className="kpi-label">Without a link</div><div className="kpi-value">{noLink}</div><div className="kpi-sub">{noLink ? 'file not attached yet' : 'all attached'}</div></div>
        </div>

        {groups.map(g => (
          <section key={g} className="flex flex-col gap-2">
            <h2 className="m-0 text-sm font-semibold text-muted">{g.toUpperCase()}</h2>
            <div className="bg-card border border-line rounded-xl overflow-hidden">
              {rows.filter(r => r.x.group === g).sort((a, b) => a.st.days - b.st.days || a.x.name.localeCompare(b.x.name)).map(({ x, st }) => (
                <div key={x.id} className="grid grid-cols-2 sm:grid-cols-[minmax(0,1.6fr)_1fr_1.2fr_auto] gap-x-4 gap-y-1 items-center px-4 py-3 border-b border-line2 last:border-0">
                  <button type="button" className="col-span-2 sm:col-span-1 min-w-0 text-left hover:underline" onClick={() => setEdit(x)}>
                    <span className="block font-semibold">{x.name}</span>
                    <span className="block text-xs text-note">{[x.kind, x.number && `No. ${x.number}`, x.agreementId && agreements.has(x.agreementId) && `contract of “${agreements.get(x.agreementId)}”`].filter(Boolean).join(' · ') || '—'}</span>
                  </button>
                  <div><div className="text-xs text-note">Issued</div><div className="text-[13px]">{x.issued ? shortLong(x.issued) : '—'}</div></div>
                  <div><div className="text-xs text-note">Expires</div><div className={`text-[13px] ${tone[st.state]}`}>{x.expires ? `${shortLong(x.expires)}${st.state === 'expired' ? ' · expired' : st.state === 'soon' ? ` · ${st.days} ${st.days === 1 ? 'day' : 'days'}` : ''}` : 'no expiry'}</div></div>
                  <div className="col-span-2 sm:col-span-1 sm:text-right">
                    {x.url ? <a href={x.url} target="_blank" rel="noopener noreferrer" className="text-[13px] font-semibold text-nfi hover:underline">Open ↗</a>
                      : <button type="button" className="text-[13px] text-note hover:underline" onClick={() => setEdit(x)}>Add link</button>}
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))}
      </>}
      {edit !== undefined && <DocEditor doc={edit || undefined} groups={[...new Set([...GROUPS, ...groups])]} onClose={() => setEdit(undefined)} />}
    </div>
  );
}

function DocEditor({ doc, groups, onClose }: { doc?: DocRecord; groups: string[]; onClose: () => void }) {
  const { data, saveItem, deleteItems } = useStore();
  const [x, setX] = useState<DocRecord>(doc || { id: uid('doc'), name: '', group: 'Company' });
  const text = (k: 'kind' | 'number' | 'issued' | 'expires' | 'url' | 'note' | 'agreementId') => ({ value: x[k] || '', onChange: (ev: { target: { value: string } }) => setX({ ...x, [k]: ev.target.value || undefined }) });
  return (
    <Modal title={doc ? 'Edit document' : 'Add document'} onClose={onClose}>
      <form className="grid grid-cols-2 gap-3" onSubmit={ev => { ev.preventDefault(); if (x.name.trim()) { saveItem('documents', { ...x, name: x.name.trim(), group: x.group.trim() || 'Company' }); onClose(); } }}>
        <label className="label col-span-2">Name<input className="input" value={x.name} onChange={ev => setX({ ...x, name: ev.target.value })} placeholder="Trade licence" required /></label>
        <label className="label">Group<input className="input" list="doc-groups" value={x.group} onChange={ev => setX({ ...x, group: ev.target.value })} required /><datalist id="doc-groups">{groups.map(g => <option key={g} value={g} />)}</datalist></label>
        <label className="label">Kind<input className="input" {...text('kind')} placeholder="Licence" /></label>
        <label className="label">Number (optional)<input className="input" {...text('number')} /></label>
        <label className="label">Remind me, days before<input className="input tnum" type="number" min={0} max={365} value={x.remindDays ?? 60} onChange={ev => setX({ ...x, remindDays: ev.target.value === '' ? undefined : Math.max(0, Number(ev.target.value)) })} /></label>
        <label className="label">Issued<input className="input" type="date" {...text('issued')} /></label>
        <label className="label">Expires (optional)<input className="input" type="date" {...text('expires')} /></label>
        <label className="label col-span-2">Link to the file in Drive<input className="input" type="url" {...text('url')} placeholder="https://drive.google.com/…" /></label>
        {(data.agreements || []).length > 0 && (
          <label className="label col-span-2">Contract of an agreement (optional)
            <select className="input" {...text('agreementId')}><option value="">None</option>{(data.agreements || []).map(a => <option key={a.id} value={a.id}>{a.title}</option>)}</select>
          </label>
        )}
        <label className="label col-span-2">Note<input className="input" {...text('note')} /></label>
        <div className="col-span-2 flex justify-between gap-2 pt-2">
          {doc ? <button type="button" className="btn btn-ghost !text-danger" onClick={async () => { if (await ask('Delete this entry? The file in your Drive is not touched.')) { deleteItems('documents', [doc.id]); onClose(); } }}>Delete</button> : <span />}
          <div className="flex gap-2"><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button type="submit" className="btn btn-primary">Save</button></div>
        </div>
      </form>
    </Modal>
  );
}
