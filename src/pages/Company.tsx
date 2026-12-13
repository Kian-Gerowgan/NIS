// Where the company stands, at the top of the Overview:
//   today       cash, open receivables and payables (from the Invoices page, due 30 days after the invoice date)
//   this year   revenue, gross profit, operating costs and EBITDA against the budget
//   ahead       liquidity for three months, where the revenue comes from, obligations entered by hand
import { useMemo, useState, type ReactNode } from 'react';
import { useStore } from '../store';
import { budgetActuals } from '../budget';
import { allDeals, convert, dealSplit, settleCur } from '../finance';
import { invoicePaid } from './Invoices';
import { CURRENCIES, type Budget, type Currency, type InvoiceRecord, type Obligation } from '../types';
import { Modal, ask } from '../ui';
import { longDate, money, monthLabel, parseAmount, shortDate, today, uid } from '../util';
import type { Page } from '../App';

export const TERM_DAYS = 30;
/** What is still open on an invoice. Paid short by less than a tenth: the banks kept the rest as fees, nothing is open. */
const SHORT = 0.1;
export const openOf = (i: InvoiceRecord) => { const paid = invoicePaid(i), gap = i.gross - paid; return gap > 0.005 && !(paid > 0 && gap < i.gross * SHORT) ? gap : 0; };
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
/** A date that is not a real day (as some read invoices carry) is handed back unchanged instead of stopping the page. */
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); if (isNaN(d.getTime())) return iso; d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
const whole = (n: number, signed = false) => money(Math.round(n), signed).replace(/\.00$/, '');
const short = (n: number) => (Math.abs(n) >= 1000 ? `${n < 0 ? '−' : ''}${Math.round(Math.abs(n) / 1000)}k` : whole(n));
const pct = (part: number, of: number) => (of > 0 ? `${Math.round((part / of) * 100)} %` : '—');

const GRID = 'grid gap-3 grid-cols-1 sm:grid-cols-2 xl:grid-cols-4';
const Head = ({ children }: { children: ReactNode }) => <div className="text-xs font-semibold tracking-[.08em] uppercase text-note mt-2">{children}</div>;

function Tile({ label, value, unit, tone, sub, bar, onClick }: { label: string; value: string; unit?: string; tone?: string; sub?: ReactNode; bar?: number | null; onClick?: () => void }) {
  const body = (
    <>
      <div className="kpi-label">{label}</div>
      <div className={`kpi-value ${tone || ''}`}>{value}{unit && value !== '—' && <span className="kpi-unit">{unit}</span>}</div>
      {bar !== undefined && <div className="mt-2.5 h-1.5 rounded-full bg-line overflow-hidden"><div className="h-full rounded-full bg-nfi" style={{ width: `${Math.max(0, Math.min(100, bar || 0))}%` }} /></div>}
      {sub && <div className="kpi-sub">{sub}</div>}
    </>
  );
  return onClick ? <button type="button" onClick={onClick} className="kpi text-left hover:border-edge">{body}</button> : <div className="kpi">{body}</div>;
}

/** meeting: the view shown to others, without the controls for entering data. */
export function CompanyStatus({ go, meeting }: { go: (p: Page) => void; meeting?: boolean }) {
  const { data } = useStore();
  const [edit, setEdit] = useState<Obligation | null | undefined>(undefined);
  const cur = settleCur(data);
  const rates = data.settings.rates;
  const now = today();
  const year = now.slice(0, 4);

  const c = useMemo(() => {
    const to = (v: number, from: Currency, target: Currency = cur) => convert(v, from, target, rates);

    // Cash and how fresh the statements are.
    const banks = data.accounts.filter(a => a.kind === 'bank' && !a.closed);
    const cash = sum(banks.map(a => to(a.balance || 0, a.currency)));
    const noBalance = banks.filter(a => a.balance == null).length;
    const dataTo = data.transactions.filter(t => t.source === 'import').reduce((m, t) => (t.date > m ? t.date : m), '');

    // Open invoices: what is not paid yet, due 30 days after the invoice date; plus the lines entered by hand.
    const open = [
      ...(data.invoiceBook || []).filter(i => !i.cancelled && !i.proforma && openOf(i) > 0)
        .map(i => ({ rec: i.side === 'debitor', due: addDays(i.date, TERM_DAYS), v: to(openOf(i), i.currency) })),
      ...(data.invoices || []).filter(i => !i.done).map(i => ({ rec: i.kind === 'receivable', due: i.date, v: to(i.amount, i.currency) })),
    ];
    const side = (rec: boolean) => {
      const list = open.filter(o => o.rec === rec);
      const overdue = list.filter(o => o.due < now);
      const soon = list.filter(o => o.due >= now && o.due <= addDays(now, 14));
      return { total: sum(list.map(o => o.v)), count: list.length, overdue: sum(overdue.map(o => o.v)), overdueCount: overdue.length, soon: sum(soon.map(o => o.v)) };
    };
    const rec = side(true), pay = side(false);

    // This year against the budget (in the budget's currency). One-off deals of the budget are left out,
    // so the year is measured against the running business.
    const budget = (data.budgets || []).find(b => b.year === year);
    const b: Budget = budget || { id: '', year, title: '', currency: cur, projects: [], costs: [], income: [] };
    const act = budgetActuals(data, b, true);
    const oneOff = b.projects.some(p => (p.parts || []).some(x => x.oneOff));
    const assigned = act.lines.some(l => l.match.trim());
    const year$ = {
      cur: b.currency, has: !!budget, upto: act.upto, assigned, oneOff,
      revenue: sum(act.revenue), gp: sum(act.gp), gpOpen: sum(act.gpOpen), costs: sum(act.costs),
      bRevenue: sum(act.projects.map(p => p.budgetRevenue)), bGp: sum(act.projects.map(p => p.budgetGp)), bCosts: sum(b.costs.map(x => x.amount)),
    };

    // Where the revenue and the gross profit come from this year.
    const byParty = new Map<string, number>();
    for (const i of data.invoiceBook || []) {
      if (i.side !== 'debitor' || i.cancelled || i.proforma || !i.date.startsWith(year)) continue;
      byParty.set(i.party, (byParty.get(i.party) || 0) + to(i.net ?? i.gross, i.currency));
    }
    const parties = [...byParty.values()].sort((x, y) => y - x);
    const byProject = new Map<string, number>();
    for (const d of allDeals(data)) {
      if (!d.date.startsWith(year)) continue;
      byProject.set(d.projectId, (byProject.get(d.projectId) || 0) + to(dealSplit(d).nexium, d.currency));
    }
    const projects = [...byProject.values()].filter(v => v > 0).sort((x, y) => y - x);
    const share = (part: number, all: number[]) => (sum(all) > 0 ? part / sum(all) : null);
    const mix = { top1: share(parties[0] || 0, parties), top3: share(sum(parties.slice(0, 3)), parties), project: share(projects[0] || 0, projects) };

    // Obligations entered by hand.
    const duties = (data.obligations || []).filter(o => !o.done).sort((x, y) => ((x.due || '9') < (y.due || '9') ? -1 : 1));

    // Liquidity at the end of each of the next three months: cash + receivables due − payables due − agreements − obligations due.
    const months = [1, 2, 3].map(n => { const d = new Date(Date.UTC(+year, +now.slice(5, 7) - 1 + n, 1)); return d.toISOString().slice(0, 7); });
    let level = cash, from = '';
    const points = [{ label: 'today', v: cash }];
    for (const m of months) {
      const end = `${m}-31`;
      const inWindow = (due: string) => due > from && due <= end;
      level += sum(open.filter(o => inWindow(o.due < now ? now : o.due)).map(o => (o.rec ? o.v : -o.v)));
      level -= sum((data.agreements || []).filter(a => a.start <= m && (!a.end || a.end >= m)).map(a => to(a.amount, a.currency)));
      level -= sum(duties.filter(o => o.amount && o.due && inWindow(o.due < now ? now : o.due)).map(o => to(o.amount!, o.currency)));
      points.push({ label: monthLabel(m, false), v: level });
      from = end;
    }
    return { cash, banks: banks.length, noBalance, dataTo, rec, pay, year$, mix, duties, points };
  }, [data, cur, rates, now, year]);

  const y = c.year$;
  const age = c.dataTo ? daysBetween(c.dataTo, now) : null;
  const period = y.upto > 1 ? `Jan to ${monthLabel(`${year}-${String(y.upto).padStart(2, '0')}`, false)}` : 'Jan';
  const against = (v: number, budget: number) => (y.has && budget > 0 ? `${pct(v, budget)} of ${whole(budget)} budget` : y.has ? 'no budget for this line' : `no budget for ${year}`);
  const warnAbove = (s: number | null) => (s != null && s > 0.5 ? 'text-warn' : '');
  const ebitda = y.gp - y.costs;

  // From revenue to result: each step starts where the one before ended. Heights are shares of the revenue.
  const top = Math.max(1, y.revenue);
  const part = (v: number) => Math.max(0, Math.min(1, v / top));
  // From gross profit on the bars get their own scale; against the revenue they would be thin lines.
  const part2 = (v: number) => Math.max(0, Math.min(1, v / Math.max(1, y.gp)));
  const plan = (v: number, budget: number) => (y.has && budget > 0 ? `${pct(v, budget)} of budget` : y.has ? 'not budgeted' : `no budget for ${year}`);
  const steps: { k: string; v: number | null; from: number; size: number; fill: string; sub: ReactNode; tone?: string; zoom?: boolean }[] = [
    { k: 'Revenue', v: y.revenue, from: 0, size: part(y.revenue), fill: 'bg-nfi', sub: plan(y.revenue, y.bRevenue) },
    { k: 'Cost of goods', v: -(y.revenue - y.gp), from: part(y.gp), size: part(y.revenue - y.gp), fill: 'bg-edge', sub: 'revenue − gross profit' },
    { k: 'Gross profit', v: y.gp, from: 0, size: part2(y.gp), fill: 'bg-nfi', zoom: true, sub: <>{plan(y.gp, y.bGp)}{y.revenue > 0 && ` · margin ${((y.gp / y.revenue) * 100).toFixed(1)} %`}</> },
    { k: 'Operating costs', v: y.assigned ? -y.costs : null, from: part2(Math.max(0, ebitda)), size: part2(Math.min(y.costs, y.gp)), fill: 'bg-edge', sub: y.assigned ? plan(y.costs, y.bCosts) : <span className="text-warn">{y.has ? 'payees not assigned yet' : `no budget for ${year}`}</span> },
    { k: 'EBITDA', v: y.assigned ? ebitda : null, from: 0, size: part2(Math.abs(ebitda)), fill: ebitda < 0 ? 'bg-danger' : 'bg-earn', tone: ebitda < 0 ? 'text-danger' : '', sub: y.assigned ? (y.has ? `budget ${short(y.bGp - y.bCosts)}` : 'gross profit − costs') : 'needs the operating costs' },
  ];

  // Liquidity chart.
  const W = 200, H = 110, lo = Math.min(0, ...c.points.map(p => p.v)), hi = Math.max(1, ...c.points.map(p => p.v));
  const px = (i: number) => 24 + (i * (W - 48)) / (c.points.length - 1);
  const py = (v: number) => 22 + (1 - (v - lo) / (hi - lo || 1)) * (H - 44);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Head>Where the company stands</Head>
        <button type="button" onClick={() => go('import')} className={`rounded-full border px-3 py-1 text-xs ${age == null || age > 35 ? 'border-warn/50 text-warn' : 'border-line text-note'}`}>
          {c.dataTo ? `Statements up to ${longDate(c.dataTo)} · ${age} day${age === 1 ? '' : 's'} old` : 'No statements imported yet'}
        </button>
      </div>
      <div className={GRID}>
        <Tile label="Cash today" value={whole(c.cash)} unit={cur} onClick={() => go('accounts')}
          sub={<>{c.banks} account{c.banks === 1 ? '' : 's'}{c.noBalance > 0 && <span className="text-warn"> · {c.noBalance} without balance</span>}</>} />
        <Tile label="Receivables open" value={whole(c.rec.total)} unit={cur} onClick={() => go('invoices')}
          sub={c.rec.count === 0 ? 'nothing open' : <>{c.rec.overdue > 0 ? <span className="text-danger">{whole(c.rec.overdue)} overdue</span> : 'none overdue'} · {c.rec.count} invoice{c.rec.count === 1 ? '' : 's'}</>} />
        <Tile label="Payables open" value={whole(c.pay.total)} unit={cur} onClick={() => go('invoices')}
          sub={c.pay.count === 0 ? 'nothing open' : <>{c.pay.overdue > 0 ? <span className="text-danger">{whole(c.pay.overdue)} overdue</span> : c.pay.soon > 0 ? <span className="text-warn">{whole(c.pay.soon)} due in 14 days</span> : 'none due soon'} · {c.pay.count} invoice{c.pay.count === 1 ? '' : 's'}</>} />
        <Tile label="Cash after open items" value={whole(c.cash + c.rec.total - c.pay.total, true)} unit={cur} tone={c.cash + c.rec.total - c.pay.total < 0 ? 'text-danger' : ''} sub="cash + receivables − payables" />
      </div>
      <div className="text-xs text-note">Open invoices come from the Invoices page; an invoice counts as due {TERM_DAYS} days after its date. Paid short by less than {SHORT * 100} %: counted as settled, the rest being bank fees.</div>

      <Head>From revenue to result · {year} against budget{y.upto ? ` · ${period}` : ''}{y.oneOff && ' · without the one-off deal'}</Head>
      <button type="button" onClick={() => go('budgets')} className="kpi text-left hover:border-edge" aria-label={`From revenue to result in ${year}: revenue ${whole(y.revenue)}, gross profit ${whole(y.gp)}${y.assigned ? `, operating costs ${whole(y.costs)}, EBITDA ${whole(ebitda, true)}` : ''} ${y.cur}`}>
        <div className="grid grid-cols-5 gap-2 sm:gap-4">
          {steps.map(st => (
            <div key={st.k} className={`min-w-0 flex flex-col ${st.zoom ? 'border-l border-dashed border-edge pl-2 sm:pl-4' : ''}`}>
              <div className={`text-[15px] font-semibold tnum whitespace-nowrap ${st.tone || ''}`}>{st.v == null ? '—' : short(st.v)}</div>
              <div className="relative h-[130px] mt-1.5 border-b border-line">
                {st.v != null && <div className={`absolute inset-x-0 rounded-sm ${st.fill}`} style={{ bottom: `${st.from * 100}%`, height: `max(3px, ${st.size * 100}%)` }} />}
              </div>
              <div className="mt-1.5 text-[13px] text-ink">{st.k}</div>
              <div className="text-[13px] text-note">{st.sub}</div>
            </div>
          ))}
        </div>
        <div className="kpi-sub">in {y.cur} · light bars are what is left, dark bars what goes out · right of the dashed line the bars are enlarged, measured against the gross profit{y.gpOpen > 0 && ` · ${whole(y.gpOpen)} gross profit still open`}</div>
      </button>

      <Head>Looking ahead</Head>
      <div className="grid gap-3 grid-cols-1 lg:grid-cols-3">
        <div className="kpi">
          <div className="kpi-label">Liquidity · next 3 months</div>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full mt-2" role="img" aria-label={`Expected cash: ${c.points.map(p => `${p.label} ${short(p.v)}`).join(', ')} ${cur}`}>
            <line x1="0" y1={py(0)} x2={W} y2={py(0)} className="stroke-line" />
            <polyline points={c.points.map((p, i) => `${px(i)},${py(p.v)}`).join(' ')} fill="none" className="stroke-nfi" strokeWidth="2" />
            {c.points.map((p, i) => (
              <g key={p.label}>
                <circle cx={px(i)} cy={py(p.v)} r="3" className={p.v < 0 ? 'fill-danger' : 'fill-nfi'} />
                <text x={px(i)} y={py(p.v) - 8} textAnchor="middle" fontSize="12" className={p.v < 0 ? 'fill-danger' : 'fill-ink'}>{short(p.v)}</text>
                <text x={px(i)} y={H - 2} textAnchor="middle" fontSize="12" className="fill-note">{p.label}</text>
              </g>
            ))}
          </svg>
          <div className="kpi-sub">in {cur} · cash, open invoices, agreements and obligations with a due date</div>
        </div>

        <div className="kpi">
          <div className="kpi-label">Where {year} comes from</div>
          <div className="mt-2 flex flex-col text-[13px]">
            {([['Largest customer · revenue', c.mix.top1], ['Top 3 customers · revenue', c.mix.top3], ['Largest project · gross profit', c.mix.project]] as const).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3 py-1.5 border-t border-line2 first:border-t-0"><span>{k}</span><span className={`tnum ${warnAbove(k.startsWith('Top') ? null : v)}`}>{v == null ? '—' : `${Math.round(v * 100)} %`}</span></div>
            ))}
          </div>
          <div className="kpi-sub">amber when one customer or project is above 50 %</div>
        </div>

        <div className="kpi">
          <div className="flex justify-between items-baseline gap-2"><div className="kpi-label">Obligations</div>{!meeting && <button type="button" className="text-[13px] text-note underline underline-offset-2" onClick={() => setEdit(null)}>Add</button>}</div>
          {c.duties.length === 0 ? <div className="mt-2 text-[13px] text-soft">{meeting ? 'Nothing entered.' : 'Nothing entered. Taxes and loans can be listed here.'}</div> : (
            <div className="mt-2 flex flex-col text-[13px]">
              {c.duties.map(o => (
                <button type="button" key={o.id} onClick={() => setEdit(o)} className="flex justify-between gap-3 py-1.5 border-t border-line2 first:border-t-0 text-left hover:text-ink">
                  <span className="min-w-0 truncate">{o.title}{o.due && <span className={`ml-2 text-xs ${o.due < now ? 'text-danger' : 'text-note'}`}>{o.due < now ? 'overdue' : 'due'} {shortDate(o.due)} {o.due.slice(0, 4)}</span>}</span>
                  <span className="tnum whitespace-nowrap">{o.amount ? `${whole(o.amount)} ${o.currency}` : <span className="text-note">not known yet</span>}</span>
                </button>
              ))}
            </div>
          )}
          <div className="kpi-sub">entered by hand</div>
        </div>
      </div>
      {edit !== undefined && <ObligationEditor item={edit || undefined} onClose={() => setEdit(undefined)} />}
    </div>
  );
}

function ObligationEditor({ item, onClose }: { item?: Obligation; onClose: () => void }) {
  const { saveItem, deleteItems } = useStore();
  const [o, setO] = useState<Obligation>(item || { id: uid('obl'), title: '', currency: 'USD' });
  const [amount, setAmount] = useState(item?.amount ? String(item.amount) : '');
  return (
    <Modal title={item ? 'Edit obligation' : 'Add obligation'} onClose={onClose}>
      <form className="grid grid-cols-2 gap-3" onSubmit={ev => { ev.preventDefault(); if (!o.title.trim()) return; const a = parseAmount(amount); saveItem('obligations', { ...o, title: o.title.trim(), amount: a ? Math.abs(a) : undefined }); onClose(); }}>
        <label className="label col-span-2">What<input className="input" value={o.title} onChange={ev => setO({ ...o, title: ev.target.value })} placeholder="VAT, corporate tax, loan" required autoFocus /></label>
        <label className="label">Amount · empty when not known<input className="input tnum" inputMode="decimal" value={amount} onChange={ev => setAmount(ev.target.value)} /></label>
        <label className="label">Currency<select className="input" value={o.currency} onChange={ev => setO({ ...o, currency: ev.target.value as Currency })}>{CURRENCIES.map(x => <option key={x}>{x}</option>)}</select></label>
        <label className="label">Due date<input className="input" type="date" value={o.due || ''} onChange={ev => setO({ ...o, due: ev.target.value || undefined })} /></label>
        <label className="label">Comment<input className="input" value={o.note || ''} onChange={ev => setO({ ...o, note: ev.target.value || undefined })} /></label>
        <label className="col-span-2 flex items-center gap-2 text-[13px] text-soft"><input type="checkbox" className="w-4 h-4" checked={!!o.done} onChange={ev => setO({ ...o, done: ev.target.checked || undefined })} />Paid (no longer listed)</label>
        <div className="col-span-2 flex justify-between gap-2 pt-2">
          {item ? <button type="button" className="btn btn-ghost !text-danger" onClick={async () => { if (await ask('Delete this obligation?')) { deleteItems('obligations', [item.id]); onClose(); } }}>Delete</button> : <span />}
          <div className="flex gap-2"><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button type="submit" className="btn btn-primary">Save</button></div>
        </div>
      </form>
    </Modal>
  );
}
