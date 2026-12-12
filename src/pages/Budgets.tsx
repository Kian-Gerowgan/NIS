import { useState } from 'react';
import { useStore } from '../store';
import type { Budget, BudgetCost, BudgetIncome, BudgetProject, Currency, Data } from '../types';
import { Empty, Icon, ask } from '../ui';
import { allDeals, convert, settleCur } from '../finance';
import { norm, parseAmount, uid } from '../util';
import { budgetActuals, planMonths } from '../budget';

const raw = (v: number) => Math.round(v).toLocaleString('en-US').replace('-', '−');
/** Currency of the budget on screen; every amount in the tables carries it. */
let CUR = 'USD';
const n0 = (v: number) => `${raw(v)} ${CUR}`;
/** Headline figures in thousands, so two years fit side by side. */
const nk = (v: number) => `${Math.round(v / 1000).toLocaleString('en-US').replace('-', '−')}k`;
const signed = (v: number) => (Math.round(v) > 0 ? '+' : '') + n0(v);
const pct = (a: number, b: number) => (a ? `${b >= a ? '+' : '−'}${Math.abs(Math.round(((b - a) / Math.abs(a)) * 100))} %` : '');
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Revenue, gross profit, costs and EBITDA of a budget; one-off deals can be left out. */
function totals(b: Budget, withoutOneOff: boolean) {
  const off = (p: BudgetProject, k: 'revenue' | 'gp') => (withoutOneOff ? sum((p.parts || []).filter(x => x.oneOff).map(x => x[k])) : 0);
  const revenue = sum(b.projects.map(p => p.revenue - off(p, 'revenue')));
  const gp = sum(b.projects.map(p => p.gp - off(p, 'gp')));
  const costs = sum(b.costs.map(c => c.amount));
  return { revenue, gp, costs, ebitda: gp - costs };
}
const hasOneOff = (b: Budget) => b.projects.some(p => (p.parts || []).some(x => x.oneOff));

const TH = 'px-4 py-2.5 font-semibold whitespace-nowrap';
const TD = 'px-4 py-2 border-t border-line2 whitespace-nowrap';
/** Good news in green, bad news in red. For costs, more is bad. */
const tone = (v: number, moreIsBad = false) => (Math.round(v) === 0 ? 'text-note' : (v > 0) !== moreIsBad ? 'text-earn-strong' : 'text-danger');

export function Budgets() {
  const { data, saveItem, deleteItems } = useStore();
  const budgets = [...(data.budgets || [])].sort((a, b) => (a.year < b.year ? -1 : 1));
  // Opens on the running year; on the comparison only when there is no budget for it.
  const [view, setView] = useState<string>(() => budgets.find(b => b.year === String(new Date().getFullYear()))?.id || 'compare');
  const [noOneOff, setNoOneOff] = useState(false);
  const [mode, setMode] = useState<'plan' | 'actual'>('plan');
  const [draft, setDraft] = useState<Budget | null>(null);

  const addBudget = () => {
    const year = String(Number(budgets[budgets.length - 1]?.year || new Date().getFullYear()) + 1);
    const b: Budget = { id: uid('bud'), year, title: `Budget ${year}`, currency: 'USD', projects: [], costs: [], income: [] };
    saveItem('budgets', b); setView(b.id); setDraft(b);
  };

  const single = budgets.find(b => b.id === view);
  const canCompare = budgets.length >= 1;
  const comparing = !single && canCompare;
  const shown = single;
  const oneOff = budgets.some(hasOneOff);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="m-0 text-2xl font-bold">Budgets</h1>
          <div className="text-note mt-1">Forecasts per year, and side by side</div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {budgets.length > 0 && (
            <div role="group" aria-label="Budget year" className="flex gap-1 p-1 rounded-lg border border-edge">
              {budgets.map(b => <button key={b.id} type="button" aria-pressed={shown?.id === b.id} onClick={() => { setView(b.id); setDraft(null); }} className={`h-8 px-3 rounded-md text-[13px] font-semibold ${shown?.id === b.id ? 'bg-white/10 text-ink' : 'text-muted'}`}>{b.year}</button>)}
              {canCompare && <button type="button" aria-pressed={comparing} onClick={() => { setView('compare'); setDraft(null); }} className={`h-8 px-3 rounded-md text-[13px] font-semibold ${comparing ? 'bg-white/10 text-ink' : 'text-muted'}`}>Compare</button>}
            </div>
          )}
          <button type="button" className="btn btn-ghost" onClick={addBudget}>{Icon.plus}Add budget</button>
        </div>
      </div>

      {budgets.length === 0 && <Empty title="No budgets yet">Add a budget for a year and enter its forecast.</Empty>}

      {(oneOff || (shown && !draft)) && (
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          {shown && !draft && (
            <div role="group" aria-label="View" className="flex gap-1 p-1 rounded-lg border border-edge">
              {([['plan', 'Budget'], ['actual', 'Budget vs actual']] as const).map(([k, label]) => <button key={k} type="button" aria-pressed={mode === k} onClick={() => setMode(k)} className={`h-8 px-3 rounded-md text-[13px] font-semibold ${mode === k ? 'bg-white/10 text-ink' : 'text-muted'}`}>{label}</button>)}
            </div>
          )}
          {oneOff && <label className="inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-line text-soft cursor-pointer"><input type="checkbox" checked={noOneOff} onChange={e => setNoOneOff(e.target.checked)} />Without one-off deals</label>}
        </div>
      )}

      {comparing && <Compare budgets={budgets} noOneOff={noOneOff} />}
      {shown && !draft && mode === 'plan' && <OneYear b={shown} noOneOff={noOneOff} onEdit={() => setDraft(shown)} />}
      {shown && !draft && mode === 'actual' && <VsActual key={shown.id} b={shown} noOneOff={noOneOff} />}
      {shown && draft && draft.id === shown.id && (
        <Editor b={draft} set={setDraft} onCancel={() => setDraft(null)}
          onSave={() => { saveItem('budgets', draft); setDraft(null); }}
          onDelete={async () => { if (await ask(`Delete the budget ${draft.year}?`)) { deleteItems('budgets', [draft.id]); setDraft(null); setView('compare'); } }} />
      )}
    </div>
  );
}

function Tile({ k, a, b, moreIsBad, cur }: { k: string; a?: number; b: number; moreIsBad?: boolean; cur: string }) {
  return (
    <div className="kpi">
      <div className="kpi-label">{k}</div>
      <div className={`kpi-value ${a != null ? 'kpi-pair' : ''}`}>{a != null ? <>{nk(a)} <span className="text-note font-normal">→</span> {nk(b)}</> : raw(b)}<span className="kpi-unit">{cur}</span></div>
      {a != null && <div className="kpi-sub"><span className={tone(b - a, moreIsBad)}>{signed(b - a)} · {pct(a, b)}</span></div>}
    </div>
  );
}

function OneYear({ b, noOneOff, onEdit }: { b: Budget; noOneOff: boolean; onEdit: () => void }) {
  CUR = b.currency;
  const t = totals(b, noOneOff);
  const groups = [...new Set(b.costs.map(c => c.group))];
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-[13px] text-soft">{b.note}</div>
        <button type="button" className="btn btn-ghost" onClick={onEdit}>Edit budget {b.year}</button>
      </div>
      <div className="kpi-wrap"><div className="kpi-grid">
        <Tile k="Revenue" b={t.revenue} cur={b.currency} /><Tile k="Gross profit" b={t.gp} cur={b.currency} /><Tile k="Operating costs" b={t.costs} cur={b.currency} /><Tile k="EBITDA before commissions" b={t.ebitda} cur={b.currency} />
      </div></div>
      <section className="border glass glass-biz rounded-xl overflow-hidden">
        <div className="px-4 py-3"><h2 className="m-0 text-sm font-semibold text-biz-strong">Revenue and gross profit per project · {b.year}</h2></div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] border-collapse text-[13px] tnum">
            <thead><tr className="text-xs text-note text-right"><th className={`${TH} text-left`}>Project</th><th className={TH}>Revenue</th><th className={TH}>Gross profit</th><th className={TH}>Margin</th></tr></thead>
            <tbody>
              {b.projects.flatMap(p => [
                <tr key={p.id} className="text-right"><td className={`${TD} text-left font-semibold`}>{p.name}</td><td className={TD}>{n0(p.revenue)}</td><td className={TD}>{n0(p.gp)}</td><td className={`${TD} text-note`}>{p.revenue ? `${Math.round((p.gp / p.revenue) * 100)} %` : '—'}</td></tr>,
                ...(p.parts || []).map((x, i) => <tr key={p.id + i} className="text-right text-xs text-note"><td className="pl-9 pr-4 py-1.5 border-t border-line2 text-left">{x.name}{x.note ? ` · ${x.note}` : ''}{x.oneOff ? ' · one-off' : ''}</td><td className="px-4 py-1.5 border-t border-line2">{n0(x.revenue)}</td><td className="px-4 py-1.5 border-t border-line2">{n0(x.gp)}</td><td className="border-t border-line2" /></tr>),
              ])}
              <tr className="text-right font-bold"><td className={`${TD} text-left`}>Total{noOneOff && hasOneOff(b) ? ' without one-off deals' : ''}</td><td className={TD}>{n0(t.revenue)}</td><td className={TD}>{n0(t.gp)}</td><td className={TD}>{t.revenue ? `${Math.round((t.gp / t.revenue) * 100)} %` : '—'}</td></tr>
            </tbody>
          </table>
        </div>
      </section>
      <section className="bg-card border border-line rounded-xl overflow-hidden">
        <div className="px-4 py-3"><h2 className="m-0 text-sm font-semibold">Operating costs · {b.year}</h2></div>
        <table className="w-full border-collapse text-[13px] tnum">
          <tbody>
            {groups.flatMap(g => [
              <tr key={g} className="text-right"><td className={`${TD} text-left font-semibold`}>{g}</td><td className={TD}>{n0(sum(b.costs.filter(c => c.group === g).map(c => c.amount)))}</td></tr>,
              ...b.costs.filter(c => c.group === g).map(c => <tr key={c.id} className="text-right text-xs text-note/60"><td className="pl-9 pr-4 py-1.5 border-t border-line2 text-left">{c.name}{c.note ? ` · ${c.note}` : ''}</td><td className="px-4 py-1.5 border-t border-line2">{n0(c.amount)}</td></tr>),
            ])}
            <tr className="text-right font-bold"><td className={`${TD} text-left`}>Total</td><td className={TD}>{n0(t.costs)}</td></tr>
          </tbody>
        </table>
      </section>
      <ProfitLoss b={b} noOneOff={noOneOff} />
      <section className="border glass glass-earn rounded-xl overflow-hidden">
        <div className="px-4 py-3"><h2 className="m-0 text-sm font-semibold text-earn-strong">Private income forecast</h2></div>
        <div className="text-[13px] tnum">
          {b.income.map(i => (
            <div key={i.id} className="flex items-start justify-between gap-6 px-4 py-2 border-t border-line2">
              <div className="min-w-0"><div className="font-semibold">{i.name}</div>{i.note && <div className="text-xs text-note max-w-xl">{i.note}</div>}</div>
              <div className="flex-none text-right whitespace-nowrap">{i.amount != null ? n0(i.amount) : <span className="text-note">not set</span>}</div>
            </div>
          ))}
          <div className="flex items-center justify-between gap-6 px-4 py-2 border-t border-line2 font-bold text-earn-strong"><div>Total planned</div><div className="flex-none text-right whitespace-nowrap">{n0(sum(b.income.map(i => i.amount || 0)))}</div></div>
        </div>
      </section>
    </>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
type Metric = 'revenue' | 'gp' | 'costs' | 'ebitda';
const METRICS: { k: Metric; label: string; moreIsBad?: boolean }[] = [
  { k: 'revenue', label: 'Revenue' }, { k: 'gp', label: 'Gross profit' }, { k: 'costs', label: 'Operating costs', moreIsBad: true }, { k: 'ebitda', label: 'EBITDA' },
];
const running = (xs: number[]) => { let t = 0; return xs.map(v => (t += v)); };
const reached = (actual: number, plan: number) => (plan > 0 && actual >= 0 ? `${Math.round((actual / plan) * 100)} %` : '—');

interface Series { values: number[]; upto: number; dashed?: boolean; name: string }
/** Two lines, running total per month: `a` in the NFI colour, `b` in grey; a budget is dashed. A line ends with the last month that has figures. */
function LineChart({ a, b, label }: { a: Series; b: Series; label: string }) {
  const W = 660, H = 240, L = 52, R = 14, T = 14, B = 30;
  const A = running(a.values).slice(0, a.upto), P = running(b.values).slice(0, b.upto);
  const lo = Math.min(0, ...P, ...A), hi = Math.max(1, ...P, ...A);
  const step = [1, 2, 2.5, 5, 10].map(m => m * 10 ** Math.floor(Math.log10((hi - lo) / 4))).find(s => (hi - lo) / s <= 5) || hi - lo;
  const y0 = Math.floor(lo / step) * step, y1 = Math.ceil(hi / step) * step;
  const x = (i: number) => L + (i * (W - L - R)) / 11;
  const y = (v: number) => T + ((y1 - v) * (H - T - B)) / (y1 - y0);
  const ticks = Array.from({ length: Math.round((y1 - y0) / step) + 1 }, (_, i) => y0 + i * step);
  const pts = (xs: number[]) => xs.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const short = (v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000).toLocaleString('en-US').replace('-', '−')}k` : String(Math.round(v)));
  const line = (xs: number[], s: Series, colour: string) => xs.length > 0 && (
    <>
      <polyline fill="none" stroke={colour} strokeWidth={s.dashed ? 2 : 2.5} strokeDasharray={s.dashed ? '5 4' : undefined} strokeLinejoin="round" points={pts(xs)} />
      {!s.dashed && xs.map((v, i) => <circle key={i} cx={x(i)} cy={y(v)} r={i === xs.length - 1 ? 4 : 2.8} fill={colour} />)}
    </>
  );
  const key = (s: Series, cls: string) => <span><span className={`inline-block w-5 border-t-2 ${s.dashed ? 'border-dashed' : ''} ${cls} align-middle mr-1.5`} />{s.name}</span>;
  return (
    <div className="px-4 pb-3">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={`${label}: ${a.name} and ${b.name}, running total per month`}>
        {ticks.map(t => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="rgb(var(--line2))" strokeWidth={t === 0 ? 1.5 : 1} /><text x={L - 8} y={y(t) + 3.5} textAnchor="end" fontSize="10" fill="rgb(var(--note))" className="tnum">{short(t)}</text></g>)}
        {MONTHS.map((m, i) => <text key={m} x={x(i)} y={H - 10} textAnchor="middle" fontSize="10" fill="rgb(var(--note))">{m}</text>)}
        {line(P, b, 'rgb(var(--muted))')}
        {line(A, a, 'rgb(var(--nfi))')}
        {MONTHS.map((m, i) => (
          <rect key={m} x={x(i) - (W - L - R) / 22} y={T} width={(W - L - R) / 11} height={H - T - B} fill="transparent">
            <title>{`${m}: ${[i < A.length ? `${a.name} ${n0(A[i])}` : '', i < P.length ? `${b.name} ${n0(P[i])}` : '', i < A.length && i < P.length ? signed(A[i] - P[i]) : ''].filter(Boolean).join(' · ') || 'no figures'} (running total)`}</title>
          </rect>
        ))}
      </svg>
      <div className="flex flex-wrap gap-x-5 gap-y-1 pl-[52px] text-xs text-note">
        {key(a, 'border-nfi')}{key(b, 'border-muted')}
        <span>running total · point at a month for the figures</span>
      </div>
    </div>
  );
}

type Kind = 'budget' | 'actual';
interface Side {
  year: string; kind: Kind; label: string;
  /** Months that hold figures: 12 for a budget and a past year, fewer for the running year, 0 for a year not started. */
  upto: number;
  months: Record<'revenue' | 'gp' | 'costs', number[]>;
  costsKnown: boolean;
  projects: { name: string; revenue: number; gp: number }[];
  lines: Map<string, number | null>;
}

/** One side of the comparison: the budget of a year, or what actually happened in it, in one currency.
 *  A year without a budget of its own borrows the project names and the payees per cost line from `model`. */
function sideOf(data: Data, own: Budget | undefined, model: Budget | undefined, year: string, kind: Kind, cur: Currency, noOneOff: boolean): Side {
  if (kind === 'budget' && own) {
    const f = (v: number) => convert(v, own.currency, cur, data.settings.rates);
    const off = (p: BudgetProject, k: 'revenue' | 'gp') => (noOneOff ? sum((p.parts || []).filter(x => x.oneOff).map(x => x[k])) : 0);
    const m = (k: 'revenue' | 'gp' | 'costs') => planMonths(own, k, noOneOff).map(f);
    const lines = new Map<string, number | null>();
    own.costs.forEach(c => lines.set(c.group, (lines.get(c.group) || 0) + f(c.amount)));
    return {
      year, kind, label: `${year} budget`, upto: 12, costsKnown: true, lines,
      months: { revenue: m('revenue'), gp: m('gp'), costs: m('costs') },
      projects: own.projects.map(p => ({ name: p.name, revenue: f(p.revenue - off(p, 'revenue')), gp: f(p.gp - off(p, 'gp')) })),
    };
  }
  const from = own || model;
  const stub: Budget = { id: '', year, title: '', currency: cur, projects: from?.projects || [], costs: from?.costs || [], income: [], costMatch: from?.costMatch };
  const act = budgetActuals(data, stub, noOneOff);
  return {
    year, kind: 'actual', label: `${year} actual`, upto: act.upto, costsKnown: act.lines.some(l => l.match),
    months: { revenue: act.revenue, gp: act.gp, costs: act.costs },
    projects: act.projects.map(p => ({ name: p.name, revenue: p.revenue, gp: p.gp })),
    lines: new Map(act.lines.map(l => [l.group, l.match ? l.actual : null])),
  };
}

/** Any two years side by side; each side is the budget of a year or what actually happened in it. */
function Compare({ budgets, noOneOff }: { budgets: Budget[]; noOneOff: boolean }) {
  const { data } = useStore();
  const now = String(new Date().getFullYear());
  const next = String(Number(now) + 1);
  const hasBudget = (y: string) => budgets.some(b => b.year === y);
  const years = [...new Set([
    ...budgets.map(b => b.year),
    ...(data.invoiceBook || []).filter(i => i.side === 'debitor' && !i.cancelled && !i.proforma).map(i => i.date.slice(0, 4)),
    ...allDeals(data).map(x => x.date.slice(0, 4)),
  ])].filter(y => /^\d{4}$/.test(y)).sort();
  const last = budgets[budgets.length - 1]?.year;
  const [sel, setSel] = useState<{ ly: string; lk: Kind; ry: string; rk: Kind }>(() => {
    const ly = years.includes(now) ? now : years[Math.max(0, years.length - 2)] || now;
    const ry = hasBudget(next) ? next : last && last !== ly ? last : years.filter(y => y !== ly).pop() || ly;
    return { ly, lk: 'actual', ry, rk: hasBudget(ry) ? 'budget' : 'actual' };
  });
  const [metric, setMetric] = useState<Metric>('revenue');

  const own = (y: string) => budgets.find(b => b.year === y);
  const cur: Currency = own(sel.ly)?.currency || own(sel.ry)?.currency || settleCur(data);
  CUR = cur;
  const L = sideOf(data, own(sel.ly), own(sel.ry) || budgets[budgets.length - 1], sel.ly, sel.lk, cur, noOneOff);
  const R = sideOf(data, own(sel.ry), own(sel.ly) || budgets[budgets.length - 1], sel.ry, sel.rk, cur, noOneOff);

  // A running year is compared over the months it has so far, on both sides.
  const n = Math.min(L.upto || 12, R.upto || 12);
  const values = (s: Side, k: Metric): number[] | null => {
    if (s.upto === 0 || ((k === 'costs' || k === 'ebitda') && !s.costsKnown)) return null;
    return k === 'ebitda' ? s.months.gp.map((v, i) => v - s.months.costs[i]) : s.months[k];
  };
  const total = (s: Side, k: Metric) => { const v = values(s, k); return v ? sum(v.slice(0, n)) : null; };
  const meta = METRICS.find(m => m.k === metric)!;
  const dash = <span className="text-note">—</span>;
  const cell = (v: number | null | undefined) => (v == null ? dash : n0(v));
  const change = (a: number | null | undefined, b: number | null | undefined, moreIsBad = false, asPct = false) =>
    a == null || b == null ? <td className={TD}>{dash}</td> : <td className={`${TD} ${tone(b - a, moreIsBad)}`}>{asPct && a > 0 && b / a < 10 ? pct(a, b) : signed(b - a)}</td>;

  const key = (s: string) => norm(s);
  const names = [...L.projects, ...R.projects.filter(p => !L.projects.some(q => key(q.name) === key(p.name)))].map(p => p.name);
  const proj = (s: Side, name: string) => s.projects.find(p => key(p.name) === key(name));
  const groups = [...new Set([...L.lines.keys(), ...R.lines.keys()])];
  const lineTotal = (s: Side) => (s.kind === 'actual' && !s.costsKnown ? null : sum([...s.lines.values()].map(v => v || 0)));
  const running = [L, R].filter(s => s.kind === 'actual' && s.upto > 0 && s.upto < 12);
  const empty = [L, R].filter(s => s.upto === 0);

  const pick = (side: 'l' | 'r') => {
    const y = side === 'l' ? sel.ly : sel.ry, k = side === 'l' ? sel.lk : sel.rk;
    const set = (year: string, kind: Kind) => { const kk: Kind = kind === 'budget' && !hasBudget(year) ? 'actual' : kind; setSel(side === 'l' ? { ...sel, ly: year, lk: kk } : { ...sel, ry: year, rk: kk }); };
    return (
      <span className="inline-flex items-center gap-1.5">
        <span className={`inline-block w-2.5 h-2.5 rounded-full ${side === 'l' ? 'bg-nfi' : 'bg-muted'}`} />
        <select className="input !h-9 !w-auto" aria-label={side === 'l' ? 'First year' : 'Second year'} value={y} onChange={e => set(e.target.value, k)}>{years.map(x => <option key={x} value={x}>{x}</option>)}</select>
        <select className="input !h-9 !w-auto" aria-label={side === 'l' ? 'First year: budget or actual' : 'Second year: budget or actual'} value={k} onChange={e => set(y, e.target.value as Kind)}>
          <option value="actual">Actual</option><option value="budget" disabled={!hasBudget(y)}>{hasBudget(y) ? 'Budget' : 'Budget · none'}</option>
        </select>
      </span>
    );
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px]">
        <span className="text-note">Compare</span>{pick('l')}<span className="text-note">with</span>{pick('r')}
      </div>
      {empty.map(s => <div key={s.label} className="bg-card border border-line rounded-xl p-4 text-[13px] text-note">{s.year} has not started yet, so it has no actual figures.</div>)}
      {n < 12 && <div className="bg-card border border-line rounded-xl p-4 text-[13px] text-note">{running.map(s => s.year).join(' and ')} is still running. The tiles compare {MONTHS[0]} to {MONTHS[n - 1]} on both sides.</div>}

      <div className="kpi-wrap"><div className="kpi-grid">
        {METRICS.map(m => {
          const a = total(L, m.k), b = total(R, m.k);
          const show = (v: number | null) => (v == null ? '—' : nk(v));
          return (
            <div key={m.k} className="kpi">
              <div className="kpi-label">{m.label}</div>
              <div className="kpi-value kpi-pair">{show(a)} <span className="text-note font-normal">→</span> {show(b)}<span className="kpi-unit">{cur}</span></div>
              <div className="kpi-sub">{a != null && b != null ? <span className={tone(b - a, m.moreIsBad)}>{signed(b - a)}{a > 0 && b / a < 10 ? ` · ${pct(a, b)}` : ''}</span> : (m.k === 'costs' || m.k === 'ebitda') && [L, R].some(s => s.upto > 0 && !s.costsKnown) ? 'payees of the cost lines not assigned yet' : 'no figures on one side'}</div>
            </div>
          );
        })}
      </div></div>

      <section className="bg-card border border-line rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <h2 className="m-0 text-sm font-semibold">{meta.label} · running total per month</h2>
          <div role="group" aria-label="Figure" className="flex flex-wrap gap-1 p-1 rounded-lg border border-edge">
            {METRICS.map(m => <button key={m.k} type="button" aria-pressed={metric === m.k} onClick={() => setMetric(m.k)} className={`h-7 px-2.5 rounded-md text-xs font-semibold ${metric === m.k ? 'bg-white/10 text-ink' : 'text-muted'}`}>{m.label}</button>)}
          </div>
        </div>
        <LineChart label={meta.label}
          a={{ values: values(L, metric) || [], upto: values(L, metric) ? L.upto : 0, dashed: L.kind === 'budget', name: L.label }}
          b={{ values: values(R, metric) || [], upto: values(R, metric) ? R.upto : 0, dashed: R.kind === 'budget', name: R.label }} />
      </section>

      <section className="border glass glass-biz rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <h2 className="m-0 text-sm font-semibold text-biz-strong">Per project</h2>
          <span className="text-xs text-note">whole year{running.length ? ` · ${running.map(s => `${s.year} so far`).join(', ')}` : ''}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse text-[13px] tnum">
            <thead><tr className="text-xs text-note text-right"><th className={`${TH} text-left`}>Project</th><th className={TH}>Revenue {L.label}</th><th className={TH}>Revenue {R.label}</th><th className={TH}>Change</th><th className={TH}>Gross profit {L.label}</th><th className={TH}>Gross profit {R.label}</th><th className={TH}>Change</th></tr></thead>
            <tbody>
              {names.map(name => {
                const a = proj(L, name), b = proj(R, name);
                return (
                  <tr key={name} className="text-right">
                    <td className={`${TD} text-left font-semibold`}>{name}</td>
                    <td className={TD}>{cell(a?.revenue)}</td><td className={TD}>{cell(b?.revenue)}</td>{change(a?.revenue, b?.revenue, false, true)}
                    <td className={TD}>{cell(a?.gp)}</td><td className={TD}>{cell(b?.gp)}</td>{change(a?.gp, b?.gp)}
                  </tr>
                );
              })}
              <tr className="text-right font-bold">
                <td className={`${TD} text-left`}>Total</td>
                <td className={TD}>{n0(sum(L.projects.map(p => p.revenue)))}</td><td className={TD}>{n0(sum(R.projects.map(p => p.revenue)))}</td>{change(sum(L.projects.map(p => p.revenue)), sum(R.projects.map(p => p.revenue)), false, true)}
                <td className={TD}>{n0(sum(L.projects.map(p => p.gp)))}</td><td className={TD}>{n0(sum(R.projects.map(p => p.gp)))}</td>{change(sum(L.projects.map(p => p.gp)), sum(R.projects.map(p => p.gp)))}
              </tr>
            </tbody>
          </table>
        </div>
        <div className="px-4 py-2.5 border-t border-line2 text-xs text-note">Actual revenue is what was invoiced; actual gross profit counts the deals entered and booked under Projects. Projects are put together by their name.</div>
      </section>

      {groups.length > 0 && (
        <section className="bg-card border border-line rounded-xl overflow-hidden">
          <div className="px-4 py-3"><h2 className="m-0 text-sm font-semibold">Operating costs per cost line</h2></div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-[13px] tnum">
              <thead><tr className="text-xs text-note text-right"><th className={`${TH} text-left`}>Cost line</th><th className={TH}>{L.label}</th><th className={TH}>{R.label}</th><th className={TH}>Change</th></tr></thead>
              <tbody>
                {groups.map(g => <tr key={g} className="text-right"><td className={`${TD} text-left font-semibold`}>{g}</td><td className={TD}>{cell(L.lines.get(g))}</td><td className={TD}>{cell(R.lines.get(g))}</td>{change(L.lines.get(g), R.lines.get(g), true)}</tr>)}
                <tr className="text-right font-bold"><td className={`${TD} text-left`}>Total</td><td className={TD}>{cell(lineTotal(L))}</td><td className={TD}>{cell(lineTotal(R))}</td>{change(lineTotal(L), lineTotal(R), true)}</tr>
              </tbody>
            </table>
          </div>
          <div className="px-4 py-2.5 border-t border-line2 text-xs text-note">Actual costs appear once the payees of a cost line are named under Budget vs actual. A year without a budget of its own uses the payees of the other year.</div>
        </section>
      )}
    </>
  );
}

function VsActual({ b, noOneOff }: { b: Budget; noOneOff: boolean }) {
  const { data, saveItem } = useStore();
  CUR = b.currency;
  const [metric, setMetric] = useState<Metric>('revenue');
  const act = budgetActuals(data, b, noOneOff);
  const plan = { revenue: planMonths(b, 'revenue', noOneOff), gp: planMonths(b, 'gp', noOneOff), costs: planMonths(b, 'costs', noOneOff) };
  const series = (k: Metric) => (k === 'ebitda'
    ? { plan: plan.gp.map((v, i) => v - plan.costs[i]), actual: act.gp.map((v, i) => v - act.costs[i]) }
    : { plan: plan[k], actual: act[k] });
  const upto = act.upto;
  const toDate = (xs: number[]) => sum(xs.slice(0, upto));
  const s = series(metric);
  const meta = METRICS.find(m => m.k === metric)!;
  const assigned = act.lines.some(l => l.match);
  const dash = <span className="text-note">—</span>;
  const setMatch = (group: string, v: string) => { if ((b.costMatch?.[group] || '') !== v.trim()) saveItem('budgets', { ...b, costMatch: { ...b.costMatch, [group]: v.trim() } }); };

  return (
    <>
      {upto === 0 && <div className="bg-card border border-line rounded-xl p-4 text-[13px] text-note">{b.year} has not started yet, so there are no actual figures. The budget line is shown.</div>}
      <div className="kpi-wrap"><div className="kpi-grid">
        {METRICS.map(m => {
          const x = series(m.k), a = toDate(x.actual), p = toDate(x.plan);
          const empty = (m.k === 'costs' || m.k === 'ebitda') && !assigned;
          return (
            <div key={m.k} className="kpi">
              <div className="kpi-label">{m.label} · actual{upto > 0 && upto < 12 ? ` to ${MONTHS[upto - 1]}` : ''}</div>
              <div className="kpi-value">{upto === 0 || (empty && m.k === 'costs') ? '—' : raw(a)}<span className="kpi-unit">{b.currency}</span></div>
              <div className="kpi-sub">budget {upto > 0 && upto < 12 ? 'to date ' : ''}{raw(upto ? p : sum(x.plan))}{upto > 0 && !(empty && m.k === 'costs') && <> · <span className={tone(a - p, m.moreIsBad)}>{reached(a, p)}</span></>}</div>
              {m.k === 'ebitda' && !assigned && <div className="kpi-sub">without operating costs yet</div>}
            </div>
          );
        })}
      </div></div>

      <section className="bg-card border border-line rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <h2 className="m-0 text-sm font-semibold">{meta.label} · budget and actual {b.year}</h2>
          <div role="group" aria-label="Figure" className="flex flex-wrap gap-1 p-1 rounded-lg border border-edge">
            {METRICS.map(m => <button key={m.k} type="button" aria-pressed={metric === m.k} onClick={() => setMetric(m.k)} className={`h-7 px-2.5 rounded-md text-xs font-semibold ${metric === m.k ? 'bg-white/10 text-ink' : 'text-muted'}`}>{m.label}</button>)}
          </div>
        </div>
        <LineChart label={meta.label} a={{ values: s.actual, upto, name: 'Actual' }} b={{ values: s.plan, upto: 12, dashed: true, name: 'Budget' }} />
        <div className="overflow-x-auto border-t border-line2">
          <table className="w-full min-w-[720px] border-collapse text-[13px] tnum">
            <thead><tr className="text-xs text-note text-right"><th className={`${TH} text-left`}>Month</th><th className={TH}>Budget</th><th className={TH}>Actual</th><th className={TH}>Difference</th><th className={TH}>Budget · running</th><th className={TH}>Actual · running</th></tr></thead>
            <tbody>
              {MONTHS.map((m, i) => {
                const has = i < upto;
                return (
                  <tr key={m} className="text-right">
                    <td className={`${TD} text-left`}>{m}</td><td className={TD}>{n0(s.plan[i])}</td><td className={TD}>{has ? n0(s.actual[i]) : dash}</td>
                    <td className={`${TD} ${has ? tone(s.actual[i] - s.plan[i], meta.moreIsBad) : ''}`}>{has ? signed(s.actual[i] - s.plan[i]) : dash}</td>
                    <td className={`${TD} text-soft`}>{n0(running(s.plan)[i])}</td><td className={`${TD} text-soft`}>{has ? n0(running(s.actual)[i]) : dash}</td>
                  </tr>
                );
              })}
              <tr className="text-right font-bold">
                <td className={`${TD} text-left`}>{b.year}</td><td className={TD}>{n0(sum(s.plan))}</td><td className={TD}>{upto ? n0(toDate(s.actual)) : dash}</td>
                <td className={`${TD} ${upto ? tone(toDate(s.actual) - toDate(s.plan), meta.moreIsBad) : ''}`}>{upto ? signed(toDate(s.actual) - toDate(s.plan)) : dash}</td><td className={TD} /><td className={TD} />
              </tr>
            </tbody>
          </table>
        </div>
        {upto > 0 && upto < 12 && <div className="px-4 py-2.5 border-t border-line2 text-xs text-note">The difference in the last line compares actual and budget up to {MONTHS[upto - 1]}.{b.months?.[metric === 'ebitda' ? 'gp' : metric] ? '' : ' The budget per month is its quarter divided by three.'}</div>}
      </section>

      <section className="border glass glass-biz rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <h2 className="m-0 text-sm font-semibold text-biz-strong">Per project · {b.year}</h2>
          <span className="text-xs text-note">revenue from the invoices issued · gross profit from the booked deals under Projects</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] border-collapse text-[13px] tnum">
            <thead><tr className="text-xs text-note text-right"><th className={`${TH} text-left`}>Project</th><th className={TH}>Revenue budget</th><th className={TH}>Revenue actual</th><th className={TH}>Reached</th><th className={TH}>Gross profit budget</th><th className={TH}>Gross profit actual</th><th className={TH}>Open deals</th></tr></thead>
            <tbody>
              {act.projects.map(p => (
                <tr key={p.name} className="text-right">
                  <td className={`${TD} text-left font-semibold`}>{p.name}</td>
                  <td className={TD}>{p.budgetRevenue ? n0(p.budgetRevenue) : dash}</td><td className={TD}>{n0(p.revenue)}</td><td className={`${TD} ${p.budgetRevenue ? tone(p.revenue - p.budgetRevenue) : 'text-note'}`}>{reached(p.revenue, p.budgetRevenue)}</td>
                  <td className={TD}>{p.budgetGp ? n0(p.budgetGp) : dash}</td><td className={TD}>{n0(p.gp)}</td><td className={`${TD} text-note`}>{p.gpOpen ? n0(p.gpOpen) : '—'}</td>
                </tr>
              ))}
              <tr className="text-right font-bold">
                <td className={`${TD} text-left`}>Total</td>
                <td className={TD}>{n0(sum(act.projects.map(p => p.budgetRevenue)))}</td><td className={TD}>{n0(sum(act.revenue))}</td><td className={TD}>{reached(sum(act.revenue), sum(act.projects.map(p => p.budgetRevenue)))}</td>
                <td className={TD}>{n0(sum(act.projects.map(p => p.budgetGp)))}</td><td className={TD}>{n0(sum(act.gp))}</td><td className={`${TD} text-note`}>{sum(act.gpOpen) ? n0(sum(act.gpOpen)) : '—'}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className="px-4 py-2.5 border-t border-line2 text-xs text-note">Whole year, budget against actual so far. Gross profit counts only deals entered and booked under Projects; open deals are shown beside it and not added.</div>
      </section>

      <section className="bg-card border border-line rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <h2 className="m-0 text-sm font-semibold">Operating costs per cost line · {b.year}</h2>
          <span className="text-xs text-note">payments count where the payee is named here</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-[13px] tnum">
            <thead><tr className="text-xs text-note text-right"><th className={`${TH} text-left`}>Cost line</th><th className={`${TH} text-left`}>Payees · separated by commas</th><th className={TH}>Budget</th><th className={TH}>Actual</th><th className={TH}>Difference</th></tr></thead>
            <tbody>
              {act.lines.map(l => (
                <tr key={l.group} className="text-right align-top">
                  <td className={`${TD} text-left font-semibold`}>{l.group}</td>
                  <td className="px-4 py-1.5 border-t border-line2 text-left">
                    <input className="input !h-8 !text-[13px] w-full min-w-[220px]" aria-label={`Payees of ${l.group}`} defaultValue={l.match} placeholder="name on the bank statement" onBlur={ev => setMatch(l.group, ev.target.value)} onKeyDown={ev => { if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur(); }} />
                    {l.payees.length > 0 && <div className="text-xs text-note mt-1 whitespace-normal">found: {l.payees.join(' · ')}</div>}
                  </td>
                  <td className={TD}>{n0(l.budget)}</td><td className={TD}>{l.match ? n0(l.actual) : dash}</td>
                  <td className={`${TD} ${l.match ? tone(l.actual - l.budget, true) : ''}`}>{l.match ? signed(l.actual - l.budget) : dash}</td>
                </tr>
              ))}
              <tr className="text-right font-bold"><td className={`${TD} text-left`} colSpan={2}>Total</td><td className={TD}>{n0(sum(act.lines.map(l => l.budget)))}</td><td className={TD}>{assigned ? n0(sum(act.costs)) : dash}</td><td className={`${TD} ${assigned ? tone(sum(act.costs) - sum(act.lines.map(l => l.budget)), true) : ''}`}>{assigned ? signed(sum(act.costs) - sum(act.lines.map(l => l.budget))) : dash}</td></tr>
            </tbody>
          </table>
        </div>
        <div className="px-4 py-2.5 border-t border-line2 text-xs text-note">Whole-year budget against what was paid so far. From the Excel list before the first imported bank statement, from the statements after it. Payments to payees not named here are left out: goods bought, payments for others, exchanges.</div>
      </section>
    </>
  );
}

/** The budget's profit and loss: from revenue down to what is left after commissions and tax. Per quarter where the budget plans one. */
function ProfitLoss({ b, noOneOff }: { b: Budget; noOneOff: boolean }) {
  const t = totals(b, noOneOff);
  const q = !noOneOff && b.quarters ? b.quarters : undefined;
  const qs = [0, 1, 2, 3];
  const after = b.commissions != null || b.tax != null;
  const result = t.ebitda - (b.commissions || 0) - (b.tax || 0);
  const dash = <span className="text-note">—</span>;
  const neg = (v: number) => (Math.round(v) ? n0(-v) : n0(0));
  type Row = { k: string; fy: number | null; per?: (i: number) => number | null; minus?: boolean; strong?: boolean; sub?: string; tone?: string };
  const rows: Row[] = [
    { k: 'Revenue', fy: t.revenue, per: i => q!.revenue[i] },
    { k: 'Cost of sales', fy: t.revenue - t.gp, per: i => q!.revenue[i] - q!.gp[i], minus: true },
    { k: 'Gross profit', fy: t.gp, per: i => q!.gp[i], strong: true, sub: t.revenue ? `${((t.gp / t.revenue) * 100).toFixed(1)} % margin` : undefined },
    { k: 'Operating costs', fy: t.costs, per: i => q!.costs[i], minus: true },
    { k: 'EBITDA before commissions', fy: t.ebitda, per: i => q!.gp[i] - q!.costs[i], strong: true, sub: t.revenue ? `${((t.ebitda / t.revenue) * 100).toFixed(1)} % of revenue` : undefined },
    { k: 'Commissions', fy: b.commissions ?? null, per: i => q!.commissions?.[i] ?? null, minus: true },
    { k: 'Corporate tax', fy: b.tax ?? null, per: i => q!.tax?.[i] ?? null, minus: true },
    { k: 'Result after commissions and tax', fy: after ? result : null, per: i => (q!.commissions || q!.tax ? q!.gp[i] - q!.costs[i] - (q!.commissions?.[i] || 0) - (q!.tax?.[i] || 0) : null), strong: true, tone: after && result < 0 ? 'text-danger' : 'text-biz-strong' },
  ];
  const show = (r: Row, v: number | null) => (v == null ? dash : r.minus ? neg(v) : n0(v));
  return (
    <section className="border glass glass-biz rounded-xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <h2 className="m-0 text-sm font-semibold text-biz-strong">P&amp;L · {b.year}</h2>
        <span className="text-xs text-note">as planned in the budget · in {b.currency}{noOneOff && hasOneOff(b) ? ' · without one-off deals' : ''}</span>
      </div>
      <div className="overflow-x-auto">
        <table className={`w-full ${q ? 'min-w-[820px]' : ''} border-collapse text-[13px] tnum`}>
          {q && <thead><tr className="text-xs text-note text-right"><th className={`${TH} text-left`}> </th><th className={TH}>FY {b.year}</th>{qs.map(i => <th key={i} className={TH}>Q{i + 1}</th>)}</tr></thead>}
          <tbody>
            {rows.map(r => (
              <tr key={r.k} className={`text-right ${r.strong ? 'font-bold' : ''} ${r.tone || ''}`}>
                <td className={`${TD} text-left`}>{r.k}{r.sub && <span className="ml-2 text-xs font-normal text-note">{r.sub}</span>}</td>
                <td className={TD}>{show(r, r.fy)}</td>
                {q && qs.map(i => <td key={i} className={`${TD} font-normal text-soft ${i === 0 ? 'border-l border-line2' : ''}`}>{show(r, r.per!(i))}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!after && <div className="px-4 py-3 border-t border-line2 text-xs text-note">This budget names no commissions and no tax. Add them under Edit budget to see the result after both.</div>}
    </section>
  );
}

/** Plain form to correct a budget by hand. Nothing is saved before Save. */
function Editor({ b, set, onSave, onCancel, onDelete }: { b: Budget; set: (b: Budget) => void; onSave: () => void; onCancel: () => void; onDelete: () => void }) {
  const amt = (v: string) => parseAmount(v) ?? 0;
  const text = (label: string, value: string, on: (v: string) => void, cls = '') => <label className={`label ${cls}`}>{label}<input className="input" value={value} onChange={e => on(e.target.value)} /></label>;
  const numIn = (label: string, value: number | undefined, on: (v: string) => void) => (
    <span className="relative inline-block w-36">
      <input className="input tnum !w-full text-right !pr-12" inputMode="decimal" aria-label={label} defaultValue={value ?? ''} onBlur={e => on(e.target.value)} />
      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted pointer-events-none">{b.currency}</span>
    </span>
  );
  const updP = (id: string, patch: Partial<BudgetProject>) => set({ ...b, projects: b.projects.map(p => (p.id === id ? { ...p, ...patch } : p)) });
  const updC = (id: string, patch: Partial<BudgetCost>) => set({ ...b, costs: b.costs.map(c => (c.id === id ? { ...c, ...patch } : c)) });
  const updI = (id: string, patch: Partial<BudgetIncome>) => set({ ...b, income: b.income.map(i => (i.id === id ? { ...i, ...patch } : i)) });
  const del = (label: string, on: () => void) => <button type="button" className="btn btn-ghost btn-sm !text-danger" aria-label={`Remove ${label}`} onClick={on}>Remove</button>;
  return (
    <section className="bg-card border border-line rounded-xl p-4 flex flex-col gap-5">
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
        {text('Year', b.year, v => set({ ...b, year: v.trim() }))}
        {text('Title', b.title, v => set({ ...b, title: v }))}
        {text('Note', b.note || '', v => set({ ...b, note: v || undefined }), 'sm:col-span-4')}
      </div>
      <div>
        <h3 className="m-0 text-sm font-semibold mb-2">Projects · revenue and gross profit in {b.currency}</h3>
        <div className="flex flex-col gap-2">
          <div className="hidden sm:flex items-center gap-2 text-xs text-muted">
            <span className="w-64">Projects</span>
            <span className="w-36 text-right">Revenue / year</span>
            <span className="w-36 text-right">Gross profit / year</span>
          </div>
          {b.projects.map(p => (
            <div key={p.id} className="flex flex-wrap items-center gap-2">
              <input className="input !w-64" aria-label="Project" value={p.name} onChange={e => updP(p.id, { name: e.target.value })} />
              {numIn(`Revenue ${p.name}`, p.revenue, v => updP(p.id, { revenue: amt(v) }))}{numIn(`Gross profit ${p.name}`, p.gp, v => updP(p.id, { gp: amt(v) }))}
              {del(p.name, () => set({ ...b, projects: b.projects.filter(x => x.id !== p.id) }))}
              {(p.parts || []).length > 0 && <span className="text-xs text-note">{p.parts!.length} sub-lines are kept as they are</span>}
            </div>
          ))}
          <div><button type="button" className="btn btn-ghost btn-sm" onClick={() => set({ ...b, projects: [...b.projects, { id: uid('bp'), name: '', revenue: 0, gp: 0 }] })}>{Icon.plus}Add project</button></div>
        </div>
      </div>
      <div>
        <h3 className="m-0 text-sm font-semibold mb-2">Operating costs in {b.currency}</h3>
        <div className="flex flex-col gap-2">
          <div className="hidden sm:flex items-center gap-2 text-xs text-muted">
            <span className="w-56">Cost line</span>
            <span className="w-64">Item</span>
            <span className="w-36 text-right">Amount / year</span>
          </div>
          {b.costs.map(c => (
            <div key={c.id} className="flex flex-wrap items-center gap-2">
              <input className="input !w-56" aria-label="Cost line" value={c.group} onChange={e => updC(c.id, { group: e.target.value })} />
              <input className="input !w-64" aria-label="Item" value={c.name} onChange={e => updC(c.id, { name: e.target.value })} />
              {numIn(`Amount ${c.name}`, c.amount, v => updC(c.id, { amount: amt(v) }))}
              {del(c.name, () => set({ ...b, costs: b.costs.filter(x => x.id !== c.id) }))}
            </div>
          ))}
          <div><button type="button" className="btn btn-ghost btn-sm" onClick={() => set({ ...b, costs: [...b.costs, { id: uid('bc'), name: '', group: '', amount: 0 }] })}>{Icon.plus}Add cost</button></div>
        </div>
      </div>
      <div>
        <h3 className="m-0 text-sm font-semibold mb-2">Below EBITDA in {b.currency} · for the P&amp;L, leave empty when the budget names none</h3>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px]">
          <label className="flex items-center gap-2">Commissions / year{numIn('Commissions per year', b.commissions, v => set({ ...b, commissions: v.trim() ? Math.abs(amt(v)) : undefined }))}</label>
          <label className="flex items-center gap-2">Corporate tax / year{numIn('Corporate tax per year', b.tax, v => set({ ...b, tax: v.trim() ? Math.abs(amt(v)) : undefined }))}</label>
        </div>
      </div>
      <div>
        <h3 className="m-0 text-sm font-semibold mb-2">Your private income in {b.currency} · leave the amount empty when it is not set yet</h3>
        <div className="flex flex-col gap-2">
          <div className="hidden sm:flex items-center gap-2 text-xs text-muted">
            <span className="w-64">Source</span>
            <span className="w-36 text-right">Amount / year</span>
            <span>Note</span>
          </div>
          {b.income.map(i => (
            <div key={i.id} className="flex flex-wrap items-center gap-2">
              <input className="input !w-64" aria-label="Source" value={i.name} onChange={e => updI(i.id, { name: e.target.value })} />
              {numIn(`Amount ${i.name}`, i.amount, v => updI(i.id, { amount: v.trim() ? amt(v) : undefined }))}
              <input className="input flex-1 min-w-[12rem]" aria-label="Note" value={i.note || ''} onChange={e => updI(i.id, { note: e.target.value || undefined })} />
              {del(i.name, () => set({ ...b, income: b.income.filter(x => x.id !== i.id) }))}
            </div>
          ))}
          <div><button type="button" className="btn btn-ghost btn-sm" onClick={() => set({ ...b, income: [...b.income, { id: uid('bi'), name: '' }] })}>{Icon.plus}Add source</button></div>
        </div>
      </div>
      <div className="flex flex-wrap justify-between gap-2">
        <button type="button" className="btn btn-ghost !text-danger" onClick={onDelete}>Delete budget</button>
        <div className="flex gap-2"><button type="button" className="btn btn-ghost" onClick={onCancel}>Discard</button><button type="button" className="btn btn-primary" onClick={onSave}>Save</button></div>
      </div>
    </section>
  );
}
