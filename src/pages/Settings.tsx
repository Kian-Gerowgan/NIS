import { useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { emptyData } from '../sample';
import type { Currency, Data, InvoiceFolder, StatementFolder } from '../types';
import { rateOf } from '../types';
import { BANKS } from '../banks';
import { download, longDate, norm, parseAmount, today } from '../util';
import { learnedFrom, learnedType } from '../classify';
import { Segmented, TypeMark, ask, tell } from '../ui';
import { CAN_SERVER_SYNC, NEEDS_GATEWAY, SHARED_TALK, setNexusGateway, setNexusName, setNexusToken, useNexusGateway, useNexusName, useNexusToken } from '../Nexus';

export function Settings() {
  const { data, sync, saveSettings, replace } = useStore();
  const [rates, setRates] = useState({ EUR: String(data.settings.rates.EUR), GBP: String(data.settings.rates.GBP), USD: String(data.settings.rates.USD), CNY: String(data.settings.rates.CNY ?? 0.51), RUB: String(rateOf(data.settings.rates, 'RUB')) });
  const fileIn = useRef<HTMLInputElement>(null);
  const onServer = sync.mode === 'server';
  const hasToken = !!useNexusToken();
  const noToken = onServer && sync.status === 'needs-auth';
  const status: Record<string, string> = {
    off: 'Not connected', idle: 'Up to date', syncing: 'Syncing…', 'needs-auth': 'Sign in again to sync', offline: 'Offline · will sync later', error: 'Sync problem',
  };

  return (
    <div className="flex flex-col gap-6 max-w-3xl">
      <h1 className="m-0 text-2xl font-bold">Settings</h1>

      <section className="bg-card border border-line rounded-xl p-5 flex flex-col gap-3">
        <h2 className="m-0 text-base font-semibold">{onServer ? 'Your data · on your server' : 'Google Drive'}</h2>
        <p className="m-0 text-note text-[13px]">{onServer
          ? 'Your ledger is kept on your own server, next to NEXUS-01, so every device shows the same data and the assistant can read it. The server keeps earlier states. A copy is written to your Google Drive (folder “NIS › NFI”) whenever this device is signed in to Google.'
          : 'Your ledger is saved in your own Google Drive (folder “NIS › NFI”), so phone and computer show the same data. Uploaded statements are stored there too. Nothing is kept on any other server.'}</p>
        <div className="flex flex-wrap items-center gap-3">
          <span className={`text-[13px] font-semibold ${sync.status === 'error' ? 'text-danger' : sync.status === 'idle' ? 'text-pos' : 'text-soft'}`}>{noToken ? (hasToken ? 'The server did not accept the token · disconnect NEXUS-01 below and enter it again' : 'The token is missing · open NEXUS-01 at the top right to enter it') : status[sync.status]}{sync.pending && sync.status === 'idle' ? ' · changes waiting' : ''}</span>
          {sync.lastSync && <span className="text-xs text-note">last sync {new Date(sync.lastSync).toLocaleString()}</span>}
        </div>
        {sync.error && !noToken && <div className="text-[13px] text-danger">{sync.error}</div>}
        <div className="flex flex-wrap gap-2">
          {!sync.connected ? (
            <>
              {CAN_SERVER_SYNC && <button type="button" className="btn btn-primary" onClick={sync.connectServer}>Keep the data on this server</button>}
              <button type="button" className={`btn ${CAN_SERVER_SYNC ? 'btn-ghost' : 'btn-primary'}`} onClick={sync.connect}>Connect Google Drive</button>
            </>
          ) : (
            <>
              <button type="button" className="btn btn-primary" onClick={sync.syncNow}>{!onServer && sync.status === 'needs-auth' ? 'Sign in & sync' : 'Sync now'}</button>
              {!onServer && CAN_SERVER_SYNC && <button type="button" className="btn btn-ghost" onClick={async () => { if (await ask('Move the master copy from Google Drive to this server? What is on the server stays; what only this device has is added. Drive then gets a copy whenever you are signed in to Google.', { ok: 'Move to the server' })) sync.connectServer(); }}>Move to this server</button>}
              <button type="button" className="btn btn-ghost" onClick={async () => { if (await ask(onServer ? 'Stop syncing with the server on this device? Your data stays on the server and on this device.' : 'Disconnect Google Drive on this device? Your data stays in Drive and on this device.')) sync.disconnect(); }}>Disconnect</button>
            </>
          )}
        </div>
        {onServer && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
            <div className="text-[13px]">
              <span className="font-semibold">Copy in Google Drive</span>
              <span className="text-note"> · {sync.driveCopy.at ? `last written ${new Date(sync.driveCopy.at).toLocaleString()}` : 'not written yet'}{sync.driveCopy.pending ? ' · a newer state is waiting' : ''}</span>
            </div>
            {(sync.driveCopy.pending || !sync.googleSignedIn) && <button type="button" className="btn btn-ghost btn-sm" onClick={sync.signInForCopy}>{sync.googleSignedIn ? 'Write the copy now' : 'Sign in to Google'}</button>}
          </div>
        )}
      </section>

      <section className="bg-card border border-line rounded-xl p-5 flex flex-col gap-3">
        <h2 className="m-0 text-base font-semibold">Currencies</h2>
        <label className="label sm:max-w-xs">Settlement and overview in
          <select className="input" value={data.settings.settleCurrency || 'USD'} onChange={e => saveSettings({ ...data.settings, settleCurrency: e.target.value as Currency })}>
            {(['USD', 'AED', 'EUR'] as const).map(c => <option key={c}>{c}</option>)}
          </select>
        </label>
        <h3 className="m-0 text-sm font-semibold mt-2">Exchange rates for totals</h3>
        <p className="m-0 text-note text-[13px]">Used to add up amounts in other currencies in AED. Card payments always use what the bank actually charged.</p>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {(['USD', 'EUR', 'GBP', 'CNY', 'RUB'] as const).map(c => (
            <label key={c} className="label">1 {c} in AED<input className="input tnum" inputMode="decimal" value={rates[c]} onChange={e => setRates(r => ({ ...r, [c]: e.target.value }))} /></label>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => saveSettings({ ...data.settings, rates: { AED: 1, USD: parseAmount(rates.USD) || 3.6725, EUR: parseAmount(rates.EUR) || data.settings.rates.EUR, GBP: parseAmount(rates.GBP) || data.settings.rates.GBP, CNY: parseAmount(rates.CNY) || data.settings.rates.CNY || 0.51, RUB: parseAmount(rates.RUB) || rateOf(data.settings.rates, 'RUB') }, ratesDate: today() })}>Save rates</button>
          <span className="text-xs text-note">Last changed {data.settings.ratesDate ? longDate(data.settings.ratesDate) : '—'}</span>
        </div>
      </section>

      <StatementFolders />
      <InvoiceFolders />

      <SortingRules />

      <OwnAccounts />

      <NexusConnection />

      <section className="bg-card border border-line rounded-xl p-5 flex flex-col gap-3">
        <h2 className="m-0 text-base font-semibold">Backup</h2>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-ghost" onClick={() => download(`nexium-ledger-${today()}.json`, JSON.stringify(data, null, 1))}>Download backup</button>
          <button type="button" className="btn btn-ghost" onClick={() => fileIn.current?.click()}>Restore from backup</button>
          <input ref={fileIn} type="file" accept=".json,application/json" className="hidden" onChange={async e => {
            const f = e.target.files?.[0]; e.target.value = '';
            if (!f) return;
            try {
              const d = JSON.parse(await f.text()) as Data;
              if (d.version !== 1 || !Array.isArray(d.transactions)) throw new Error('Not an NFI backup.');
              if (await ask(`Replace all data with ${f.name} (${d.transactions.length} transactions)?`)) replace({ ...d, sample: false });
            } catch (err: any) { await tell(err.message || String(err)); }
          }} />
        </div>
        {data.sample && (
          <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-line">
            <span className="text-[13px] text-muted">You are looking at demo data.</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={async () => { if (await ask('Remove the demo data and start empty?')) replace(emptyData()); }}>Start empty</button>
          </div>
        )}
      </section>
    </div>
  );
}

/** Whether the assistant has a gateway token in this browser, and the way to remove it. */
function NexusConnection() {
  const { data, deleteItems } = useStore();
  const notes = data.nexusNotes || [];
  const token = useNexusToken();
  const name = useNexusName();
  const gateway = useNexusGateway();
  return (
    <section className="bg-card border border-line rounded-xl p-5 flex flex-col gap-3">
      <div>
        <h2 className="m-0 text-base font-semibold">NEXUS-01</h2>
        <p className="m-0 mt-1 text-[13px] text-note">The assistant talks to your own gateway. Its token is kept in this browser only. Disconnect to remove it, for example before you enter a new one.</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex items-center gap-2 text-[13px]"><span className={`w-2 h-2 rounded-full ${token ? 'bg-nx' : 'bg-white/25'}`} aria-hidden="true" />{token ? 'Connected' : 'Not connected'}</span>
        {token
          ? <button type="button" className="btn btn-ghost btn-sm" onClick={async () => { if (await ask('Remove the gateway token from this browser?')) setNexusToken(''); }}>Disconnect</button>
          : <span className="text-[13px] text-muted">Open NEXUS-01 at the top right to enter the token.</span>}
      </div>
      {NEEDS_GATEWAY && (
        <label className="flex flex-col gap-1 max-w-md">
          <span className="text-xs text-muted">Gateway address</span>
          <input key={gateway} className="input" type="url" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://…" defaultValue={gateway} onBlur={e => setNexusGateway(e.target.value)} />
          <span className="text-xs text-note">Where your gateway answers, starting with https://. Kept in this browser only; it is not part of the published app.</span>
        </label>
      )}
      <label className="flex flex-col gap-1 max-w-xs">
        <span className="text-xs text-muted">Your name</span>
        <input className="input" value={name} onChange={e => setNexusName(e.target.value)} autoComplete="off" />
        <span className="text-xs text-note">NEXUS-01 greets you with it. Kept in this browser only and not sent anywhere.</span>
      </label>
      <div className="flex flex-col gap-1.5 border-t border-line pt-3">
        <span className="text-xs text-muted">What NEXUS-01 keeps in mind · {notes.length} {notes.length === 1 ? 'note' : 'notes'}</span>
        <span className="text-xs text-note">Notes it wrote down while you talked: preferences, corrections, who someone is. They go along with every question, are saved with your data, and so are the same on every device. {SHARED_TALK ? 'The conversation is the same one as in Telegram: your gateway keeps it and starts a new one each morning.' : 'The conversation itself is kept in this browser only.'}</span>
        {notes.length === 0 && <span className="text-[13px] text-muted">Nothing yet. Tell NEXUS-01 what it should remember.</span>}
        {notes.map(n => (
          <div key={n.id} className="flex items-start gap-2 text-[13px]">
            <span className="tnum flex-none text-note">{n.date}</span>
            <span className="flex-1 min-w-0">{n.text}</span>
            <button type="button" className="flex-none text-note underline underline-offset-2 hover:text-danger" onClick={() => deleteItems('nexusNotes', [n.id])}>Forget</button>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Names of your own accounts / group companies: transfers to them are moves, not spending. */
function OwnAccounts() {
  const { data, saveSettings } = useStore();
  const own = data.settings.ownAccounts || [];
  const [text, setText] = useState('');
  const count = data.transactions.filter(t => t.ownTransfer).length;
  const add = () => {
    const v = text.trim();
    if (v.length < 3 || own.some(o => norm(o) === norm(v))) return;
    saveSettings({ ...data.settings, ownAccounts: [...own, v] }); setText('');
  };
  return (
    <section className="bg-card border border-line rounded-xl p-5 flex flex-col gap-3">
      <div>
        <h2 className="m-0 text-base font-semibold">Own accounts</h2>
        <p className="m-0 mt-1 text-[13px] text-note">Transfers to or from these names are moves between your own accounts, not business or private spending. They stay in the list but are left out of every total.{count ? ` ${count} transaction${count === 1 ? '' : 's'} marked.` : ''}</p>
      </div>
      {own.length > 0 && (
        <div className="flex flex-col">
          {own.map(o => (
            <div key={o} className="flex items-center justify-between gap-3 py-2 border-b border-line last:border-0">
              <span className="truncate">{o}</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => saveSettings({ ...data.settings, ownAccounts: own.filter(x => x !== o) })}>Remove</button>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input className="input flex-[1_1_200px]" value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()} placeholder="Name contains… e.g. My Company LLC" />
        <button type="button" className="btn btn-primary" onClick={add} disabled={text.trim().length < 3}>Add</button>
      </div>
    </section>
  );
}

/** "Always" rules you set, and what the app has learned from your choices and the Excel list. */
function SortingRules() {
  const { data, addRule, deleteRule } = useStore();
  const [text, setText] = useState('');
  const [type, setType] = useState<'B' | 'P'>('P');
  const [showAll, setShowAll] = useState(false);
  const learned = useMemo(() => [...learnedFrom(data.transactions).values()].sort((a, b) => (b.B + b.P) - (a.B + a.P) || a.label.localeCompare(b.label)), [data.transactions]);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    data.transactions.forEach(t => { if (t.typeBy === 'rule' || t.typeBy === 'learned') m.set(t.typeBy, (m.get(t.typeBy) || 0) + 1); });
    return m;
  }, [data.transactions]);
  const tone = (t: 'B' | 'P') => (t === 'B' ? 'text-biz-text' : 'text-priv-text');
  const add = () => { if (text.trim().length >= 3) { addRule(text.trim(), type); setText(''); } };
  const shown = showAll ? learned : learned.slice(0, 12);

  return (
    <section className="bg-card border border-line rounded-xl p-5 flex flex-col gap-4">
      <div>
        <h2 className="m-0 text-base font-semibold">Automatic sorting</h2>
        <p className="m-0 mt-1 text-[13px] text-note">Order: your choice by hand › Always rules › Excel list › learned › account default. {counts.get('rule') || 0} transactions sorted by rules, {counts.get('learned') || 0} by what was learned.</p>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="m-0 text-[13px] font-semibold text-soft">ALWAYS</h3>
        <p className="m-0 text-xs text-note">Every transaction whose name contains this text, e.g. “lufthansa” also matches “Deutsche Lufthansa AG”.</p>
        {data.rules.length > 0 && (
          <div className="flex flex-col">
            {data.rules.map(r => (
              <div key={r.id} className="flex items-center justify-between gap-3 py-2 border-b border-line last:border-0">
                <span className="flex items-center gap-2.5 min-w-0"><TypeMark type={r.type} /><span className="truncate">{r.label}</span><span className={`text-xs font-semibold ${tone(r.type)}`}>always {r.type === 'B' ? 'business' : 'private'}</span></span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => deleteRule(r.id)}>Remove</button>
              </div>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <input className="input flex-[1_1_200px]" value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()} placeholder="Name contains… e.g. careem" />
          <Segmented label="Type" value={type} onChange={setType} options={[{ v: 'B', label: 'Business', tone: 'B' }, { v: 'P', label: 'Private', tone: 'P' }]} />
          <button type="button" className="btn btn-primary" onClick={add} disabled={text.trim().length < 3}>Add</button>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="m-0 text-[13px] font-semibold text-soft">LEARNED FROM YOUR CHOICES</h3>
        <p className="m-0 text-xs text-note">Built from transactions you sorted by hand and those matched with the Excel list, per name and direction. When all choices agree, new transactions of that name follow them. When they differ, the app asks you each time.</p>
        {learned.length === 0 ? <p className="m-0 text-[13px] text-muted">Nothing yet.</p> : (
          <div className="flex flex-col">
            {shown.map(l => {
              const t = learnedType(l);
              return (
                <div key={l.key} className="flex items-center justify-between gap-3 py-2 border-b border-line last:border-0 text-[13px]">
                  <span className="flex items-center gap-2.5 min-w-0"><TypeMark type={t || 'U'} /><span className="truncate">{l.label}</span><span className="text-xs text-muted whitespace-nowrap">{l.dir === 'out' ? 'payments' : 'money in'}</span></span>
                  <span className="flex items-center gap-3 whitespace-nowrap">
                    <span className={`text-xs font-semibold ${t ? tone(t) : 'text-muted'}`}>{t ? `${t === 'B' ? 'business' : 'private'} · ${l.B + l.P}×` : `mixed · ${l.B} B / ${l.P} P · asks you`}</span>
                    {t && !data.rules.some(r => r.match === norm(l.label)) && <button type="button" className="btn btn-ghost btn-sm" onClick={() => addRule(l.label, t)}>Make always</button>}
                  </span>
                </div>
              );
            })}
          </div>
        )}
        {learned.length > 12 && <button type="button" className="btn btn-ghost btn-sm self-start" onClick={() => setShowAll(v => !v)}>{showAll ? 'Show fewer' : `Show all ${learned.length}`}</button>}
      </div>
    </section>
  );
}

/** Google Drive folders that "Fetch invoices" reads: outgoing invoices and suppliers' invoices. */
function InvoiceFolders() {
  const { data, saveSettings } = useStore();
  const [rows, setRows] = useState<InvoiceFolder[]>(() => data.settings.invoiceFolders || []);
  const saved = JSON.stringify(rows) === JSON.stringify(data.settings.invoiceFolders || []);
  const up = (i: number, patch: Partial<InvoiceFolder>) => setRows(r => r.map((x, j) => (j === i ? { ...x, ...patch, ...(patch.path != null ? { folderId: undefined } : {}) } : x)));
  return (
    <section className="bg-card border border-line rounded-xl p-5 flex flex-col gap-3">
      <div>
        <h2 className="m-0 text-base font-semibold">Invoice folders</h2>
        <p className="m-0 mt-1 text-[13px] text-note">Folders in your Google Drive with invoice files; subfolders are included, except the ones you name in “Leave out subfolders” (several separated by commas). “Fetch data” in the top bar proposes every invoice there that isn’t in the app yet, and you confirm each one. A file named number_name gives the invoice number and the name; a supplier’s subfolder gives the supplier. The app only reads these folders, it never changes them.</p>
      </div>
      {rows.map((f, i) => (
        <div key={f.id} className="flex flex-wrap items-center gap-2">
          <select className="input !w-auto" value={f.side} aria-label="Kind of invoices" onChange={e => up(i, { side: e.target.value as InvoiceFolder['side'] })}>
            <option value="debitor">Debitor · outgoing</option><option value="creditor">Creditor · incoming</option>
          </select>
          <input className="input flex-[1_1_320px] min-w-0" value={f.path} aria-label="Folder path" placeholder="G:\My Drive\…\Invoices" onChange={e => up(i, { path: e.target.value })} />
          <input className="input flex-[1_1_200px] min-w-0" value={f.skip || ''} aria-label="Subfolders to leave out" placeholder="Leave out subfolders, e.g. Contracts, Old" onChange={e => up(i, { skip: e.target.value || undefined })} />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRows(r => r.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRows(r => [...r, { id: `ifold-${Date.now().toString(36)}`, side: r.some(x => x.side === 'debitor') ? 'creditor' : 'debitor', path: '' }])}>Add folder</button>
        <button type="button" className="btn btn-primary btn-sm" disabled={saved} onClick={() => saveSettings({ ...data.settings, invoiceFolders: rows.filter(r => r.path.trim()) })}>{saved ? 'Saved' : 'Save folders'}</button>
      </div>
    </section>
  );
}

/** Google Drive folders that "Fetch statements" reads, one per bank. */
function StatementFolders() {
  const { data, saveSettings } = useStore();
  const [rows, setRows] = useState<StatementFolder[]>(() => data.settings.statementFolders || []);
  const saved = JSON.stringify(rows) === JSON.stringify(data.settings.statementFolders || []);
  const seen = (data.settings.seenFiles || []).length;
  const up = (i: number, patch: Partial<StatementFolder>) => setRows(r => r.map((x, j) => (j === i ? { ...x, ...patch, ...(patch.path != null ? { folderId: undefined } : {}) } : x)));
  return (
    <section className="bg-card border border-line rounded-xl p-5 flex flex-col gap-3">
      <div>
        <h2 className="m-0 text-base font-semibold">Statement folders</h2>
        <p className="m-0 mt-1 text-[13px] text-note">Folders in your Google Drive with bank statements; subfolders are included, so one folder that holds a folder per bank is enough. The bank is read from each file. “Fetch data” in the top bar lists every file there that isn’t in the app yet. Paste the path as shown on your PC (G:\My Drive\…) or in Drive. The app only reads these folders, it never changes them.</p>
      </div>
      {rows.map((f, i) => (
        <div key={f.id} className="flex flex-wrap items-center gap-2">
          <select className="input !w-auto" value={f.bank} aria-label="Bank" onChange={e => up(i, { bank: e.target.value })}>
            {[...new Set([...BANKS, f.bank])].map(b => <option key={b}>{b}</option>)}
          </select>
          <input className="input flex-[1_1_320px] min-w-0" value={f.path} aria-label="Folder path" placeholder="G:\My Drive\…\Bank Statements" onChange={e => up(i, { path: e.target.value })} />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRows(r => r.filter((_, j) => j !== i))}>Remove</button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRows(r => [...r, { id: `fold-${Date.now().toString(36)}`, bank: 'Wio', path: '' }])}>Add folder</button>
        <button type="button" className="btn btn-primary btn-sm" disabled={saved} onClick={() => saveSettings({ ...data.settings, statementFolders: rows.filter(r => r.path.trim()) })}>{saved ? 'Saved' : 'Save folders'}</button>
      </div>
      {seen > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-3 border-t border-line">
          <span className="text-[13px] text-note flex-[1_1_260px]">{seen} file{seen === 1 ? ' is' : 's are'} left out when fetching: nothing new in them, or a layout the app cannot read yet.</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => saveSettings({ ...data.settings, seenFiles: [] })}>Read all files again</button>
        </div>
      )}
    </section>
  );
}