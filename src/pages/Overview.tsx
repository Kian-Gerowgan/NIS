import { useMemo, useState, type ReactNode } from 'react';
import { useStore } from '../store';
import { docState } from './Documents';
import { U } from './Shipments';
import { allDeals, cashflow, convert, dueMonths, earningsInYear, settlement, settleCur, spendInYear } from '../finance';
import { bankOf } from '../banks';
import { CURRENCIES, type Account, type Currency, type Invoice } from '../types';
import { EARN_BOX, Icon, Modal, Segmented, ask } from '../ui';
import { longDate, money, monthLabel, parseAmount, shortDate, today, uid } from '../util';
import type { Page } from '../App';
import { CompanyStatus } from './Company';
import { NewsEntry, sortNews } from './News';

const BANK_NAME: Record<string, string> = { NBD: 'Emirates NBD', UBL: 'UBL', Wio: 'Wio' };
const BANK_ORDER = ['NBD', 'UBL', 'Wio'];

/** Start page. Business (Nexium) first: bank balances, receivables and payables, cash flow.
 *  Then the private part: fixed income, earnings, private spending and the settlement with Nexium. */
export function Overview({ go }: { go: (p: Page) => void }) {
  const { data } = useStore();
  const [hidden, setHidden] = useState<{ biz?: boolean; priv?: boolean }>(() => { try { return JSON.parse(localStorage.getItem('nl:ov:hidden') || '{}'); } catch { return {}; } });
  const toggle = (k: 'biz' | 'priv') => setHidden(h => { const n = { ...h, [k]: !h[k] }; try { localStorage.setItem('nl:ov:hidden', JSON.stringify(n)); } catch { /* ignore */ } return n; });
  // Company view: what concerns Nexium only, for showing to others. Everything: with the reminders and the private part.
  const [view, setViewState] = useState<'company' | 'all'>(() => { try { return localStorage.getItem('nl:ov:view') === 'company' ? 'company' : 'all'; } catch { return 'all'; } });
  const setView = (v: 'company' | 'all') => { setViewState(v); try { localStorage.setItem('nl:ov:view', v); } catch { /* ignore */ } window.dispatchEvent(new Event('nl:view')); };
  const meeting = view === 'company';
  const thisMonth = today().slice(0, 7);
  const cur = settleCur(data);
  const rates = data.settings.rates;
  const s = settlement(data);
  const review = data.transactions.filter(t => t.type === 'U' && !t.internal).length;
  const docsDue = (data.documents || []).map(x => ({ x, st: docState(x) })).filter(r => r.st.state === 'soon' || r.st.state === 'expired').sort((p, q) => p.st.days - q.st.days);
  const sources = data.incomeSources || [];
  const dueNow = sources.filter(src => dueMonths(src, thisMonth).includes(thisMonth));
  const lateList = sources.flatMap(src => dueMonths(src, thisMonth).filter(m => m < thisMonth && !src.received[m]));
  const late = new Set(lateList).size; // months that are over and not fully received
  const openItems = (data.openItems || []).filter(i => !i.done);

  // Periods for the private panels: all time or one year.
  const years = useMemo(() => {
    const ys = new Set<string>([today().slice(0, 4)]);
    allDeals(data).forEach(d => ys.add(d.date.slice(0, 4)));
    sources.forEach(src => Object.keys(src.received).forEach(m => ys.add(m.slice(0, 4))));
    data.transactions.forEach(t => ys.add(t.date.slice(0, 4)));
    return [...ys].sort().reverse();
  }, [data.deals, sources, data.transactions]);
  const [earnYear, setEarnYear] = useState(today().slice(0, 4));
  const [spendYear, setSpendYear] = useState(today().slice(0, 4));
  const earn = earningsInYear(data, earnYear === 'all' ? '' : earnYear);
  const privSpend = spendInYear(data, spendYear === 'all' ? '' : spendYear, 'P');
  const yearSelect = (value: string, onChange: (v: string) => void, label: string, tone: 'earn' | 'priv') => (
    <select className={`input in-panel in-${tone} !h-8 !w-auto !text-xs`} value={value} aria-label={label} onChange={e => onChange(e.target.value)}>
      <option value="all">All time</option>
      {years.map(y => <option key={y} value={y}>{y}</option>)}
    </select>
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="m-0 text-2xl font-bold">Overview</h1>
          <div className="text-soft mt-1">{longDate(today())}</div>
        </div>
        <Segmented label="What the overview shows" value={view} onChange={setView} options={[{ v: 'company', label: 'Company view' }, { v: 'all', label: 'Everything' }]} />
      </div>

      {!meeting && (review > 0 || late > 0) && (
        <div className="flex flex-col sm:flex-row gap-2">
          {review > 0 && <button type="button" onClick={() => go('review')} className="flex-1 flex items-center justify-between gap-3 p-3.5 px-4 bg-card border border-edge rounded-xl text-left"><span><b>{review}</b> transaction{review === 1 ? '' : 's'} to sort into business / private</span><span className="text-biz-text font-semibold text-[13px]">Review ›</span></button>}
          {late > 0 && <button type="button" onClick={() => { location.hash = 'income'; }} className="flex-1 flex items-center justify-between gap-3 p-3.5 px-4 bg-card border border-edge rounded-xl text-left"><span><b>{late}</b> month{late === 1 ? '' : 's'} of fixed income not fully received ({lateList.length} payment{lateList.length === 1 ? '' : 's'} open)</span><span className="text-biz-text font-semibold text-[13px]">Income ›</span></button>}
        </div>
      )}

      {!meeting && docsDue.length > 0 && (
        <button type="button" onClick={() => go('documents')} className="border glass glass-warn rounded-xl p-3.5 px-4 text-left">
          <span className="block font-semibold text-warn">{[docsDue.filter(r => r.st.state === 'soon').length && `${docsDue.filter(r => r.st.state === 'soon').length} expiring soon`, docsDue.filter(r => r.st.state === 'expired').length && `${docsDue.filter(r => r.st.state === 'expired').length} expired`].filter(Boolean).join(', ')} · documents</span>
          <span className="block text-xs text-note mt-0.5">{docsDue.slice(0, 4).map(r => `${r.x.name} · ${r.st.state === 'expired' ? 'expired' : `${r.st.days} days`}`).join('  ·  ')}{docsDue.length > 4 ? '  ·  …' : ''} ›</span>
        </button>
      )}

      {/* ---------- Business ---------- */}
      {!meeting && <SectionHead tone="biz" hidden={!!hidden.biz} onToggle={() => toggle('biz')}>Business · Nexium</SectionHead>}
      {(meeting || !hidden.biz) && <>
        <CompanyStatus go={go} meeting={meeting} />
        {(data.news || []).length > 0 && (
          <section className="bg-card border border-line rounded-xl px-4 pt-3 pb-1">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="m-0 text-xs font-semibold tracking-[.08em] uppercase text-note">Latest news</h2>
              <a href="#news" onClick={() => window.scrollTo(0, 0)} className="text-[13px] text-note underline underline-offset-2">News room</a>
            </div>
            {sortNews(data.news || []).slice(0, 3).map(n => <NewsEntry key={n.id} n={n} compact />)}
          </section>
        )}
        <BankBalances go={go} />
        {!meeting && <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          <Invoices kind="receivable" />
          <Invoices kind="payable" />
        </div>}
        <Cashflow />
      </>}

      {/* ---------- Private ---------- */}
      {!meeting && <SectionHead tone="earn" hidden={!!hidden.priv} onToggle={() => toggle('priv')}>Private · you</SectionHead>}
      {!meeting && hidden.priv && (
        <button type="button" onClick={() => toggle('priv')} className="bg-card border border-line rounded-xl px-4 py-3 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-left text-[13px]">
          <span>Earned {today().slice(0, 4)} <b className="tnum">{money(earningsInYear(data, today().slice(0, 4)).total)} {cur}</b></span>
          <span>Private spending {today().slice(0, 4)} <b className="tnum">{money(spendInYear(data, today().slice(0, 4), 'P'))} {cur}</b></span>
          <span>Settlement with Nexium <b className={`tnum ${s.balance < 0 ? 'text-danger' : 'text-earn-strong'}`}>{money(s.balance, true)} {s.cur}</b></span>
          <span className="text-note underline underline-offset-2">Show</span>
        </button>
      )}
      {!meeting && !hidden.priv && <>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <section className={`border rounded-xl p-4 flex flex-col gap-2 ${EARN_BOX}`}>
          <div className="flex justify-between items-center"><h2 className="m-0 text-sm font-semibold text-earn">Fixed Income / month</h2><a href="#income" className="text-[13px] font-semibold text-earn no-underline">All ›</a></div>
          {dueNow.length === 0 ? <div className="text-[13px] text-soft">No fixed income set up yet.</div> : <>
            {dueNow.map(src => (
              <div key={src.id} className="flex justify-between items-center gap-3 text-[13px]">
                <span>{src.name}</span>
                <span className="whitespace-nowrap tnum">{money(src.amount)} <span className="text-xs text-note">{src.currency}</span></span>
              </div>
            ))}
            <div className="border-t-2 border-earn/30 mt-1 pt-2 flex flex-col gap-1">
              {(['USD', 'EUR'] as const).map(c => {
                const other = c === 'USD' ? 'EUR' : 'USD';
                return (
                  <div key={c} className="flex justify-between items-center gap-3 text-[13px]">
                    <span>Total {c}<span className="ml-2 text-xs text-note">rate 1 {other} = {convert(1, other, c, rates).toFixed(4)} {c}</span></span>
                    <span className="whitespace-nowrap tnum">≈ {money(dueNow.reduce((sum, src) => sum + convert(src.amount, src.currency, c, rates), 0))} <span className="text-xs text-note">{c}</span></span>
                  </div>
                );
              })}
            </div>
          </>}
        </section>
        <section className="bg-card border border-line rounded-xl p-4 flex flex-col gap-2">
          <div className="flex justify-between items-center"><h2 className="m-0 text-sm font-semibold">To be settled</h2><button type="button" className="text-[13px] font-semibold text-biz-text" onClick={() => go('settlement')}>All ›</button></div>
          {openItems.length === 0 ? <div className="text-[13px] text-soft">Nothing open.</div> : openItems.slice(0, 5).map(i => (
            <div key={i.id} className="flex justify-between items-center gap-3 text-[13px]"><span className="truncate">{i.title}</span><span className="whitespace-nowrap tnum">{money(i.amount)} {i.currency}</span></div>
          ))}
          {openItems.length > 5 && <div className="text-xs text-soft">+ {openItems.length - 5} more</div>}
        </section>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        <section className={`border rounded-xl p-4 flex flex-col gap-1 min-w-0 ${EARN_BOX}`}>
          <div className="flex justify-between items-center gap-2"><h2 className="m-0 text-sm font-semibold text-earn">Earned</h2>{yearSelect(earnYear, setEarnYear, 'Earned: period', 'earn')}</div>
          <div className="kpi-value text-earn-strong whitespace-nowrap mt-1">{money(earn.total)} <span className="kpi-unit">{cur}</span></div>
          <div className="mt-1.5 flex flex-col gap-1 text-[13px]">
            <div className="flex justify-between gap-3"><span>Fixed</span><span className="tnum whitespace-nowrap">{money(earn.fixed)} <span className="text-xs text-note">{cur}</span></span></div>
            <div className="flex justify-between gap-3"><span>Projects</span><span className="tnum whitespace-nowrap">{money(earn.commissions)} <span className="text-xs text-note">{cur}</span></span></div>
          </div>
        </section>

        <section className="border rounded-xl p-4 flex flex-col gap-1 min-w-0 glass glass-priv">
          <div className="flex justify-between items-center gap-2"><h2 className="m-0 text-sm font-semibold text-priv-strong">Private spending</h2>{yearSelect(spendYear, setSpendYear, 'Private spending: period', 'priv')}</div>
          <div className="kpi-value text-priv-strong whitespace-nowrap mt-1">{money(privSpend)} <span className="kpi-unit">{cur}</span></div>
          <div className="mt-1.5 text-[13px] text-note">incl. fees · Excel list + bank statements</div>
        </section>

        <button type="button" onClick={() => go('settlement')} className={`text-left border rounded-xl p-4 flex flex-col gap-1 min-w-0 md:col-span-2 xl:col-span-1 ${s.balance < 0 ? 'glass glass-danger' : EARN_BOX}`}>
          <div className="flex justify-between items-center gap-2"><h2 className={`m-0 text-sm font-semibold ${s.balance < 0 ? 'text-[#F1C6C2]' : 'text-earn'}`}>Settlement with Nexium</h2><span className="text-xs text-soft">{s.balance < 0 ? 'you owe Nexium' : 'Nexium owes you'} ›</span></div>
          <div className={`kpi-value whitespace-nowrap mt-1 ${s.balance < 0 ? 'text-danger' : 'text-earn-strong'}`}>{money(s.balance, true)} <span className="kpi-unit">{s.cur}</span></div>
          <div className="mt-1.5 flex flex-col gap-1 text-[13px]">
            <div className="flex justify-between gap-3"><span>Project earnings</span><span className="tnum whitespace-nowrap text-earn-strong">{money(s.commissions, true)} <span className="text-xs">{s.cur}</span></span></div>
            <div className="flex justify-between gap-3"><span>Private spendings</span><span className="tnum whitespace-nowrap text-priv-strong">{money(s.privateExcel + s.privateBank, true)} <span className="text-xs">{s.cur}</span></span></div>
            {s.entries !== 0 && <div className="flex justify-between gap-3"><span>Other lines</span><span className="tnum whitespace-nowrap">{money(s.entries, true)} <span className="text-xs">{s.cur}</span></span></div>}
          </div>
          <div className="text-xs text-note mt-1">All time · fixed income is not part of it</div>
        </button>
      </div>
      </>}
    </div>
  );
}

function SectionHead({ tone, hidden, onToggle, children }: { tone: 'biz' | 'earn'; hidden: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 mt-3">
      <span className={`w-1 h-5 ${tone === 'biz' ? 'bg-biz' : 'bg-earn'}`} aria-hidden="true" />
      <h2 className={`m-0 text-[13px] font-semibold tracking-[.14em] uppercase ${tone === 'biz' ? 'text-biz-strong' : 'text-earn'}`}>{children}</h2>
      <button type="button" aria-pressed={hidden} aria-label={hidden ? 'Show this section' : 'Hide this section'} title={hidden ? 'Show' : 'Hide'} onClick={onToggle}
        className={`w-8 h-8 -my-1.5 flex-none rounded-md flex items-center justify-center hover:bg-sel [&_svg]:w-[18px] [&_svg]:h-[18px] ${hidden ? 'text-muted hover:text-ink' : tone === 'biz' ? 'text-biz-text' : 'text-earn'}`}>
        {hidden ? Icon.eyeOff : Icon.eye}
      </button>
      {hidden && <span className="text-xs text-muted">hidden</span>}
      <span className="flex-1 border-t border-line" aria-hidden="true" />
    </div>
  );
}

/* ---------- Bank balances ---------- */

function BankBalances({ go }: { go: (p: Page) => void }) {
  const { data } = useStore();
  const rates = data.settings.rates;
  const accounts = data.accounts.filter(a => a.kind === 'bank' && !a.closed);
  const groups = useMemo(() => {
    const g = new Map<string, Account[]>();
    accounts.forEach(a => { const b = bankOf(a) || 'Other'; g.set(b, [...(g.get(b) || []), a]); });
    const rank = (b: string) => { const i = BANK_ORDER.indexOf(b); return i < 0 ? 99 : i; };
    return [...g.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
  }, [accounts]);
  const total = accounts.reduce((sum, a) => sum + convert(a.balance || 0, a.currency, 'USD', rates), 0);
  const others = [...new Set(accounts.map(a => a.currency))].filter(c => c !== 'USD');

  return (
    <section className="border glass glass-biz rounded-xl overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-biz-edge/60">
        <h2 className="m-0 text-sm font-semibold text-biz-strong">Bank balances</h2>
        <button type="button" className="text-[13px] font-semibold text-biz-text" onClick={() => go('accounts')}>Accounts ›</button>
      </div>
      {accounts.length === 0 ? <div className="px-4 py-4 text-[13px] text-soft">No bank accounts yet. Add them under Accounts.</div> : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2">
            {groups.map(([bank, list]) => (
              <div key={bank} className="px-4 py-3 md:odd:border-r border-biz-edge/40 flex flex-col gap-1.5">
                <div className="text-xs font-semibold tracking-wider text-biz-text uppercase">{BANK_NAME[bank] || bank}</div>
                {list.map(a => (
                  <div key={a.id} className="flex items-baseline justify-between gap-3">
                    <span className="text-[13px]">{a.currency} account{a.balance != null && <span className="ml-2 text-xs text-note">as of {a.balanceDate ? shortDate(a.balanceDate) : '—'}</span>}</span>
                    {a.balance != null
                      ? <span className="text-[15px] font-semibold tnum whitespace-nowrap">{money(a.balance)} <span className="text-xs text-note">{a.currency}</span></span>
                      : <span className="text-xs text-note">no balance yet</span>}
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div className="px-4 py-3 border-t-2 border-biz-edge flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <span className="text-[13px]">Total<span className="ml-2 text-xs text-note">{others.length ? `rates ${others.map(c => (c === 'AED' ? `1 USD = ${convert(1, 'USD', 'AED', rates).toFixed(4)} AED` : `1 ${c} = ${convert(1, c, 'USD', rates).toFixed(4)} USD`)).join(' · ')}` : ''}</span></span>
            <span className="text-[19px] font-semibold tnum text-biz-strong whitespace-nowrap">≈ {money(total)} <span className="text-sm">USD</span></span>
          </div>
        </>
      )}
    </section>
  );
}

/* ---------- Receivables and payables ---------- */

function Invoices({ kind }: { kind: Invoice['kind'] }) {
  const { data } = useStore();
  const [edit, setEdit] = useState<Invoice | null | undefined>(undefined);
  const list = (data.invoices || []).filter(i => i.kind === kind && !i.done).sort((a, b) => (a.date < b.date ? -1 : 1));
  const total = list.reduce((sum, i) => sum + convert(i.amount, i.currency, 'USD', data.settings.rates), 0);
  const title = kind === 'receivable' ? 'Receivables' : 'Payables';
  return (
    <section className="border glass glass-biz rounded-xl overflow-hidden min-w-0">
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-biz-edge/60">
        <div><h2 className="m-0 text-sm font-semibold text-biz-strong">{title}</h2><div className="text-xs text-note">Entered by hand, in addition to the Invoices page</div></div>
        <button type="button" className="btn btn-ghost btn-sm in-panel in-biz" onClick={() => setEdit(null)}>{Icon.plus}Add</button>
      </div>
      {list.length === 0 ? <div className="px-4 py-4 text-[13px] text-soft">Nothing open.</div> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[460px] border-collapse text-[13px] tnum">
            <thead><tr className="text-xs text-soft text-left">
              <th className="px-4 py-2 font-semibold">Due</th><th className="px-4 py-2 font-semibold">{kind === 'receivable' ? 'Customer' : 'Supplier'} · invoice #</th>
              <th className="px-4 py-2 font-semibold">Comment</th><th className="px-4 py-2 font-semibold text-right">Amount</th>
            </tr></thead>
            <tbody>
              {list.map(i => (
                <tr key={i.id} className="border-t border-biz-edge/30 cursor-pointer hover:bg-biz/20" onClick={() => setEdit(i)}>
                  <td className={`px-4 py-2.5 whitespace-nowrap ${i.date < today() ? 'text-danger' : 'text-soft'}`} title={i.date < today() ? 'Overdue' : undefined}>{shortDate(i.date)} {i.date.slice(0, 4)}</td>
                  <td className="px-4 py-2.5"><div className="font-semibold">{i.party}</div>{i.invoice && <div className="text-xs text-soft">{i.invoice}</div>}</td>
                  <td className="px-4 py-2.5 text-soft">{i.note || ''}</td>
                  <td className="px-4 py-2.5 text-right font-semibold whitespace-nowrap text-biz-strong">{money(i.amount)} {i.currency}</td>
                </tr>
              ))}
              <tr className="border-t-2 border-biz-edge"><td className="px-4 py-2.5" colSpan={3}>Total</td><td className="px-4 py-2.5 text-right font-semibold whitespace-nowrap text-biz-strong">≈ {money(total)} USD</td></tr>
            </tbody>
          </table>
        </div>
      )}
      {edit !== undefined && <InvoiceEditor kind={kind} invoice={edit || undefined} onClose={() => setEdit(undefined)} />}
    </section>
  );
}

function InvoiceEditor({ kind, invoice, onClose }: { kind: Invoice['kind']; invoice?: Invoice; onClose: () => void }) {
  const { saveItem, deleteItems } = useStore();
  const [i, setI] = useState<Invoice>(invoice || { id: uid('inv'), kind, party: '', amount: 0, currency: 'USD', date: today() });
  const [amount, setAmount] = useState(invoice ? String(invoice.amount) : '');
  const what = kind === 'receivable' ? 'receivable' : 'payable';
  return (
    <Modal title={invoice ? `Edit ${what}` : `Add ${what}`} onClose={onClose}>
      <form className="grid grid-cols-2 gap-3" onSubmit={ev => { ev.preventDefault(); const a = parseAmount(amount); if (i.party.trim() && a) { saveItem('invoices', { ...i, party: i.party.trim(), amount: Math.abs(a) }); onClose(); } }}>
        <label className="label col-span-2">{kind === 'receivable' ? 'Customer' : 'Supplier'}<input className="input" value={i.party} onChange={ev => setI({ ...i, party: ev.target.value })} required autoFocus /></label>
        <label className="label">Invoice #<input className="input" value={i.invoice || ''} onChange={ev => setI({ ...i, invoice: ev.target.value || undefined })} /></label>
        <label className="label">Due date<input className="input" type="date" value={i.date} onChange={ev => setI({ ...i, date: ev.target.value })} required /></label>
        <label className="label">Amount<input className="input tnum" inputMode="decimal" value={amount} onChange={ev => setAmount(ev.target.value)} required /></label>
        <label className="label">Currency<select className="input" value={i.currency} onChange={ev => setI({ ...i, currency: ev.target.value as Currency })}>{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></label>
        <label className="label col-span-2">Comment<input className="input" value={i.note || ''} onChange={ev => setI({ ...i, note: ev.target.value || undefined })} /></label>
        <label className="col-span-2 flex items-center gap-2 text-[13px] text-soft"><input type="checkbox" className="w-4 h-4" checked={!!i.done} onChange={ev => setI({ ...i, done: ev.target.checked || undefined })} />{kind === 'receivable' ? 'Received' : 'Paid'} (no longer listed)</label>
        <div className="col-span-2 flex justify-between gap-2 pt-2">
          {invoice ? <button type="button" className="btn btn-ghost !text-danger" onClick={async () => { if (await ask(`Delete this ${what}?`)) { deleteItems('invoices', [invoice.id]); onClose(); } }}>Delete</button> : <span />}
          <div className="flex gap-2"><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button type="submit" className="btn btn-primary">Save</button></div>
        </div>
      </form>
    </Modal>
  );
}

/* ---------- Cash flow ---------- */

/** Net cash flow per month: a bar up when more came in than went out, a red bar down when more went out. */
function Cashflow() {
  const { data } = useStore();
  const cur = settleCur(data);
  const all = useMemo(() => cashflow(data), [data]);
  const years = [...new Set(all.map(m => m.month.slice(0, 4)))].sort().reverse();
  const [year, setYear] = useState(years[0] || today().slice(0, 4));
  const [details, setDetails] = useState(false);
  const byMonth = new Map(all.map(m => [m.month, m]));
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const rows = months.map(m => byMonth.get(m) || { month: m, in: 0, out: 0, net: 0 });
  const has = (m: { in: number; out: number }) => m.in !== 0 || m.out !== 0;
  const sum = rows.reduce((t, m) => ({ in: t.in + m.in, out: t.out + m.out, net: t.net + m.net }), { in: 0, out: 0, net: 0 });
  const maxFlow = Math.max(1, ...rows.map(m => Math.max(m.in, m.out)));
  const short = (v: number) => (Math.abs(v) >= 1000 ? `${v < 0 ? '−' : '+'}${Math.round(Math.abs(v) / 1000)}k` : money(Math.round(v), true));
  const H = 110; // px, height of the bar area
  return (
    <section className="border glass glass-biz rounded-xl overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-biz-edge/60">
        <div><h2 className="m-0 text-sm font-semibold text-biz-strong">Cash flow · Nexium</h2><div className="text-xs text-note">Business money in and out per month, in {cur} · incl. bank fees, without moves between own accounts</div></div>
        {years.length > 0 && <select className="input in-panel in-biz !h-8 !w-auto !text-xs" value={year} aria-label="Cash flow: year" onChange={e => setYear(e.target.value)}>{years.map(y => <option key={y}>{y}</option>)}</select>}
      </div>
      {!rows.some(has) ? <div className="px-4 py-4 text-[13px] text-soft">No business transactions yet.</div> : (
        <div className="p-4 flex flex-col gap-4">
          <div className="grid grid-cols-3 gap-2 mb-4">
            {[['Money in', money(sum.in), ''], ['Money out', money(-sum.out), ''], ['Net', money(sum.net, true), sum.net < 0 ? 'text-danger' : 'text-earn-strong']].map(([k, v, c]) => (
              <div key={k} className="min-w-0">
                <div className="text-xs text-biz-text">{k} {year}</div>
                <div className={`text-[13px] sm:text-[15px] font-semibold tnum whitespace-nowrap truncate ${c || 'text-biz-strong'}`}>{v}<U c={cur} /></div>
              </div>
            ))}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-soft mb-2">
              <span className="font-semibold text-biz-text">Per month</span>
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-biz-strong" />In</span>
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-biz" />Out</span>
              <span>Net = number below each month, <span className="text-danger">red</span> when more went out</span>
            </div>
            <div className="grid grid-cols-12 gap-1 sm:gap-2" role="img" aria-label={`Money in, money out and net per month in ${year}`}>
              {rows.map(m => (
                <div key={m.month} className="min-w-0" title={has(m) ? `${monthLabel(m.month)}: in ${money(m.in)} · out ${money(-m.out)} · net ${money(m.net, true)} ${cur}` : `${monthLabel(m.month)}: nothing`}>
                  <div className="flex items-end justify-center gap-0.5 sm:gap-1 border-b border-biz-text/60" style={{ height: H }}>
                    <div className="w-[36%] rounded-t-sm bg-biz-strong" style={{ height: m.in ? Math.max(2, Math.round((m.in / maxFlow) * H)) : 0 }} />
                    <div className="w-[36%] rounded-t-sm bg-biz" style={{ height: m.out ? Math.max(2, Math.round((m.out / maxFlow) * H)) : 0 }} />
                  </div>
                  <div className="text-center text-[12px] text-biz-text mt-1">{monthLabel(m.month, false)}</div>
                  <div className={`text-center text-[12px] font-semibold tnum ${!has(m) ? 'text-soft' : m.net >= 0 ? 'text-ink' : 'text-danger'}`}>{has(m) ? short(m.net) : '—'}</div>
                </div>
              ))}
            </div>
          </div>
          <div>
            <button type="button" className="text-[13px] font-semibold text-biz-text" aria-expanded={details} onClick={() => setDetails(v => !v)}>{details ? 'Hide amounts ‹' : 'Show amounts per month ›'}</button>
            {details && (
              <div className="overflow-x-auto mt-2">
                <table className="w-full min-w-[420px] border-collapse text-[13px] tnum">
                  <thead><tr className="text-xs text-soft text-left">
                    <th className="py-1.5 pr-4 font-semibold">Month</th><th className="py-1.5 px-4 font-semibold text-right">In</th><th className="py-1.5 px-4 font-semibold text-right">Out</th><th className="py-1.5 pl-4 font-semibold text-right">Net</th>
                  </tr></thead>
                  <tbody>
                    {rows.filter(has).map(m => (
                      <tr key={m.month} className="border-t border-biz-edge/30">
                        <td className="py-1.5 pr-4 whitespace-nowrap">{monthLabel(m.month, false)}</td>
                        <td className="py-1.5 px-4 text-right whitespace-nowrap text-biz-strong">{money(m.in)}</td>
                        <td className="py-1.5 px-4 text-right whitespace-nowrap text-biz-strong">{money(-m.out)}</td>
                        <td className={`py-1.5 pl-4 text-right whitespace-nowrap font-semibold ${m.net < 0 ? 'text-danger' : ''}`}>{money(m.net, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
