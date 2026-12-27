import { NfiLogo } from './NfiLogo';
import { Component, Fragment, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useStore } from './store';
import { useUpdateCheck } from './updates';
import { Icon, Modal, QuestionHost } from './ui';
import { money, shortDate, toAed, today, uid } from './util';
import { Transactions } from './pages/Transactions';
import { Review } from './pages/Review';
import { invoiceIssues } from './invoiceChecks';
import { Import } from './pages/Import';
import { Accounts } from './pages/Accounts';
import { Reports } from './pages/Reports';
import { Budgets } from './pages/Budgets';
import { Margin } from './pages/Margin';
import { Ask } from './pages/Ask';
import { News } from './pages/News';
import { ThirdParties } from './pages/ThirdParties';
import { Invoices } from './pages/Invoices';
import { Agreements } from './pages/Agreements';
import { Documents } from './pages/Documents';
import { Settings } from './pages/Settings';
import { Overview } from './pages/Overview';
import { Earnings, Income } from './pages/Earnings';
import { PrivateSpending } from './pages/PrivateSpending';
import { Settlement } from './pages/Settlement';
import { orderedProjects } from './finance';
import { NexusPanel } from './Nexus';
import { bookText } from './nexusBook';
import { carryOut, readPlan } from './nexusActions';
import { FetchData } from './pages/FetchData';
import { hasReadToken, signInRead } from './drive';

/** Keeps the menu and the other pages usable when one page cannot be drawn, instead of an empty screen. */
class PageGuard extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: unknown) { return { error: e instanceof Error ? e.message : String(e) }; }
  render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div role="alert" className="max-w-xl rounded-xl border border-danger/50 bg-danger/10 p-5 flex flex-col gap-2">
        <h1 className="m-0 text-lg font-bold">This page could not be shown</h1>
        <p className="m-0 text-sm text-soft">Your data is safe. The other pages still work; use the menu to open one.</p>
        <p className="m-0 text-xs text-note break-words">Details: {this.state.error}</p>
        <div><button type="button" className="btn btn-ghost" onClick={() => this.setState({ error: null })}>Try again</button></div>
      </div>
    );
  }
}

/** How a bank is written out in the menu; any other bank keeps the name it has in the data. */
const BANK_NAMES: Record<string, string> = { nbd: 'Emirates NBD', ubl: 'UBL · United Bank Limited', wio: 'Wio' };

export type Page = 'overview' | 'transactions' | 'invoices' | 'agreements' | 'review' | 'earnings' | 'income' | 'spending' | 'settlement' | 'import' | 'accounts' | 'cashflow' | 'budgets' | 'margin' | 'ask' | 'news' | 'documents' | 'thirdparties' | 'settings' | 'more';
const PAGES: Page[] = ['overview', 'transactions', 'invoices', 'agreements', 'review', 'earnings', 'income', 'spending', 'settlement', 'import', 'accounts', 'cashflow', 'budgets', 'margin', 'ask', 'news', 'documents', 'thirdparties', 'settings', 'more'];
// Pages that moved: old links keep working.
const MOVED: Record<string, Page> = { reports: 'cashflow' };
// The hash is the page, optionally followed by a subpage path: #earnings/<project>/<section>.
const fromHash = (): Page => { const raw = location.hash.slice(1).split('/')[0]; const h = (MOVED[raw] || raw) as Page; return PAGES.includes(h) ? h : 'overview'; };
const subFromHash = () => location.hash.slice(1).split('/').slice(1).filter(Boolean).map(decodeURIComponent);

// A number kept in this browser, for the widths the owner drags the side panels to.
function useStoredNumber(key: string, initial: () => number): [number, (v: number) => void] {
  const [v, setV] = useState(() => { try { const n = Number(localStorage.getItem(key)); return n > 0 ? n : initial(); } catch { return initial(); } });
  const set = (n: number) => { setV(n); try { localStorage.setItem(key, String(Math.round(n))); } catch { /* kept for this visit */ } };
  return [v, set];
}

/** The line between a side panel and the page: drag it, or use the arrow keys, to change the panel's width. A double click restores the default. */
function Resizer({ label, value, min, max, side, onChange, onReset }: { label: string; value: number; min: number; max: number; side: 'left' | 'right'; onChange: (v: number) => void; onReset: () => void }) {
  const drag = useRef<{ x: number; w: number } | null>(null);
  const clamp = (n: number) => Math.max(min, Math.min(max, n));
  // 'left' is a panel on the left of the handle: it grows when the handle moves right.
  const dir = side === 'left' ? 1 : -1;
  return (
    <div role="separator" aria-orientation="vertical" aria-label={label} aria-valuenow={Math.round(value)} aria-valuemin={min} aria-valuemax={max} tabIndex={0}
      title="Drag to resize · double click to reset"
      className="resizer hidden md:block"
      onPointerDown={e => { drag.current = { x: e.clientX, w: value }; e.currentTarget.setPointerCapture(e.pointerId); document.body.classList.add('resizing'); }}
      onPointerMove={e => { if (drag.current) onChange(clamp(drag.current.w + dir * (e.clientX - drag.current.x))); }}
      onPointerUp={() => { drag.current = null; document.body.classList.remove('resizing'); }}
      onPointerCancel={() => { drag.current = null; document.body.classList.remove('resizing'); }}
      onDoubleClick={onReset}
      onKeyDown={e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); onChange(clamp(value + dir * (e.key === 'ArrowRight' ? 16 : -16))); } }} />
  );
}

const NAV_DEFAULT = 240;
const nexusDefault = () => Math.max(300, Math.min(400, Math.round(window.innerWidth * 0.24)));

type NavItem = { p: Page; label: string; icon: JSX.Element; hint?: string };
/** The app's structure: the overview, then the company, then the books (the company's or shared), then what is yours, then setting up. */
const NAV_GROUPS: { title?: string; tone?: string; items: NavItem[] }[] = [
  { items: [{ p: 'overview', label: 'Overview', icon: Icon.home }] },
  { title: 'COMPANY · NEXIUM', tone: 'text-biz-text', items: [
    { p: 'earnings', label: 'Projects', icon: Icon.folder, hint: 'What Nexium earned per project, and your share' },
    { p: 'news', label: 'News room', icon: Icon.news, hint: 'What is new at Nexium' },
    { p: 'invoices', label: 'Invoices', icon: Icon.invoice, hint: 'Incoming and outgoing invoices, payments and fees' },
    { p: 'margin', label: 'Margin', icon: Icon.scale, hint: 'Gross profit per project against plan' },
    { p: 'budgets', label: 'Budgets', icon: Icon.target, hint: 'Yearly budgets against what happened' },
    { p: 'cashflow', label: 'Cash flow', icon: Icon.chart, hint: 'Money in and out per month, CSV export' },
    { p: 'accounts', label: 'Accounts', icon: Icon.bank, hint: 'Bank balances' },
    { p: 'ask', label: 'Ask NEXUS-01', icon: Icon.chat, hint: 'Questions answered for the meeting' },
  ] },
  { title: 'BOOKS', items: [
    { p: 'transactions', label: 'Transactions', icon: Icon.list, hint: 'Everything from the bank statements' },
    { p: 'review', label: 'Review', icon: Icon.review, hint: 'Sort into business / private' },
    { p: 'agreements', label: 'Agreements', icon: Icon.contract, hint: 'Recurring arrangements without invoices' },
    { p: 'documents', label: 'Documents', icon: Icon.contract, hint: 'Important papers and their expiry dates' },
    { p: 'thirdparties', label: 'Third parties', icon: Icon.handoff, hint: '3rd party payments: what you paid for others and what came back' },
  ] },
  { title: 'YOU', tone: 'text-earn', items: [
    { p: 'income', label: 'Income', icon: Icon.coins, hint: 'Commissions and fixed monthly income' },
    { p: 'settlement', label: 'Settlement', icon: Icon.scale, hint: 'Your account with Nexium' },
    { p: 'spending', label: 'Private spending', icon: Icon.list, hint: 'What you spent privately, per month and payee' },
  ] },
  // Setting up, last and without a heading: a line separates it from the sections above.
  { items: [
    { p: 'import', label: 'Import', icon: Icon.upload, hint: 'Statements and the Excel list' },
    { p: 'settings', label: 'Settings', icon: Icon.gear, hint: 'Google Drive, exchange rates, backup' },
  ] },
];
const MOBILE_TABS: NavItem[] = [
  { p: 'overview', label: 'Overview', icon: Icon.home },
  { p: 'earnings', label: 'Company', icon: Icon.folder },
  { p: 'transactions', label: 'Books', icon: Icon.list },
  { p: 'income', label: 'You', icon: Icon.coins },
  { p: 'more', label: 'More', icon: Icon.menu },
];
const MORE_PAGES: Page[] = ['news', 'ask', 'invoices', 'margin', 'budgets', 'cashflow', 'accounts', 'settlement', 'spending', 'review', 'agreements', 'documents', 'thirdparties', 'import', 'settings'];

export function App() {
  const { data, sync, saveItem, setType, deleteItems } = useStore();
  const [page, setPage] = useState<Page>(fromHash);
  const [sub, setSub] = useState<string[]>(subFromHash);
  const upd = useUpdateCheck();
  const [nexusOpen, setNexusOpen] = useState(() => { try { return localStorage.getItem('nl:nexus-open') === '1'; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem('nl:nexus-open', nexusOpen ? '1' : '0'); } catch { /* storage unavailable */ } }, [nexusOpen]);
  useEffect(() => { const f = () => { setPage(fromHash()); setSub(subFromHash()); }; window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  const go = (p: Page) => { if (p !== page || sub.length) location.hash = p; window.scrollTo(0, 0); };
  // Side panels: the menu can shrink to icons, and both panels keep the width they were dragged to.
  const [compact, setCompact] = useState(() => { try { return localStorage.getItem('nl:nav-compact') === '1'; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem('nl:nav-compact', compact ? '1' : '0'); } catch { /* storage unavailable */ } }, [compact]);
  // Menu groups the owner folded away, by title. The page that is open stays visible even in a folded group.
  const [folded, setFolded] = useState<string[]>(() => { try { const v = JSON.parse(localStorage.getItem('nl:nav-folded') || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } });
  useEffect(() => { try { localStorage.setItem('nl:nav-folded', JSON.stringify(folded)); } catch { /* storage unavailable */ } }, [folded]);
  const toggleGroup = (t: string) => setFolded(f => (f.includes(t) ? f.filter(x => x !== t) : [...f, t]));
  const [navW, setNavW] = useStoredNumber('nl:nav-w', () => NAV_DEFAULT);
  const [nexusW, setNexusW] = useStoredNumber('nl:nexus-w', nexusDefault);
  const projects = orderedProjects(data);
  // The open project's subprojects in the menu; a second click on the project folds them away.
  const [foldedPr, setFoldedPr] = useState<string | null>(null);
  const open = data.transactions.filter(t => t.type === 'U' && !t.internal).length + (data.settings.invoiceInbox || []).length + invoiceIssues(data).length;
  const balances = data.accounts.filter(a => a.balance != null && !a.closed);
  // The open accounts per bank, in the order the banks first appear, for the balances in the menu.
  const bankGroups = data.accounts.filter(a => !a.closed).reduce<{ key: string; label: string; date?: string; accounts: typeof data.accounts }[]>((gs, a) => {
    const key = (a.bank || (a.name.endsWith(a.currency) ? a.name.slice(0, -a.currency.length) : a.name)).trim();
    let g = gs.find(x => x.key.toLowerCase() === key.toLowerCase());
    if (!g) gs.push(g = { key, label: BANK_NAMES[key.toLowerCase()] || key, accounts: [] });
    g.accounts.push(a);
    if (a.balance != null && a.balanceDate && (!g.date || a.balanceDate > g.date)) g.date = a.balanceDate;
    return gs;
  }, []);
  const fullDate = (iso: string) => `${shortDate(iso)} ${iso.slice(0, 4)}`;
  const total = balances.reduce((s, a) => s + toAed(a.balance!, a.currency, data.settings.rates), 0);
  const syncDot = sync.status === 'idle' ? 'bg-pos' : sync.status === 'error' || sync.status === 'needs-auth' ? 'bg-danger' : sync.status === 'off' ? 'bg-dash' : 'bg-priv-text';
  const syncText = sync.status === 'off' ? 'Not synced' : sync.status === 'idle' ? (sync.pending ? 'Saving…' : 'Synced') : sync.status === 'syncing' ? 'Syncing…' : sync.status === 'needs-auth' ? (sync.mode === 'server' ? 'Token needed' : 'Sign in to sync') : sync.status === 'offline' ? 'Offline' : 'Sync problem';

  // Company view (chosen on the Overview): the private pages leave the menu.
  const readMeeting = () => { try { return localStorage.getItem('nl:ov:view') === 'company'; } catch { return false; } };
  const [meeting, setMeeting] = useState(readMeeting);
  useEffect(() => { const on = () => setMeeting(readMeeting()); window.addEventListener('nl:view', on); return () => window.removeEventListener('nl:view', on); }, []);
  // The page Ask NEXUS-01 has no field of its own: questions are typed in the panel, so it opens with the page.
  useEffect(() => { if (page === 'ask') setNexusOpen(true); }, [page]);
  const groups = NAV_GROUPS.filter(g => !(meeting && g.title === 'YOU'));
  const tabs = MOBILE_TABS.filter(n => !(meeting && n.p === 'income'));

  // One button for everything read from Drive. Google's window has to open from the click itself.
  const [fetching, setFetching] = useState<null | { tick: number; error?: string }>(null);
  const startFetch = async () => {
    setFetching({ tick: 0 });
    const s = data.settings;
    if (!(s.statementFolders || []).length && !(s.invoiceFolders || []).length) return;
    try { if (!hasReadToken()) await signInRead(); setFetching({ tick: Date.now() }); }
    catch (e: any) { setFetching({ tick: 0, error: e?.message || String(e) }); }
  };
  const fetchBtn = meeting ? null : (
    <button type="button" onClick={startFetch} aria-label="Fetch data" title="Look for new statements and invoices in your Google Drive folders" className="flex items-center gap-1.5 h-7 px-3 rounded-full border border-edge text-soft text-xs hover:text-ink hover:bg-white/5">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14" /></svg><span className="hidden sm:inline">Fetch data</span>
    </button>
  );

  const nexus = (
    <span className="relative">
      <button type="button" onClick={() => setNexusOpen(v => !v)} aria-expanded={nexusOpen} className={`tnum flex items-center gap-2 h-7 px-3 rounded-full border border-nx/70 text-nx-text text-xs hover:bg-nx/10 ${nexusOpen ? 'bg-nx/15' : ''}`}>
        <span className="w-2 h-2 rounded-full bg-nx" aria-hidden="true" />NEXUS-01
      </button>
    </span>
  );

  return (
    <div className="min-h-full flex flex-col" style={{ ['--pv' as any]: import.meta.env.DEV ? '30px' : '0px' }}>
      {/* Only in the preview on the developer's computer, never in the published app. */}
      {import.meta.env.DEV && (
        <div role="note" className="sticky top-0 z-[45] flex-none h-[30px] px-4 flex items-center justify-center gap-1 overflow-hidden whitespace-nowrap bg-[#2b2413] border-b border-warn/40 text-warn text-[13px] font-semibold">
          Preview · test copy · not your live data
          <span className="font-normal text-warn/90 truncate">· figures here are old and nothing is saved to Google Drive</span>
        </div>
      )}
      {/* Suite bar: Nexium Intelligence Suite, its apps, and NEXUS-01 */}
      <header className="hidden md:flex sticky top-[var(--pv)] z-40 h-11 flex-none items-center justify-between px-4 bg-bg border-b border-line">
        <div className="flex items-center gap-1.5">
          <span className="w-6 h-6 rounded-md bg-ink text-bg flex items-center justify-center font-bold text-xs">N</span>
          <span className="ml-1.5 mr-3 text-[12px] font-semibold tracking-[.18em] text-muted" title="Nexium Intelligence Suite">NIS</span>
          <span className="h-7 px-3 flex items-center rounded-lg bg-white/10 border border-white/15 text-ink text-xs font-semibold" aria-current="true" title="Nexium Financial Intelligence">NFI</span>
          <span className="h-7 px-3 flex items-center rounded-lg text-xs text-muted/60" title="Nexium Sourcing Intelligence · later">NSI</span>
        </div>
        <div className="flex items-center gap-2">{fetchBtn}{nexus}</div>
      </header>
      <div className="flex-1 flex min-w-0">
      {/* Desktop sidebar */}
      <nav aria-label="Main" style={{ width: compact ? 60 : navW }} className={`hidden md:flex flex-none flex-col gap-1 py-5 bg-bg border-r border-line sticky top-[calc(2.75rem+var(--pv))] h-[calc(100vh-2.75rem-var(--pv))] overflow-y-auto overflow-x-hidden ${compact ? 'px-2 items-stretch' : 'px-4'}`}>
        <div className={`flex gap-2 pb-4 mb-2 border-b border-line ${compact ? 'flex-col items-center' : 'items-start'}`}>
          {compact ? <NfiLogo emblem className="block w-9 h-auto mt-1" /> : <NfiLogo className="block flex-1 min-w-0 h-auto" />}
          <button type="button" onClick={() => setCompact(v => !v)} aria-pressed={compact} aria-label={compact ? 'Show the full menu' : 'Shrink the menu to icons'} title={compact ? 'Show the full menu' : 'Shrink the menu to icons'}
            className="flex-none w-7 h-7 flex items-center justify-center rounded-md text-note hover:text-ink hover:bg-white/[.06]">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={compact ? 'M9 6l6 6-6 6' : 'M15 6l-6 6 6 6'} /></svg>
          </button>
        </div>
        {groups.map((g, gi) => (
          <div key={gi} className="flex flex-col gap-0.5">
            {!g.title && gi > 0 && <div className={compact ? 'my-2 mx-2 border-t border-line' : 'mt-4 mb-2 mx-3 border-t border-line'} aria-hidden="true" />}
            {g.title && (compact ? <div className="my-2 mx-2 border-t border-line" aria-hidden="true" /> : <button type="button" onClick={() => toggleGroup(g.title!)} aria-expanded={!folded.includes(g.title)}
              className={`mt-4 mb-1 px-3 flex items-center justify-between text-[12px] font-semibold ${g.tone || 'text-muted'} tracking-wider hover:text-ink text-left rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-nfi`}>
              {g.title}
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`transition-transform duration-150 ${folded.includes(g.title) ? '-rotate-90' : ''}`}><path d="M6 9l6 6 6-6" /></svg>
            </button>)}
            {g.items.filter(n => compact || !g.title || !folded.includes(g.title) || n.p === page).map(n => (
              <div key={n.p} className="flex flex-col gap-0.5">
                <a href={`#${n.p}`} onClick={() => window.scrollTo(0, 0)} title={compact ? n.label : n.hint} aria-label={compact ? n.label : undefined}
                  className={`relative flex items-center gap-2.5 py-2 rounded-lg ${compact ? 'justify-center px-0' : 'justify-between px-3'} no-underline border-l-2 ${page === n.p && !sub.length ? 'bg-sel text-ink font-semibold border-nfi !rounded-l-none' : page === n.p ? 'text-ink font-semibold border-transparent' : n.p === 'ask' ? 'text-nx-text hover:text-ink border-transparent' : 'text-muted hover:text-ink border-transparent'} ${n.p === 'ask' ? '!text-nx-text' : ''}`}>
                  <span className="flex items-center gap-2.5">{n.icon}{!compact && n.label}</span>
                  {n.p === 'review' && open > 0 && (compact
                    ? <span className="absolute top-1 right-1.5 w-2 h-2 rounded-full bg-ink" aria-label={`${open} to review`} />
                    : <span className="px-2 rounded-full bg-ink text-bg text-xs font-bold tnum">{open}</span>)}
                </a>
                {/* Projects: one subpage per project */}
                {n.p === 'earnings' && !compact && (
                  <div className="ml-[22px] pl-3 border-l border-line flex flex-col gap-0.5">
                    {projects.map(pr => {
                      const on = page === 'earnings' && sub[0] === pr.id;
                      const secs = pr.sections || [];
                      return (
                        <Fragment key={pr.id}>
                          <a href={`#earnings/${pr.id}`} aria-expanded={secs.length ? on && foldedPr !== pr.id : undefined}
                            onClick={e => { if (on && !sub[1] && secs.length) { e.preventDefault(); setFoldedPr(f => (f === pr.id ? null : pr.id)); } else { setFoldedPr(null); window.scrollTo(0, 0); } }}
                            className={`px-2.5 py-1.5 rounded-md text-[13px] no-underline truncate ${on && !sub[1] ? 'bg-sel text-ink font-semibold' : on ? 'text-ink font-semibold' : 'text-muted hover:text-ink'}`}>{pr.name}</a>
                          {/* A project's subprojects show while the project is open */}
                          {on && secs.length > 0 && foldedPr !== pr.id && (
                            <div className="ml-2.5 pl-2.5 border-l border-line flex flex-col gap-0.5">
                              {secs.map(sc => (
                                <a key={sc.id} href={`#earnings/${pr.id}/${sc.id}`} onClick={() => window.scrollTo(0, 0)}
                                  className={`px-2.5 py-1 rounded-md text-[13px] no-underline truncate ${sub[1] === sc.id ? 'bg-sel text-ink font-semibold' : 'text-muted hover:text-ink'}`}>{sc.name}</a>
                              ))}
                            </div>
                          )}
                        </Fragment>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        ))}
        {balances.length > 0 && !compact && (
          <>
            <div className="mt-5 mx-3 border-t border-line" />
            <div className="mt-5 px-3 text-xs font-semibold text-muted tracking-wide">BALANCES</div>
            {bankGroups.map(g => (
              <div key={g.key} className="px-3 pt-3 pb-1 flex flex-col gap-1">
                <div className="flex flex-col">
                  <span className="text-[13px] font-semibold text-ink leading-snug">{g.label}</span>
                  {g.date && <span className="text-xs text-note">as of {fullDate(g.date)}</span>}
                </div>
                {g.accounts.map(a => (
                  <div key={a.id} className="flex items-baseline justify-between gap-2" title={a.name}>
                    <span className="text-xs text-muted">{a.kind === 'card' && a.balance == null ? 'Card' : a.currency}</span>
                    {a.balance != null
                      ? <span className="text-right"><span className="text-sm font-semibold tnum">{money(a.balance)}</span>{a.balanceDate && a.balanceDate !== g.date && <span className="block text-[11px] text-note">as of {fullDate(a.balanceDate)}</span>}</span>
                      : <span className="text-xs text-soft text-right">{a.kind === 'card' ? `Draws from ${data.accounts.find(x => x.id === a.fundingAccountId)?.name || 'bank'}` : '—'}</span>}
                  </div>
                ))}
              </div>
            ))}
            <div className="mx-3 mt-2 pt-3 border-t border-line flex flex-col gap-0.5">
              <span className="text-xs text-muted">Total ≈ in AED</span>
              <span className="text-[17px] font-bold tnum">{money(total)}</span>
            </div>
          </>
        )}
        <button type="button" onClick={() => (sync.connected ? sync.syncNow() : go('settings'))} title={compact ? syncText : undefined} aria-label={compact ? syncText : undefined} className={`mt-auto pt-6 flex items-center gap-2 text-xs text-muted hover:text-ink text-left ${compact ? 'justify-center' : 'px-3'}`}>
          <span className={`w-2 h-2 rounded-full ${syncDot}`} />{!compact && syncText}
        </button>
      </nav>
      {!compact && <Resizer label="Menu width" side="left" value={navW} min={200} max={360} onChange={setNavW} onReset={() => setNavW(NAV_DEFAULT)} />}

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Mobile header */}
        <header className="md:hidden sticky top-[var(--pv)] z-30 bg-bg/95 backdrop-blur safe-top">
          <div className="flex items-center justify-between px-4 h-12">
            <span className="font-bold tracking-wide"><span className="text-[12px] font-semibold tracking-[.18em] text-muted mr-2">NIS</span><span className="text-nfi">NFI</span></span>
            <div className="flex items-center gap-1">
              {fetchBtn}
              {nexus}
              <button type="button" onClick={() => (sync.connected ? sync.syncNow() : go('settings'))} className="flex items-center gap-1.5 text-xs text-muted px-2 h-10"><span className={`w-2 h-2 rounded-full ${syncDot}`} />{syncText}</button>
              <a href="#settings" aria-label="Settings" className={`w-10 h-10 flex items-center justify-center ${page === 'settings' ? 'text-ink' : 'text-muted'}`}>{Icon.gear}</a>
            </div>
          </div>
        </header>

        {upd.available && (
          <div className="mx-4 md:mx-8 mt-4 bg-card border border-edge rounded-xl p-3 flex items-center justify-between gap-3">
            <span className="text-[13px]">A new version of the app is ready.</span>
            <button type="button" className="btn btn-primary btn-sm" onClick={upd.update}>Update</button>
          </div>
        )}
        {sync.notice && (
          <div className="mx-4 md:mx-8 mt-4 bg-card border border-priv/50 rounded-xl p-3 flex items-center justify-between gap-3">
            <span className="text-[13px]">{sync.notice}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={sync.clearNotice}>OK</button>
          </div>
        )}
        {data.sample && page !== 'settings' && (
          <div className="mx-4 md:mx-8 mt-4 bg-card border border-line rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
            <span className="text-[13px] text-soft">You’re looking at demo data. Connect Google Drive and import your statements to start.</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => go('settings')}>Set up</button>
          </div>
        )}

        <main id="nfi-page" className="flex-1 px-4 md:px-8 py-5 md:py-7 pb-28 md:pb-10 max-w-[1400px] w-full">
          <PageGuard key={page}>
          {page === 'overview' && <Overview go={go} />}
          {page === 'transactions' && <Transactions go={go} />}
          {page === 'invoices' && <Invoices />}
          {page === 'agreements' && <Agreements />}
          {page === 'documents' && <Documents />}
          {page === 'thirdparties' && <ThirdParties />}
          {page === 'margin' && <Margin />}
          {page === 'ask' && <Ask />}
          {page === 'news' && <News />}
          {page === 'review' && <Review go={go} />}
          {page === 'earnings' && <Earnings path={sub} />}
          {page === 'settlement' && <Settlement />}
          {page === 'import' && <Import go={go} />}
          {page === 'accounts' && <Accounts />}
          {page === 'cashflow' && <Reports part="company" />}
          {page === 'income' && <div className="flex flex-col gap-5"><Income /><Reports part="income" /></div>}
          {page === 'spending' && <PrivateSpending />}
          {page === 'budgets' && <Budgets />}
          {page === 'settings' && <Settings />}
          {page === 'more' && (
            <div className="flex flex-col gap-3">
              <h1 className="m-0 text-2xl font-bold">More</h1>
              <div className="bg-card border border-line rounded-xl overflow-hidden">
                {groups.flatMap(g => g.items).filter(n => MORE_PAGES.includes(n.p)).map(n => (
                  <a key={n.p} href={`#${n.p}`} onClick={() => window.scrollTo(0, 0)} className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-line last:border-0 no-underline text-ink">
                    <span className="flex items-center gap-3"><span className="text-muted">{n.icon}</span><span><span className="block font-semibold">{n.label}</span><span className="block text-xs text-muted">{n.hint}</span></span></span>
                    {n.p === 'review' && open > 0 ? <span className="px-2 rounded-full bg-ink text-bg text-xs font-bold tnum">{open}</span> : <span className="text-muted">›</span>}
                  </a>
                ))}
              </div>
            </div>
          )}
          </PageGuard>
        </main>

        {/* Mobile tabs */}
        <nav aria-label="Tabs" className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-card border-t border-line safe-bottom">
          <div className={`grid ${tabs.length === 4 ? 'grid-cols-4' : 'grid-cols-5'}`}>
            {tabs.map(n => {
              const active = page === n.p || (n.p === 'more' && MORE_PAGES.includes(page)) || (n.p === 'transactions' && page === 'review');
              return (
                <a key={n.p} href={`#${n.p}`} onClick={() => window.scrollTo(0, 0)}
                  className={`relative flex flex-col items-center justify-center gap-1 h-16 text-[12px] font-semibold no-underline ${active ? 'text-ink' : 'text-muted'}`}>
                  {n.icon}{n.label}
                  {n.p === 'transactions' && open > 0 && <span className="absolute top-1.5 left-1/2 ml-2 px-1.5 rounded-full bg-ink text-bg text-[10px] font-bold tnum">{open}</span>}
                </a>
              );
            })}
          </div>
        </nav>
      </div>

      {nexusOpen && <Resizer label="NEXUS-01 panel width" side="right" value={nexusW} min={280} max={560} onChange={setNexusW} onReset={() => setNexusW(nexusDefault())} />}
      <NexusPanel book={() => bookText(data)} readPlan={text => readPlan(text, data)} applyPlan={plan => { const c = carryOut(plan, data); c.invoices.forEach(i => saveItem('invoiceBook', i)); c.third.forEach(x => saveItem('thirdParty', x)); if (c.business.length) setType(c.business, 'B'); if (c.private.length) setType(c.private, 'P'); if (c.forget.length) deleteItems('nexusNotes', c.forget); }} remember={notes => notes.forEach(text => saveItem('nexusNotes', { id: uid('note'), date: today(), text }))} width={nexusW} open={nexusOpen} onClose={() => setNexusOpen(false)} app="NFI" page={page} shareable={page === 'invoices' || page === 'budgets' || page === 'earnings'} pageLabel={(page === 'earnings' && projects.find(p => p.id === sub[0])?.name) || NAV_GROUPS.flatMap(g => g.items).find(n => n.p === page)?.label || 'More'} />

      {fetching && <FetchData go={go} onClose={() => setFetching(null)} tick={fetching.tick} error={fetching.error} />}
      <QuestionHost />

      {sync.choice && (
        <Modal title="First sync" onClose={() => sync.choice!('empty')}>
          <p className="mt-0 text-soft">Google Drive is connected. The app is still showing demo data — what should go into your Drive?</p>
          <div className="flex flex-col gap-2">
            <button type="button" className="btn btn-primary" onClick={() => sync.choice!('empty')}>Start empty (recommended)</button>
            <button type="button" className="btn btn-ghost" onClick={() => sync.choice!('upload')}>Keep the demo data</button>
          </div>        </Modal>
      )}
      </div>
    </div>
  );
}
