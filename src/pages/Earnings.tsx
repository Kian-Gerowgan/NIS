import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { useStore } from '../store';
import { CURRENCIES, type Currency, type Deal, type IncomeSource, type Project } from '../types';
import { EARN_BOX, EARN_BOX_STRONG, Empty, EyeButton, Icon, MASK, Modal, Segmented, ask } from '../ui';
import { SavingsSummary, ShipmentsSection, U } from './Shipments';
import { OrdersSection } from './Orders';
import { AccountPage, emptyAccount } from './Account';
import { FIELD_LABELS, METHOD_LABEL, allDeals, commission, convert, dealSplit, dueMonths, inPeriod, nexiumEarning, orderCalc, orderedProjects, settleCur, type Period } from '../finance';
import { longDate, money, monthLabel, norm, parseAmount, today, uid } from '../util';

export function Earnings({ path = [] }: { path?: string[] }) {
  const { data } = useStore();
  if (path[0] === 'projects') return <SubPage title="Manage projects"><Projects /></SubPage>;
  const project = path[0] ? (data.projects || []).find(p => p.id === path[0]) : undefined;
  if (project) return <ProjectPage project={project} sectionId={path[1]} />;
  return <Overview view="projects" />;
}

/** You › Income: what you earned from the projects and your fixed income. */
export function Income() { return <Overview view="income" />; }

function SubPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-5">
      <div>
        <nav aria-label="Breadcrumb" className="text-[13px] text-muted flex items-center gap-1.5">
          <a href="#earnings" className="text-muted hover:text-ink no-underline">Projects</a><span aria-hidden="true">›</span><span className="text-ink">{title}</span>
        </nav>
        <h1 className="m-0 mt-1.5 text-2xl font-bold">{title}</h1>
      </div>
      {children}
    </div>
  );
}

/* ---------------- Overview ---------------- */

const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4'];

/** Year + month/quarter filter. Returns the chosen period and its label. */
function usePeriod(dates: string[]) {
  const thisYear = today().slice(0, 4);
  const years = useMemo(() => [...new Set([thisYear, ...dates.map(x => x.slice(0, 4))])].sort().reverse(), [dates, thisYear]);
  const [year, setYear] = useState<string>(() => { try { return localStorage.getItem('nl:earn:year') || thisYear; } catch { return thisYear; } });
  const [part, setPart] = useState('all');
  const pickYear = (y: string) => { setYear(y); if (y === 'all') setPart('all'); try { localStorage.setItem('nl:earn:year', y); } catch { /* ignore */ } };
  let period: Period = null, label = 'All time';
  if (year !== 'all') {
    if (part === 'all') { period = { from: `${year}-01`, to: `${year}-12` }; label = year; }
    else if (part.startsWith('Q')) { const q = Number(part[1]); period = { from: `${year}-${String(q * 3 - 2).padStart(2, '0')}`, to: `${year}-${String(q * 3).padStart(2, '0')}` }; label = `${part} ${year}`; }
    else { period = { from: `${year}-${part}`, to: `${year}-${part}` }; label = monthLabel(`${year}-${part}`); }
  }
  const control = (
    <div className="flex flex-wrap items-center gap-2">
      <select className="input !h-9 !w-auto" value={year} aria-label="Year" onChange={e => pickYear(e.target.value)}>
        <option value="all">All years</option>
        {years.map(y => <option key={y} value={y}>{y}</option>)}
      </select>
      <select className="input !h-9 !w-auto" value={year === 'all' ? 'all' : part} aria-label="Quarter or month" disabled={year === 'all'} onChange={e => setPart(e.target.value)}>
        <option value="all">Whole year</option>
        <optgroup label="Quarter">{QUARTERS.map(q => <option key={q} value={q}>{q}</option>)}</optgroup>
        <optgroup label="Month">{Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')).map(m => <option key={m} value={m}>{monthLabel(`2000-${m}`, false)}</option>)}</optgroup>
      </select>
    </div>
  );
  return { period, label, control };
}

/** Earnings at a glance: per project what Nexium earned and what you earned, for a chosen period. */
function Overview({ view }: { view: 'projects' | 'income' }) {
  const { data } = useStore();
  const cur = settleCur(data);
  const rates = data.settings.rates;
  const deals = useMemo(() => allDeals(data), [data]);
  const sources = data.incomeSources || [];
  const allDates = useMemo(() => [...deals.map(d => d.date), ...sources.flatMap(s => Object.keys(s.received))], [deals, sources]);
  const { period, label, control } = usePeriod(allDates);
  const thisMonth = today().slice(0, 7);

  const sum = useSum();
  const inP = deals.filter(d => inPeriod(d.date, period));
  // Revenue per project: the invoices issued to the project's customer (cancelled and proforma invoices left out).
  const names = orderedProjects(data).map(p => ({ id: p.id, keys: [p.name, p.account?.customer].filter(Boolean).map(x => norm(x!)).filter(k => k.length > 2) }));
  const revenueOf = new Map<string, number>();
  let otherRev = 0;
  for (const i of data.invoiceBook || []) {
    if (i.side !== 'debitor' || i.cancelled || i.proforma || !inPeriod(i.date, period)) continue;
    const n = norm(i.party);
    const hit = names.find(x => x.keys.some(k => n.includes(k) || (n.length > 2 && k.includes(n))));
    const v = convert(i.net ?? i.gross, i.currency, cur, rates);
    if (hit) revenueOf.set(hit.id, (revenueOf.get(hit.id) || 0) + v); else otherRev += v;
  }
  const rows = orderedProjects(data).map(p => {
    const ds = inP.filter(d => d.projectId === p.id);
    const secs = (p.sections || []).map(s => ({ s, t: sum(ds.filter(d => d.sectionId === s.id)) }));
    return { p, t: sum(ds), secs, rev: revenueOf.get(p.id) || 0 };
  });
  const revTotal = rows.reduce((s, r) => s + r.rev, 0) + otherRev;
  const margin = (gp: number, rev: number) => (rev > 0 ? `${((gp / rev) * 100).toFixed(1)} %` : '—');
  const total = sum(inP.filter(d => rows.some(r => r.p.id === d.projectId)));
  const fixedRows = sources.map(s => {
    const got = Object.keys(s.received).filter(m => inPeriod(m, period));
    const due = dueMonths(s, thisMonth).filter(m => m < thisMonth && inPeriod(m, period) && !s.received[m]).length; // the running month only counts once it is over
    return { s, months: got.length, amount: got.length * convert(s.amount, s.currency, cur, rates), missing: due };
  }).filter(r => r.months || r.missing);
  const fixed = fixedRows.reduce((s, r) => s + r.amount, 0);
  // The same in AED, as it is transferred (rates from Settings).
  const fixedAed = fixedRows.reduce((s, r) => s + r.months * convert(r.s.amount, r.s.currency, 'AED', rates), 0);
  // Fixed income running in the chosen period (all time: every source), amounts per month.
  const monthly = sources.filter(s => !period || (s.start <= period.to && (!s.end || s.end >= period.from)));
  const m = (v: number) => (v ? <>{money(v)}<U c={cur} /></> : '—');
  // Months the period covers so far (up to and including the running month), for the average per month.
  const monthsSoFar = (() => {
    const first = period ? period.from : allDates.map(x => x.slice(0, 7)).sort()[0] || thisMonth;
    const last = period && period.to < thisMonth ? period.to : thisMonth;
    if (first > last) return 0;
    const [fy, fm] = first.split('-').map(Number), [ly, lm] = last.split('-').map(Number);
    return (ly - fy) * 12 + (lm - fm) + 1;
  })();
  const avg = monthsSoFar ? (total.mine + fixed) / monthsSoFar : 0;
  // Numbers hidden per tile (eye in the tile's corner, remembered on this device).
  const [hid, setHid] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem('nl:earn:hidden') || '{}'); } catch { return {}; } });
  // Projects with subprojects show one total line; a click opens the subprojects below it.
  const [openPr, setOpenPr] = useState<Record<string, boolean>>({});
  const flipHid = (id: string) => setHid(h => { const n = { ...h, [id]: !h[id] }; try { localStorage.setItem('nl:earn:hidden', JSON.stringify(n)); } catch { /* ignore */ } return n; });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="m-0 text-2xl font-bold">{view === 'projects' ? 'Projects' : 'Income'}</h1>
          <div className="text-note mt-1">{view === 'projects' ? 'What Nexium earned per project, and your share of it' : 'What you earned from the projects, and your fixed income'}</div>
        </div>
        {control}
      </div>

      <div className="kpi-cols">
        {[
          { id: 'rev', k: 'Revenue', v: revTotal, hint: 'invoices issued', on: 'projects' },
          { id: 'nexium', k: 'Gross profit', v: total.nexium, hint: 'what Nexium earned on booked deals', on: 'projects' },
          { id: 'margin', k: 'Margin', v: 0, text: margin(total.nexium, revTotal), hint: 'gross profit ÷ revenue', on: 'projects' },
          { id: 'commission', k: 'Commission to you', v: total.mine, hint: total.open ? `booked · ${money(total.open)} open` : 'booked', on: 'projects' },
          { id: 'projects', k: 'Your earnings from projects', v: total.mine, hint: total.open ? `+ ${hid.projects ? MASK : money(total.open)} ${cur} open` : 'commissions booked', mine: true, on: 'income' },
          { id: 'fixed', k: 'Your fixed income', v: fixed, hint: 'received', mine: true, sub: cur === 'AED' ? undefined : `≈ ${money(fixedAed)} AED`, on: 'income' },
          { id: 'total', k: 'Your earnings in total', v: total.mine + fixed, hint: label, mine: true, strong: true, avg: true, on: 'income' },
        ].filter(x => x.on === view).map(x => (
          <div key={x.k} className={`min-w-0 rounded-xl p-4 border ${x.strong ? EARN_BOX_STRONG : x.mine ? EARN_BOX : 'bg-card border-line'}`}>
            <div className="flex items-start justify-between gap-2">
              <div className={`kpi-label ${x.mine ? 'text-earn' : ''}`}>{x.k}</div>
              <EyeButton visible={!hid[x.id]} onToggle={() => flipHid(x.id)} label={x.k} />
            </div>
            <div className={`kpi-value truncate ${x.mine ? 'text-earn-strong' : ''}`}>{hid[x.id] ? MASK : x.text ?? money(x.v)}{!x.text && <span className={`kpi-unit ${x.mine ? 'text-earn-strong/80' : ''}`}>{cur}</span>}</div>
            <div className={`kpi-sub ${x.mine ? 'text-earn-strong/80' : ''}`}>{x.hint}</div>
            {x.sub && <div className="text-[13px] mt-0.5 tnum text-earn-strong/80">{hid[x.id] ? MASK : x.sub}</div>}
            {x.avg && monthsSoFar > 0 && (
              <div className="mt-2 pt-2 border-t border-earn/30 flex items-baseline justify-between gap-2 text-[13px] text-earn-strong/80">
                <span>Average / month</span>
                <span className="tnum whitespace-nowrap">{hid[x.id] ? MASK : money(avg)} <span className="text-xs">{cur}</span></span>
              </div>
            )}
          </div>
        ))}
      </div>

      {view === 'projects' && <section className="bg-card border border-line rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-line">
          <h2 className="m-0 text-base font-bold">Projects · {label}</h2>
          <span className="text-xs text-note">in {cur} · revenue from the invoices issued, gross profit from the booked deals</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] border-collapse text-[13px] tnum">
            <thead><tr className="text-xs text-muted">
              <th className="px-4 py-2 text-left font-semibold">Project</th>
              <th className="px-4 py-2 text-right font-semibold">Revenue</th>
              <th className="px-4 py-2 text-right font-semibold">Gross profit</th>
              <th className="px-4 py-2 text-right font-semibold">Margin</th>
              <th className="px-4 py-2 text-right font-semibold">Commission to you</th>
            </tr></thead>
            <tbody>
              {rows.map(({ p, t, secs, rev }) => (
                <Fragment key={p.id}>
                  <tr className="border-t border-line2 cursor-pointer hover:bg-sel/40" aria-expanded={secs.length ? !!openPr[p.id] : undefined}
                    onClick={() => { if (secs.length) setOpenPr(o => ({ ...o, [p.id]: !o[p.id] })); else { location.hash = projectUrl(p.id); window.scrollTo(0, 0); } }}>
                    <td className="px-4 py-2.5">
                      {secs.length
                        ? <><button type="button" className="font-semibold text-ink">{p.name}<span className="ml-1.5 text-xs text-muted" aria-hidden="true">{openPr[p.id] ? '▾' : '▸'}</span></button>
                          {openPr[p.id] && <a href={projectUrl(p.id)} onClick={ev => { ev.stopPropagation(); window.scrollTo(0, 0); }} className="ml-3 text-xs text-note hover:text-ink no-underline">Open page ›</a>}</>
                        : <><a href={projectUrl(p.id)} className="font-semibold text-ink no-underline">{p.name}</a><span className="text-xs text-note"> · {t.count} deal{t.count === 1 ? '' : 's'}</span></>}
                    </td>
                    <td className="px-4 py-2.5 text-right">{m(rev)}</td>
                    <td className="px-4 py-2.5 text-right font-semibold">{m(t.nexium)}</td>
                    <td className="px-4 py-2.5 text-right text-muted">{margin(t.nexium, rev)}</td>
                    <td className="px-4 py-2.5 text-right text-soft">{m(t.mine)}</td>
                  </tr>
                  {openPr[p.id] && secs.map(({ s, t: st }) => (
                    <tr key={s.id} className="cursor-pointer hover:bg-sel/40 text-soft" onClick={() => { location.hash = projectUrl(p.id, s.id); window.scrollTo(0, 0); }}>
                      <td className="pl-9 pr-4 py-1.5">{s.name}<span className="text-xs text-note"> · {st.count}</span></td>
                      <td className="px-4 py-1.5 text-right text-note">—</td>
                      <td className="px-4 py-1.5 text-right">{m(st.nexium)}</td>
                      <td className="px-4 py-1.5 text-right text-note">—</td>
                      <td className="px-4 py-1.5 text-right">{m(st.mine)}</td>
                    </tr>
                  ))}
                </Fragment>
              ))}
              {otherRev > 0 && (
                <tr className="border-t border-line2 text-soft">
                  <td className="px-4 py-2.5">Other customers<span className="text-xs text-note"> · invoices that match no project</span></td>
                  <td className="px-4 py-2.5 text-right">{m(otherRev)}</td><td className="px-4 py-2.5 text-right text-note">—</td><td className="px-4 py-2.5 text-right text-note">—</td><td className="px-4 py-2.5 text-right text-note">—</td>
                </tr>
              )}
              <tr className="border-t-2 border-line font-bold bg-nfi/10">
                <td className="px-4 py-3">Total</td>
                <td className="px-4 py-3 text-right">{money(revTotal)}<U c={cur} /></td>
                <td className="px-4 py-3 text-right">{money(total.nexium)}<U c={cur} /></td>
                <td className="px-4 py-3 text-right text-muted font-normal">{margin(total.nexium, revTotal)}</td>
                <td className="px-4 py-3 text-right text-soft">{money(total.mine)}<U c={cur} /></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>}

      {view === 'income' && (
        <section className={`border rounded-xl overflow-hidden ${EARN_BOX}`}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-earn/30">
            <h2 className="m-0 text-base font-bold text-earn">Commissions per project · {label}</h2>
            <span className="text-xs text-note">in {cur} · booked counts in the settlement, open is expected</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] border-collapse text-[13px] tnum">
              <thead><tr className="text-xs text-note">
                <th className="px-4 py-2 text-left font-semibold">Project</th><th className="px-4 py-2 text-right font-semibold">Booked</th><th className="px-4 py-2 text-right font-semibold">Open</th>
              </tr></thead>
              <tbody>
                {rows.filter(r => r.t.mine || r.t.open).map(({ p, t }) => (
                  <tr key={p.id} className="border-t border-earn/20">
                    <td className="px-4 py-2.5"><a href={projectUrl(p.id)} onClick={() => window.scrollTo(0, 0)} className="font-semibold text-ink no-underline hover:underline">{p.name}</a></td>
                    <td className="px-4 py-2.5 text-right font-semibold text-earn-strong">{m(t.mine)}</td>
                    <td className="px-4 py-2.5 text-right text-earn/70">{m(t.open)}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-earn/30 font-bold">
                  <td className="px-4 py-3">All projects</td>
                  <td className="px-4 py-3 text-right text-earn-strong">{money(total.mine)}<U c={cur} /></td>
                  <td className="px-4 py-3 text-right text-earn/70">{total.open ? <>{money(total.open)}<U c={cur} /></> : '—'}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}

      {view === 'income' && <FixedPanel monthly={monthly} />}

      {view === 'projects' && <div><a href="#earnings/projects" className="btn btn-ghost btn-sm no-underline">Manage projects (add, change order)</a></div>}
    </div>
  );
}

/* ---------------- Projects ---------------- */

const projectUrl = (pid: string, sid?: string) => `#earnings/${pid}${sid ? `/${sid}` : ''}`;

/** What Nexium earned, what you earned (booked) and what is still open for a set of deals, in the settlement currency.
 *  count = deals with something booked; all = every deal. */
function useSum() {
  const { data } = useStore();
  const cur = settleCur(data);
  const rates = data.settings.rates;
  return (ds: Deal[]) => {
    const sp = ds.map(d => ({ d, s: dealSplit(d) }));
    const add = (k: 'booked' | 'open' | 'nexium') => sp.reduce((t, x) => t + convert(x.s[k], x.d.currency, cur, rates), 0);
    return { count: sp.filter(x => x.s.booked || x.d.status === 'booked').length, all: ds.length, nexium: add('nexium'), mine: add('booked'), open: add('open') };
  };
}

/** Booked and open commissions of a set of deals, in the settlement currency. */
function useTotals() {
  const sum = useSum();
  return (ds: Deal[]) => { const t = sum(ds); return { count: ds.length, booked: t.mine, pending: t.open }; };
}

function Totals({ t, cur, big }: { t: { booked: number; pending: number }; cur: string; big?: boolean }) {
  return (
    <div className="flex items-center gap-5 tnum">
      {t.pending > 0 && <div className="text-right"><div className="text-[12px] text-muted">Open</div><div className={`font-semibold text-earn/70 ${big ? 'text-lg' : ''}`}>{money(t.pending)} {cur}</div></div>}
      <div className="text-right"><div className="text-[12px] text-muted">Booked</div><div className={`font-bold text-earn-strong ${big ? 'text-lg' : ''}`}>{money(t.booked)} {cur}</div></div>
    </div>
  );
}

/** List of projects; each opens its own page. */
function Projects() {
  const { data, setProjectOrder } = useStore();
  const [editProject, setEditProject] = useState<Project | null | undefined>(undefined);
  const [sorting, setSorting] = useState(false);
  const totals = useTotals();
  const cur = settleCur(data);
  const projects = orderedProjects(data);
  const deals = useMemo(() => allDeals(data), [data]);
  const move = (i: number, j: number) => {
    if (j < 0 || j >= projects.length) return;
    const ids = projects.map(p => p.id);
    const [x] = ids.splice(i, 1); ids.splice(j, 0, x);
    setProjectOrder(ids);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-between items-center gap-3">
        <span className="text-[13px] text-note">{sorting ? 'Move projects up or down. The sidebar follows the same order.' : 'Booked commissions count in the settlement with Nexium; open ones are expected.'}</span>
        <div className="flex gap-2">
          {projects.length > 1 && <button type="button" className={`btn btn-sm ${sorting ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setSorting(s => !s)}>{sorting ? 'Done' : 'Change order'}</button>}
          {!sorting && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditProject(null)}>{Icon.plus}New project</button>}
        </div>
      </div>
      {projects.length === 0 ? (
        <Empty title="No projects yet">Add a project, or upload your Excel under Import: the commission lines below “Konto 2025” are taken over.</Empty>
      ) : sorting ? projects.map((p, i) => (
        <div key={p.id} className="bg-card border border-line rounded-xl flex items-center justify-between gap-3 px-4 py-2.5">
          <span className="flex items-center gap-3 min-w-0"><span className="text-xs text-muted tnum w-5 text-right">{i + 1}</span><span className="font-semibold truncate">{p.name}</span></span>
          <span className="flex gap-1.5 flex-none">
            <button type="button" className="btn btn-ghost btn-sm" aria-label={`Move ${p.name} to the top`} disabled={i === 0} onClick={() => move(i, 0)}>⤒</button>
            <button type="button" className="btn btn-ghost btn-sm" aria-label={`Move ${p.name} up`} disabled={i === 0} onClick={() => move(i, i - 1)}>↑</button>
            <button type="button" className="btn btn-ghost btn-sm" aria-label={`Move ${p.name} down`} disabled={i === projects.length - 1} onClick={() => move(i, i + 1)}>↓</button>
            <button type="button" className="btn btn-ghost btn-sm" aria-label={`Move ${p.name} to the bottom`} disabled={i === projects.length - 1} onClick={() => move(i, projects.length - 1)}>⤓</button>
          </span>
        </div>
      )) : projects.map(p => {
        const t = totals(deals.filter(d => d.projectId === p.id));
        const secs = p.sections || [];
        return (
          <a key={p.id} href={projectUrl(p.id)} onClick={() => window.scrollTo(0, 0)} className="bg-card border border-line rounded-xl flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 no-underline text-ink hover:bg-sel/40">
            <div className="min-w-0">
              <div className="font-semibold text-[15px]">{p.name}</div>
              <div className="text-xs text-note">{secs.length ? secs.map(s => s.name).join(' · ') : `${t.count} deal${t.count === 1 ? '' : 's'}`}{p.note ? ` · ${p.note}` : ''}</div>
            </div>
            <div className="flex items-center gap-5"><Totals t={t} cur={cur} /><span className="text-muted" aria-hidden="true">›</span></div>
          </a>
        );
      })}
      {editProject !== undefined && <ProjectEditor project={editProject || undefined} onClose={() => setEditProject(undefined)} />}
    </div>
  );
}

/** One project's page. With subpages (sections) it shows them as tabs: an overview first, then one tab each. */
function ProjectPage({ project, sectionId }: { project: Project; sectionId?: string }) {
  const { data } = useStore();
  const [editProject, setEditProject] = useState(false);
  const [editDeal, setEditDeal] = useState<{ deal?: Deal } | null>(null);
  const cur = settleCur(data);
  const secs = project.sections || [];
  const section = secs.find(s => s.id === sectionId);
  const all = allDeals(data).filter(d => d.projectId === project.id);
  const unsorted = secs.length ? all.filter(d => !d.sectionId || !secs.some(s => s.id === d.sectionId)) : [];
  const shown = section ? all.filter(d => d.sectionId === section.id) : secs.length ? [] : all;
  // The project's own overview has a period filter; a subpage always lists everything.
  const { period, label, control } = usePeriod(all.map(d => d.date));
  const sum = useSum();
  const overview = secs.length > 0 && !section;
  const inP = all.filter(d => inPeriod(d.date, period));
  const isOrders = !!section && (section.kind === 'orders' || shown.some(d => d.order));
  const isShipments = !!section && (section.kind === 'shipments' || shown.some(d => d.shipment));
  const secRows = secs.map(s => ({ s, t: sum(inP.filter(d => d.sectionId === s.id)) }));
  const secTotal = sum(inP);
  const mm = (v: number) => (v ? <>{money(v)}<U c={cur} /></> : '—');
  // Gross profit of deals that are not booked yet.
  const gpOpenOf = (ds: Deal[]) => ds.reduce((v, d) => v + convert(Math.max(0, nexiumEarning(d) - dealSplit(d).nexium), d.currency, cur, data.settings.rates), 0);
  const own = section ? shown : all;
  const fxCurs = [...new Set(own.map(d => d.currency))].filter(c => c !== cur);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <nav aria-label="Breadcrumb" className="text-[13px] text-muted flex flex-wrap items-center gap-1.5">
          <a href="#earnings" className="text-muted hover:text-ink no-underline">Projects</a><span aria-hidden="true">›</span>
          {section ? <><a href={projectUrl(project.id)} className="text-muted hover:text-ink no-underline">{project.name}</a><span aria-hidden="true">›</span><span className="text-ink">{section.name}</span></> : <span className="text-ink">{project.name}</span>}
        </nav>
        <div className={`flex flex-wrap justify-between gap-3 mt-1.5 items-end`}>
          <div>
            <h1 className="m-0 text-2xl font-bold">{section ? section.name : project.name}</h1>
            {project.note && !section && <div className="text-note mt-1">{project.note}</div>}
          </div>
          {!section && <div className="ml-auto">{control}</div>}
        </div>
      </div>

      {!section && <ProjectHead project={project} deals={inP} period={period} label={label} />}
      {!section && fxCurs.length > 0 && <div className="text-xs text-note -mt-2">{fxCurs.map(c => `rate 1 ${c} = ${convert(1, c, cur, data.settings.rates).toFixed(4)} ${cur}`).join(' · ')} · rate from Settings{data.settings.ratesDate ? `, last changed ${longDate(data.settings.ratesDate)}` : ', not dated'}</div>}

      {secs.length > 0 && (
        <div role="tablist" aria-label={`${project.name} pages`} className="md:hidden flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line">
          {[{ id: '', name: 'Overview' }, ...secs].map(s => {
            const on = (section?.id || '') === s.id;
            return (
              <a key={s.id || 'overview'} role="tab" aria-selected={on} href={projectUrl(project.id, s.id || undefined)}
                className={`px-3.5 py-2.5 -mb-px border-b-2 whitespace-nowrap text-sm no-underline ${on ? 'border-ink text-ink font-semibold' : 'border-transparent text-muted hover:text-ink'}`}>{s.name}</a>
            );
          })}
        </div>
      )}

      {project.account && !section ? (
        <AccountPage key={project.id} project={project} year={period ? period.from.slice(0, 4) : ''} />
      ) : overview ? (
        <>
          <section className="bg-card border border-line rounded-xl overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-line">
              <h2 className="m-0 text-base font-bold">Per subproject · {label}</h2>
              <span className="text-xs text-note">Amounts in {cur} · booked</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] border-collapse text-[13px] tnum">
                <thead><tr className="text-xs text-muted">
                  <th className="px-4 py-2 text-left font-semibold">Subproject</th>
                  <th className="px-4 py-2 text-right font-semibold">Deals</th>
                  <th className="px-4 py-2 text-right font-semibold">Gross profit</th>
                  <th className="px-4 py-2 text-right font-semibold">Still open</th>
                  <th className="px-4 py-2 text-right font-semibold">After commission</th>
                  <th className="px-4 py-2 text-right font-semibold text-earn">Commission to you</th>
                </tr></thead>
                <tbody>
                  {secRows.map(({ s, t: st }) => (
                    <tr key={s.id} className="border-t border-line2 cursor-pointer hover:bg-sel/40" onClick={() => { location.hash = projectUrl(project.id, s.id); window.scrollTo(0, 0); }}>
                      <td className="px-4 py-2.5"><a href={projectUrl(project.id, s.id)} className="font-semibold text-ink no-underline">{s.name}</a></td>
                      <td className="px-4 py-2.5 text-right text-note">{st.all || '—'}</td>
                      <td className="px-4 py-2.5 text-right font-semibold">{mm(st.nexium)}</td>
                      <td className="px-4 py-2.5 text-right text-note">{mm(gpOpenOf(inP.filter(d => d.sectionId === s.id)))}</td>
                      <td className="px-4 py-2.5 text-right">{mm(st.nexium - st.mine)}</td>
                      <td className="px-4 py-2.5 text-right text-earn-strong">{mm(st.mine)}</td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-line font-bold bg-nfi/10">
                    <td className="px-4 py-3">Total {project.name}</td>
                    <td className="px-4 py-3 text-right text-note font-normal">{secTotal.all || '—'}</td>
                    <td className="px-4 py-3 text-right">{money(secTotal.nexium)}<U c={cur} /></td>
                    <td className="px-4 py-3 text-right text-note font-normal">{mm(gpOpenOf(inP))}</td>
                    <td className="px-4 py-3 text-right">{money(secTotal.nexium - secTotal.mine)}<U c={cur} /></td>
                    <td className="px-4 py-3 text-right text-earn-strong">{money(secTotal.mine)}<U c={cur} /></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
          {unsorted.length > 0 && (
            <div className="bg-card border border-dashed border-dash rounded-xl overflow-hidden">
              <div className="px-4 py-3 text-[13px] text-soft font-semibold">{unsorted.length} deal{unsorted.length === 1 ? '' : 's'} not on a subpage yet</div>
              <DealTable deals={unsorted} onOpen={deal => setEditDeal({ deal })} />
            </div>
          )}
        </>
      ) : isShipments && section ? (
        <ShipmentsSection project={project} section={section} />
      ) : isOrders && section ? (
        <OrdersSection project={project} section={section} />
      ) : project.layout === 'orders' && !secs.length ? (
        <OrdersSection project={project} summary={false} />
      ) : (
        <>
        {section && <SavingsSummary deals={shown} noun={shown.length > 0 && shown.every(d => d.method === 'savings') ? 'savings' : 'commission'} />}
        <div className="flex justify-end"><button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditDeal({})}>{Icon.plus}Add deal</button></div>
        <section className="bg-card border border-line rounded-xl overflow-hidden">
          {shown.length === 0 ? <div className="px-4 py-6 text-[13px] text-muted">No deals here yet.</div> : <DealTable deals={shown} total onOpen={deal => setEditDeal({ deal })} />}
        </section>
        </>
      )}

      <div><button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditProject(true)}>Edit project & subpages</button></div>
      {editProject && <ProjectEditor project={project} onClose={() => setEditProject(false)} />}
      {editDeal && <DealEditor deal={editDeal.deal} projectId={project.id} sectionId={section?.id} onClose={() => setEditDeal(null)} />}
    </div>
  );
}

/** The project for the company, at the top of its page: revenue, gross profit, margin against the budget,
 *  what stays with Nexium, and below that the commission as one line. */
function ProjectHead({ project, deals, period, label }: { project: Project; deals: Deal[]; period: Period; label: string }) {
  const { data } = useStore();
  const cur = settleCur(data);
  const rates = data.settings.rates;
  const sum = useSum();
  const s = sum(deals);
  const gpOpen = deals.reduce((v, d) => v + convert(Math.max(0, nexiumEarning(d) - dealSplit(d).nexium), d.currency, cur, rates), 0);
  const keys = [project.name, project.account?.customer].filter(Boolean).map(x => norm(x!)).filter(k => k.length > 2);
  const invoices = (data.invoiceBook || []).filter(i => i.side === 'debitor' && !i.cancelled && !i.proforma && inPeriod(i.date, period)
    && keys.some(k => norm(i.party).includes(k) || (norm(i.party).length > 2 && k.includes(norm(i.party)))));
  const revenue = invoices.reduce((v, i) => v + convert(i.net ?? i.gross, i.currency, cur, rates), 0);
  // Planned margin: the budget of the year shown, without its one-off deals.
  const year = period && period.from.slice(0, 4) === period.to.slice(0, 4) ? period.from.slice(0, 4) : '';
  const line = (data.budgets || []).find(b => b.year === year)?.projects.find(p => (p.match || p.name).split(/[,/]/).map(norm).filter(x => x.length > 2).some(k => keys.some(n => n.includes(k) || k.includes(n))));
  const off = (k: 'revenue' | 'gp') => (line?.parts || []).filter(x => x.oneOff).reduce((v, x) => v + x[k], 0);
  const planned = line && line.revenue - off('revenue') > 0 ? (line.gp - off('gp')) / (line.revenue - off('revenue')) : null;
  const actual = revenue > 0 ? s.nexium / revenue : null;
  const whole = (v: number) => money(Math.round(v)).replace(/\.00$/, '');
  const pc = (v: number | null) => (v == null ? '—' : `${(v * 100).toFixed(1)} %`);
  const U2 = <span className="kpi-unit">{cur}</span>;
  // The commission as agreed: your percentage and what it applies to, when every deal of the project has the same terms.
  // A saving can be shared with the customer; then Nexium keeps what is left after your part and the customer's.
  const same = <T,>(xs: T[]) => (xs.length > 0 && xs.every(x => x === xs[0]) ? xs[0] : undefined);
  const basis = same(deals.map(d => (d.shipment || d.order?.basis === 'saving' || (!d.order && d.method === 'savings') ? 'saving' : d.order?.basis === 'cost' ? 'supplier invoices' : d.order || d.method === 'margin' ? 'margin' : '')));
  const pct = same(deals.map(d => d.share ?? 100));
  const partner = same(deals.map(d => d.order?.partnerShare || 0));
  // A saving shared with the customer: the whole saving, of which the customer's part never reaches Nexium's books.
  const shared = basis === 'saving' && !!partner && deals.every(d => d.order);
  const savingOf = (booked: boolean) => deals.filter(d => (d.status === 'booked') === booked).reduce((v, d) => v + convert(orderCalc(d).saving, d.currency, cur, rates), 0);
  const customer = project.account?.customer || project.name;
  const parts = deals.reduce((v, d) => {
    const cv = (x: number) => convert(x, d.currency, cur, rates);
    const sp = dealSplit(d), oc = orderCalc(d), on = d.status === 'booked' ? 0 : 1;
    v.theirs[on] += cv(oc.saving - oc.earned);
    v.mine[0] += cv(sp.booked); v.mine[1] += cv(sp.open);
    v.nexium[0] += cv(sp.nexium - sp.booked); v.nexium[1] += cv(nexiumEarning(d) - sp.nexium - sp.open);
    return v;
  }, { theirs: [0, 0], nexium: [0, 0], mine: [0, 0] });
  const splitRows = shared ? [
    { k: customer, p: partner!, v: parts.theirs, tone: '', fill: 'bg-edge' },
    { k: 'Nexium', p: 100 - pct! - partner!, v: parts.nexium, tone: 'text-biz-strong', fill: 'bg-biz' },
    { k: 'Commission to you', p: pct!, v: parts.mine, tone: 'text-earn-strong', fill: 'bg-earn' },
  ] : [];
  const terms = basis && pct != null ? `${pct} % of the ${basis}${basis === 'saving' && partner ? ` · Nexium keeps ${100 - pct - partner} %, ${project.account?.customer || project.name} ${partner} %` : basis !== 'supplier invoices' && pct < 100 ? ` · Nexium keeps ${100 - pct} %` : ''}` : '';
  return (
    <div className="flex flex-col gap-2.5">
      <div className={`grid gap-3 grid-cols-1 sm:grid-cols-2 ${shared ? 'xl:grid-cols-5' : 'xl:grid-cols-4'}`}>
        <div className="kpi"><div className="kpi-label">Revenue · {label}</div><div className="kpi-value">{revenue ? whole(revenue) : '—'}{revenue > 0 && U2}</div><div className="kpi-sub">{invoices.length ? `${invoices.length} invoice${invoices.length === 1 ? '' : 's'} issued` : 'no invoices issued'}</div></div>
        {shared && <div className="kpi"><div className="kpi-label">Total saving</div><div className="kpi-value">{whole(savingOf(true))}{U2}</div><div className="kpi-sub">{savingOf(false) > 0 ? `settled · ${whole(savingOf(false))} still open` : 'settled orders'} · shared by {customer}, Nexium and you</div></div>}
        <div className="kpi"><div className="kpi-label">Gross profit</div><div className="kpi-value">{whole(s.nexium)}{U2}</div><div className="kpi-sub">{shared ? `${100 - partner!} % of the saving · ${customer} keeps ${partner} %` : gpOpen > 0 ? `booked · ${whole(gpOpen)} still open` : 'booked deals'}{shared && gpOpen > 0 && ` · ${whole(gpOpen)} still open`}</div></div>
        <div className="kpi"><div className="kpi-label">Margin</div><div className={`kpi-value ${actual != null && planned != null ? (actual < planned ? 'text-danger' : 'text-earn-strong') : ''}`}>{pc(actual)}</div><div className="kpi-sub">{planned != null ? `planned ${pc(planned)}` : year ? `not in the ${year} budget` : 'gross profit ÷ revenue'}</div></div>
        <div className="kpi"><div className="kpi-label">After commission</div><div className="kpi-value">{whole(s.nexium - s.mine)}{U2}</div><div className="kpi-sub">what stays with Nexium</div></div>
      </div>
      {shared ? (
        <section className="bg-card border border-line rounded-xl overflow-hidden">
          <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 pt-3">
            <h2 className="m-0 text-base font-bold">How the saving is shared</h2>
            <a href="#income" onClick={() => window.scrollTo(0, 0)} className="text-[13px] text-note underline underline-offset-2">Income</a>
          </div>
          <div className="flex h-2.5 rounded-full overflow-hidden mx-4 mt-3" aria-hidden="true">{splitRows.map(r => <span key={r.k} className={r.fill} style={{ width: `${r.p}%` }} />)}</div>
          <div className="overflow-x-auto mt-1">
            <table className="w-full min-w-[460px] border-collapse text-[13px] tnum">
              <thead><tr className="text-xs text-muted">
                <th className="px-4 py-2 text-left font-semibold"><span className="sr-only">Party</span></th>
                <th className="px-4 py-2 text-right font-semibold">Share</th>
                <th className="px-4 py-2 text-right font-semibold">Settled</th>
                <th className="px-4 py-2 text-right font-semibold">Not settled</th>
              </tr></thead>
              <tbody>
                {splitRows.map(r => (
                  <tr key={r.k} className="border-t border-line2">
                    <td className={`px-4 py-2.5 font-semibold ${r.tone}`}>{r.k}</td>
                    <td className="px-4 py-2.5 text-right text-note">{r.p} %</td>
                    <td className={`px-4 py-2.5 text-right font-semibold ${r.tone}`}>{money(r.v[0])}<U c={cur} /></td>
                    <td className="px-4 py-2.5 text-right text-note">{money(r.v[1])}<U c={cur} /></td>
                  </tr>
                ))}
                <tr className="border-t-2 border-line font-bold bg-nfi/10">
                  <td className="px-4 py-3">Total saving</td>
                  <td className="px-4 py-3 text-right text-note font-normal">100 %</td>
                  <td className="px-4 py-3 text-right">{money(savingOf(true))}<U c={cur} /></td>
                  <td className="px-4 py-3 text-right text-note font-normal">{money(savingOf(false))}<U c={cur} /></td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      ) : (
      <div className="bg-card border border-line rounded-xl px-4 py-2.5 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 text-[13px]">
        <span><span className="text-earn font-semibold">Commission to you</span>{terms && <span className="text-note"> · {terms}</span>}{project.account && <span className="text-note"> · invoices issued − supplier invoices − bank fees, by invoice year</span>}</span>
        <span className="tnum"><b className="text-earn-strong">{money(s.mine)} {cur}</b> booked{s.open > 0 && <> · {money(s.open)} open</>} · <a href="#income" onClick={() => window.scrollTo(0, 0)} className="text-note underline underline-offset-2">Income</a></span>
      </div>
      )}
    </div>
  );
}

function DealTable({ deals, onOpen, total }: { deals: Deal[]; onOpen: (d: Deal) => void; /** ends in a line with the sum of the commissions */ total?: boolean }) {
  const { data } = useStore();
  const cur = settleCur(data);
  const ds = [...deals].sort((a, b) => (a.date < b.date ? 1 : -1));
  const all = ds.reduce((v, d) => v + convert(commission(d), d.currency, cur, data.settings.rates), 0);
  // What the total was converted from: the sum per foreign currency and the rate used.
  const foreign = [...new Set(ds.map(d => d.currency))].filter(c => c !== cur).map(c => `${money(ds.filter(d => d.currency === c).reduce((v, d) => v + commission(d), 0))} ${c} at 1 ${c} = ${convert(1, c, cur, data.settings.rates).toFixed(4)} ${cur}`);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse text-[13px] tnum">
        <thead><tr className="text-left text-xs text-muted">
          <th className="px-4 py-2 font-semibold">Date</th><th className="px-4 py-2 font-semibold">Deal</th><th className="px-4 py-2 font-semibold">Calculation</th>
          <th className="px-4 py-2 font-semibold text-right">Commission</th><th className="px-4 py-2 font-semibold">Status</th>
        </tr></thead>
        <tbody>
          {ds.map(d => (
            <tr key={d.id} className="border-t border-line2 cursor-pointer hover:bg-sel/40" onClick={() => onOpen(d)}>
              <td className="px-4 py-2.5 text-note whitespace-nowrap">{longDate(d.date)}</td>
              <td className="px-4 py-2.5"><div className="font-semibold">{d.title}</div>{(d.invoices || d.note) && <div className="text-xs text-note">{[d.invoices, d.note].filter(Boolean).join(' · ')}</div>}</td>
              <td className="px-4 py-2.5 text-soft">{calcText(d)}</td>
              <td className={`px-4 py-2.5 text-right font-bold whitespace-nowrap ${d.status === 'booked' ? 'text-earn-strong' : 'text-earn/70'}`}>{money(commission(d))} {d.currency}</td>
              <td className="px-4 py-2.5"><span className={`text-xs font-semibold px-2 py-1 rounded-md ${d.status === 'booked' ? 'bg-earn/15 text-earn-strong' : 'border border-dashed border-earn/50 text-earn'}`}>{d.status === 'booked' ? 'Booked' : 'Open'}</span></td>
            </tr>
          ))}
          {total && (
            <tr className="border-t-2 border-line font-bold bg-nfi/10">
              <td className="px-4 py-3" colSpan={3}>Total amount<span className="ml-2 font-normal text-note">{ds.length} deal{ds.length === 1 ? '' : 's'}{foreign.length > 0 && ` · ${foreign.join(' · ')}`}</span></td>
              <td className="px-4 py-3 text-right text-earn-strong whitespace-nowrap">{money(all)} {cur}</td><td />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function calcText(d: Deal) {
  const f = (n?: number) => money(n || 0);
  const adj = d.adjust ? ` ${d.adjust < 0 ? '−' : '+'} ${money(Math.abs(d.adjust))}` : '';
  if (d.method === 'margin') return `(${f(d.a)} − ${f(d.b)}) × ${d.share ?? 100} %${adj}`;
  if (d.method === 'savings') return `(${f(d.a)} − ${f(d.b)}) × ${d.share ?? 100} % savings${adj}`;
  if (d.method === 'percent') return `${f(d.a)} × ${d.share ?? 100} %${adj}`;
  return `fixed${adj}`;
}

function ProjectEditor({ project, onClose }: { project?: Project; onClose: () => void }) {
  const { saveItem, deleteProject, data } = useStore();
  const [p, setP] = useState<Project>(project || { id: uid('prj'), name: '' });
  const count = (data.deals || []).filter(d => d.projectId === p.id).length;
  return (
    <Modal title={project ? 'Edit project' : 'New project'} onClose={onClose}>
      <form className="flex flex-col gap-3" onSubmit={e => { e.preventDefault(); if (p.name.trim()) { const sections = (p.sections || []).map(s => ({ ...s, name: s.name.trim() })).filter(s => s.name); saveItem('projects', { ...p, name: p.name.trim(), sections: sections.length ? sections : undefined }); onClose(); } }}>
        <label className="label">Name<input className="input" value={p.name} onChange={e => setP({ ...p, name: e.target.value })} placeholder="Customer or product line" required autoFocus /></label>
        <label className="label">Note<input className="input" value={p.note || ''} onChange={e => setP({ ...p, note: e.target.value || undefined })} placeholder="e.g. 33 % of savings" /></label>
        <label className="label">Layout
          <select className="input" value={p.account ? 'account' : p.layout || ''} onChange={e => setP({ ...p, account: e.target.value === 'account' ? p.account || project?.account || emptyAccount() : undefined, layout: e.target.value === 'orders' ? 'orders' : undefined })}>
            <option value="">Single deals</option><option value="orders">Orders: invoices to the customer against supplier invoices</option><option value="account">Customer account: deposits, invoices issued, supplier invoices</option>
          </select>
        </label>
        <div className="flex flex-col gap-2">
          <span className="text-sm font-semibold">Subpages</span>
          <span className="text-xs text-note">Optional, e.g. Shipments, Spare Parts, Other trades, Machinery. Each gets its own page in the menu.</span>
          {(p.sections || []).map((s, i) => {
            const n = (data.deals || []).filter(d => d.projectId === p.id && d.sectionId === s.id).length;
            const move = (dir: -1 | 1) => { const l = [...(p.sections || [])]; const j = i + dir; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; setP({ ...p, sections: l }); };
            return (
              <div key={s.id} className="flex items-center gap-2">
                <input className="input flex-1" value={s.name} aria-label={`Subpage ${i + 1}`} onChange={e => setP({ ...p, sections: (p.sections || []).map(x => (x.id === s.id ? { ...x, name: e.target.value } : x)) })} />
                <select className="input !w-auto" value={s.kind || ''} aria-label={`Layout of subpage ${i + 1}`} title="Shipments: products, logistics costs and supplier payments per deal. Orders: invoices to the customer against supplier invoices." onChange={e => setP({ ...p, sections: (p.sections || []).map(x => (x.id === s.id ? { ...x, kind: (e.target.value || undefined) as 'shipments' | 'orders' | undefined } : x)) })}>
                  <option value="">Simple deals</option><option value="shipments">Shipments</option><option value="orders">Orders</option>
                </select>
                <button type="button" className="btn btn-ghost btn-sm" aria-label="Move up" disabled={i === 0} onClick={() => move(-1)}>↑</button>
                <button type="button" className="btn btn-ghost btn-sm" aria-label="Move down" disabled={i === (p.sections || []).length - 1} onClick={() => move(1)}>↓</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={async () => { if (!n || await ask(`Remove ${s.name}? Its ${n} deal${n === 1 ? '' : 's'} stay in the project, without a subpage.`)) setP({ ...p, sections: (p.sections || []).filter(x => x.id !== s.id) }); }}>Remove</button>
              </div>
            );
          })}
          <button type="button" className="btn btn-ghost btn-sm self-start" onClick={() => setP({ ...p, sections: [...(p.sections || []), { id: uid('sec'), name: '' }] })}>{Icon.plus}Add subpage</button>
        </div>
        <div className="flex justify-between gap-2 pt-2">
          {project ? <button type="button" className="btn btn-ghost !text-danger" onClick={async () => { if (await ask(`Delete ${project.name}${count ? ` and its ${count} deals` : ''}?`)) { deleteProject(project.id); onClose(); } }}>Delete</button> : <span />}
          <div className="flex gap-2"><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button type="submit" className="btn btn-primary">Save</button></div>
        </div>
      </form>
    </Modal>
  );
}

const num = (s: string) => { const v = parseAmount(s); return v == null ? undefined : v; };
const str = (n?: number) => (n == null ? '' : String(n));

function DealEditor({ deal, projectId, sectionId, onClose }: { deal?: Deal; projectId: string; sectionId?: string; onClose: () => void }) {
  const { saveItem, deleteItems, data } = useStore();
  const sections = (data.projects || []).find(p => p.id === projectId)?.sections || [];
  const [d, setD] = useState<Deal>(deal || { id: uid('deal'), projectId, sectionId, title: '', date: today(), currency: settleCur(data), method: 'margin', share: 100, status: 'open' });
  const [t, setT] = useState({ a: str(deal?.a), b: str(deal?.b), share: str(deal?.share ?? 100), fixed: str(deal?.fixed), adjust: str(deal?.adjust), total: str(deal?.total) });
  const live: Deal = { ...d, a: num(t.a), b: num(t.b), share: num(t.share), fixed: num(t.fixed), adjust: num(t.adjust), total: num(t.total) };
  const L = FIELD_LABELS[d.method];
  const up = (p: Partial<Deal>) => setD(x => ({ ...x, ...p }));
  return (
    <Modal title={deal ? 'Edit deal' : 'Add deal'} onClose={onClose}>
      <form className="grid grid-cols-2 gap-3" onSubmit={e => { e.preventDefault(); if (d.title.trim()) { saveItem('deals', { ...live, title: d.title.trim() }); onClose(); } }}>
        <label className="label col-span-2">Deal<input className="input" value={d.title} onChange={e => up({ title: e.target.value })} placeholder="e.g. Shipment #2 – Nov/Dec 2026" required /></label>
        {sections.length > 0 && (
          <label className="label col-span-2">Subpage
            <select className="input" value={d.sectionId || ''} onChange={e => up({ sectionId: e.target.value || undefined })}>
              <option value="">— none —</option>
              {sections.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        )}
        <label className="label">Date<input className="input" type="date" value={d.date} onChange={e => up({ date: e.target.value })} required /></label>
        <label className="label">Currency<select className="input" value={d.currency} onChange={e => up({ currency: e.target.value as Currency })}>{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></label>
        <label className="label col-span-2">Calculation
          <select className="input" value={d.method} onChange={e => up({ method: e.target.value as Deal['method'] })}>
            {(Object.keys(METHOD_LABEL) as Deal['method'][]).map(m => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}
          </select>
        </label>
        {L.a && <label className="label">{L.a}<input className="input tnum" inputMode="decimal" value={t.a} onChange={e => setT({ ...t, a: e.target.value })} /></label>}
        {L.b && <label className="label">{L.b}<input className="input tnum" inputMode="decimal" value={t.b} onChange={e => setT({ ...t, b: e.target.value })} /></label>}
        {L.share && <label className="label">Your share %<input className="input tnum" inputMode="decimal" value={t.share} onChange={e => setT({ ...t, share: e.target.value })} /></label>}
        {d.method === 'fixed' && <label className="label">Commission<input className="input tnum" inputMode="decimal" value={t.fixed} onChange={e => setT({ ...t, fixed: e.target.value })} /></label>}
        <label className="label">Correction (+/−)<input className="input tnum" inputMode="decimal" value={t.adjust} onChange={e => setT({ ...t, adjust: e.target.value })} placeholder="e.g. -939.13 damage" /></label>
        <label className="label">Invoice / PI #<input className="input" value={d.invoices || ''} onChange={e => up({ invoices: e.target.value || undefined })} /></label>
        <label className="label">Note<input className="input" value={d.note || ''} onChange={e => up({ note: e.target.value || undefined })} /></label>
        <label className="label col-span-2">Nexium earnings on this deal (total, before your share)
          <input className="input tnum" inputMode="decimal" value={t.total} onChange={e => setT({ ...t, total: e.target.value })} placeholder={`empty = ${money(nexiumEarning({ ...live, total: undefined }))}`} />
        </label>
        <div className="col-span-2 bg-inset rounded-xl p-3 flex flex-wrap justify-between items-center gap-3">
          <span className="text-[13px] text-note">Nexium {money(nexiumEarning(live))} {d.currency} · your commission</span>
          <span className="text-xl font-bold tnum">{money(commission(live))} {d.currency}</span>
        </div>
        <div className="col-span-2 flex items-center justify-between gap-3">
          <span className="text-sm font-semibold">Status</span>
          <Segmented<Deal['status']> label="Status" value={d.status} onChange={status => up({ status })} options={[{ v: 'open', label: 'Open (expected)' }, { v: 'booked', label: 'Booked (in settlement)' }]} />
        </div>
        <div className="col-span-2 flex justify-between gap-2 pt-1">
          {deal ? <button type="button" className="btn btn-ghost !text-danger" onClick={async () => { if (await ask('Delete this deal?')) { deleteItems('deals', [deal.id]); onClose(); } }}>Delete</button> : <span />}
          <div className="flex gap-2"><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button type="submit" className="btn btn-primary">Save</button></div>
        </div>
      </form>
    </Modal>
  );
}

/* ---------------- Fixed monthly income (panel on the Earnings page) ---------------- */

/** Fees and salary per month, the totals, and below a line the months: received or not, with what was
 *  transferred in AED per month and the exchange rates behind it. */
function FixedPanel({ monthly }: { monthly: IncomeSource[] }) {
  const { data, toggleReceived, saveSettings } = useStore();
  const rates = data.settings.rates;
  const sources = data.incomeSources || [];
  const actual = data.settings.transferred || {};
  const [amounts, setAmounts] = useState<Record<string, string> | null>(null);
  const thisMonth = today().slice(0, 7);
  const years = useMemo(() => {
    const ys = new Set<string>([thisMonth.slice(0, 4)]);
    sources.forEach(s => dueMonths(s, thisMonth).forEach(m => ys.add(m.slice(0, 4))));
    return [...ys].sort().reverse();
  }, [sources, thisMonth]);
  const [year, setYear] = useState(years[0]);
  const [edit, setEdit] = useState<IncomeSource | null | undefined>(undefined);
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
  const isDue = (s: IncomeSource, m: string) => m >= s.start && (!s.end || m <= s.end);
  const inYear = sources.filter(s => s.start.slice(0, 4) <= year && (!s.end || s.end.slice(0, 4) >= year));
  // Where an agreement fixes what is kept of the monthly transfer, that amount is what arrived, whatever the rates say.
  const fixed = (data.agreements || []).filter(a => a.kind === 'split' && a.keep != null);
  const agreedOf = (m: string) => fixed.filter(a => m >= a.start && (!a.end || m <= a.end)).reduce((sum, a) => sum + convert(a.keep!, a.currency, 'AED', rates), 0);
  const isAgreed = (m: string) => agreedOf(m) > 0 && sources.some(s => isDue(s, m)) && sources.every(s => !isDue(s, m) || s.received[m]);
  const aedOf = (m: string) => (actual[m] != null ? actual[m] : isAgreed(m) ? agreedOf(m) : sources.reduce((sum, s) => sum + (s.received[m] ? convert(s.amount, s.currency, 'AED', rates) : 0), 0));
  const yearAed = months.reduce((sum, m) => sum + aedOf(m), 0);
  // Open = a month that is over and has a payment not marked received. Counted in months, with the number of payments.
  const open = sources.flatMap(s => dueMonths(s, thisMonth).filter(m => m < thisMonth && m.startsWith(year) && !s.received[m]));
  const openMonths = new Set(open).size;
  const whole = (v: number) => Math.round(v).toLocaleString('en-US');

  return (
    <section className={`border rounded-xl overflow-hidden ${EARN_BOX}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-earn/30">
        <div>
          <h2 className="m-0 text-base font-bold text-earn">Fixed Income / month</h2>
          <div className="text-xs text-note">Fees and salary, paid to your private account · not part of the settlement with Nexium</div>
        </div>
        <button type="button" className="btn btn-ghost btn-sm in-panel in-earn" onClick={() => setEdit(null)}>{Icon.plus}Add</button>
      </div>
      {monthly.length === 0 ? <div className="px-4 py-4 text-[13px] text-soft">No fixed income in this period.</div> : (
        <table className="w-full border-collapse text-[13px] tnum">
          <tbody>
            {monthly.map(s => (
              <tr key={s.id} className="border-t border-line2 first:border-t-0 cursor-pointer hover:bg-earn/10" onClick={() => setEdit(s)} title="Edit">
                <td className="px-4 py-2.5"><div>{s.name}</div>{s.payer && <div className="text-xs text-note">{s.payer}</div>}</td>
                <td className="px-4 py-2.5 text-right whitespace-nowrap">{money(s.amount)} <span className="text-xs text-note">{s.currency}</span></td>
              </tr>
            ))}
            {(['USD', 'EUR'] as Currency[]).map((c, i) => (
              <tr key={c} className={i === 0 ? 'border-t-2 border-earn/30' : ''}>
                <td className={`px-4 ${i === 0 ? 'pt-3 pb-1' : 'pt-1 pb-3'}`}>Total {c}
                  <span className="ml-2 text-xs font-normal text-note">rate 1 {c === 'USD' ? 'EUR' : 'USD'} = {convert(1, c === 'USD' ? 'EUR' : 'USD', c, rates).toFixed(4)} {c}</span>
                </td>
                <td className={`px-4 text-right whitespace-nowrap ${i === 0 ? 'pt-3 pb-1' : 'pt-1 pb-3'}`}>≈ {money(monthly.reduce((sum, s) => sum + convert(s.amount, s.currency, c, rates), 0))} <span className="text-xs text-note">{c}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {sources.length > 0 && (
        <div className="mt-5 border-t-2 border-earn/30 pt-3 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-2">
            <div>
              <h3 className="m-0 text-sm font-semibold text-earn">Received per month</h3>
              <div className="text-xs text-note">Tap a month to mark it received{openMonths ? <> · <span className="text-danger">{openMonths} month{openMonths === 1 ? '' : 's'} not fully received ({open.length} payment{open.length === 1 ? '' : 's'} open)</span></> : ''}</div>
            </div>
            <select className="input in-panel in-earn !h-8 !w-auto !text-xs" value={year} onChange={e => setYear(e.target.value)} aria-label="Received per month: year">{years.map(y => <option key={y}>{y}</option>)}</select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-[13px] tnum">
              <thead><tr className="text-xs text-note">
                <th className="px-4 py-2 text-left font-medium">Income</th>
                {months.map(m => <th key={m} className="px-1 py-2 font-medium text-center">{monthLabel(m, false)}</th>)}
              </tr></thead>
              <tbody>
                {inYear.map(s => (
                  <tr key={s.id} className="border-t border-line2">
                    <td className="px-4 py-2 whitespace-nowrap">{s.name}</td>
                    {months.map(m => {
                      if (!isDue(s, m)) return <td key={m} className="px-1 py-2 text-center text-note">·</td>;
                      const got = s.received[m];
                      const late = !got && m < thisMonth;
                      return (
                        <td key={m} className="px-1 py-1.5 text-center">
                          <button type="button" onClick={() => toggleReceived(s.id, m)} title={got ? `Received ${longDate(got)}` : 'Mark as received'}
                            aria-label={`${s.name} ${monthLabel(m)}: ${got ? 'received' : 'not received'}`}
                            className={`w-9 h-8 rounded-md text-xs font-bold ${got ? 'bg-pos/20 text-pos border border-pos/40' : late ? 'border border-dashed border-danger text-danger' : 'border border-line text-muted'}`}>
                            {got ? '✓' : late ? '!' : ''}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
                <tr className="border-t-2 border-earn/30">
                  <th scope="row" className="px-4 pt-3 pb-1 text-left font-normal whitespace-nowrap">Transferred <span className="text-xs text-note">AED</span>
                    <button type="button" className="ml-2 text-xs text-earn underline underline-offset-2" onClick={() => setAmounts(Object.fromEntries(months.map(m => [m, actual[m] != null ? String(actual[m]) : ''])))}>Edit</button></th>
                  {months.map(m => { const v = aedOf(m); return <td key={m} className="px-1 pt-3 pb-1 text-center text-xs text-earn-strong whitespace-nowrap" title={v ? `${monthLabel(m)}: ${money(v)} AED${actual[m] != null ? ' · as entered' : isAgreed(m) ? ' · as agreed' : ' · converted at the rates in Settings'}` : undefined}>{v ? whole(v) : <span className="text-note">—</span>}</td>; })}
                </tr>
              </tbody>
            </table>
          </div>
          <div className="px-4 pt-3 flex flex-wrap items-baseline justify-end gap-x-4 gap-y-1 text-[13px]">
            <span className="whitespace-nowrap">Transferred {year}: <span className="tnum">≈ {money(yearAed)}</span> <span className="text-xs text-note">AED</span></span>
          </div>
        </div>
      )}
      {amounts && (
        <Modal title={`Transferred per month · ${year}`} onClose={() => setAmounts(null)}>
          <form className="grid grid-cols-2 gap-3" onSubmit={e => {
            e.preventDefault();
            const next = { ...actual };
            for (const m of months) { const v = parseAmount(amounts[m] || ''); if (v != null && amounts[m].trim()) next[m] = Math.abs(v); else delete next[m]; }
            saveSettings({ ...data.settings, transferred: next });
            setAmounts(null);
          }}>
            <div className="col-span-2 text-xs text-note">What actually arrived in AED. Leave a month empty and the app works it out: the amount agreed where an agreement runs, otherwise a conversion.</div>
            {months.map(m => <label key={m} className="label">{monthLabel(m)}<input className="input tnum" inputMode="decimal" value={amounts[m] || ''} onChange={ev => setAmounts({ ...amounts, [m]: ev.target.value })} /></label>)}
            <div className="col-span-2 flex justify-end gap-2"><button type="button" className="btn btn-ghost" onClick={() => setAmounts(null)}>Cancel</button><button className="btn btn-primary">Save</button></div>
          </form>
        </Modal>
      )}
      {edit !== undefined && <IncomeEditor source={edit || undefined} onClose={() => setEdit(undefined)} />}
    </section>
  );
}

function IncomeEditor({ source, onClose }: { source?: IncomeSource; onClose: () => void }) {
  const { saveItem, deleteItems } = useStore();
  const [s, setS] = useState<IncomeSource>(source || { id: uid('inc'), name: '', amount: 0, currency: 'EUR', start: today().slice(0, 7), received: {} });
  const [amount, setAmount] = useState(source ? String(source.amount) : '');
  return (
    <Modal title={source ? 'Edit fixed income' : 'New fixed income'} onClose={onClose}>
      <form className="grid grid-cols-2 gap-3" onSubmit={e => { e.preventDefault(); const a = parseAmount(amount); if (s.name.trim() && a) { saveItem('incomeSources', { ...s, name: s.name.trim(), amount: Math.abs(a) }); onClose(); } }}>
        <label className="label col-span-2">Name<input className="input" value={s.name} onChange={e => setS({ ...s, name: e.target.value })} placeholder="Trustee fee" required /></label>
        <label className="label">Amount per month<input className="input tnum" inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} required /></label>
        <label className="label">Currency<select className="input" value={s.currency} onChange={e => setS({ ...s, currency: e.target.value as Currency })}>{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></label>
        <label className="label">From month<input className="input" type="month" value={s.start} onChange={e => setS({ ...s, start: e.target.value })} required /></label>
        <label className="label">Until month (optional)<input className="input" type="month" value={s.end || ''} onChange={e => setS({ ...s, end: e.target.value || undefined })} /></label>
        <label className="label col-span-2">Paid by<input className="input" value={s.payer || ''} onChange={e => setS({ ...s, payer: e.target.value || undefined })} placeholder="Company that pays it" /></label>
        <div className="col-span-2 flex justify-between gap-2 pt-2">
          {source ? <button type="button" className="btn btn-ghost !text-danger" onClick={async () => { if (await ask(`Delete ${source.name}?`)) { deleteItems('incomeSources', [source.id]); onClose(); } }}>Delete</button> : <span />}
          <div className="flex gap-2"><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button type="submit" className="btn btn-primary">Save</button></div>
        </div>
      </form>
    </Modal>
  );
}
