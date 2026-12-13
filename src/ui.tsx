import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Data, Tx, TxType } from './types';
import { aed, kfmt, money, monthLabel } from './util';

/* ---------- Icons (stroke, currentColor) ---------- */
const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
export const Icon = {
  list: <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...P}><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>,
  review: <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...P}><path d="M9 11l3 3L22 4" /><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" /></svg>,
  upload: <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...P}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" /></svg>,
  bank: <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...P}><path d="M3 21h18M3 10h18M5 6l7-3 7 3M4 10v11M20 10v11M8 14v3M12 14v3M16 14v3" /></svg>,
  folder: <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...P}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>,
  contract: <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...P}><path d="M7 3h8l4 4v14H7zM15 3v4h4M10 12h6M10 16h4" /></svg>,
  invoice: <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...P}><path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6" /></svg>,
  target: <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...P}><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1" /></svg>,
  chart: <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...P}><path d="M18 20V10M12 20V4M6 20v-6" /></svg>,
  news: <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...P}><path d="M4 5h13v14H6a2 2 0 0 1-2-2V5zM17 9h3v8a2 2 0 0 1-2 2M8 9h5M8 13h5M8 16h3" /></svg>,
  chat: <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...P}><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.7A8 8 0 1 1 21 12z" /></svg>,
  gear: <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...P}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>,
  home: <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...P}><path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /></svg>,
  handoff: <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...P}><path d="M7 7h13M16 3l4 4-4 4" /><path d="M17 17H4M8 13l-4 4 4 4" /></svg>,
  coins: <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...P}><ellipse cx="9" cy="7" rx="6" ry="3" /><path d="M3 7v5c0 1.66 2.69 3 6 3s6-1.34 6-3V7" /><path d="M9 15v2c0 1.66 2.69 3 6 3s6-1.34 6-3v-5c0-1.66-2.69-3-6-3" /></svg>,
  scale: <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...P}><path d="M12 3v18M7 21h10M5 7h14M5 7l-3 7a3 3 0 0 0 6 0zM19 7l-3 7a3 3 0 0 0 6 0z" /></svg>,
  menu: <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...P}><path d="M4 6h16M4 12h16M4 18h16" /></svg>,
  plus: <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" {...P}><path d="M12 5v14M5 12h14" /></svg>,
  close: <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" {...P}><path d="M18 6L6 18M6 6l12 12" /></svg>,
  eye: <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" {...P}><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>,
  eyeOff: <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" {...P}><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19M14.12 14.12a3 3 0 1 1-4.24-4.24M1 1l22 22" /></svg>,
  cloud: <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" {...P}><path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z" /></svg>,
};

/* ---------- Business / Private ---------- */
export function TypeToggle({ type, onChange, size = 'sm' }: { type: TxType; onChange: (t: 'B' | 'P') => void; size?: 'sm' | 'lg' }) {
  const h = size === 'lg' ? 'h-11 px-5 text-sm' : 'h-[30px] px-3 text-xs';
  return (
    <div role="group" aria-label="Business or private" className={`inline-flex rounded-lg overflow-hidden ${type === 'U' ? 'border border-dashed border-dash' : 'border border-edge'}`}>
      <button type="button" onClick={e => { e.stopPropagation(); onChange('B'); }} aria-pressed={type === 'B'}
        className={`${h} font-semibold ${type === 'B' ? 'bg-biz text-ink' : 'text-muted hover:text-ink'}`}>Business</button>
      <button type="button" onClick={e => { e.stopPropagation(); onChange('P'); }} aria-pressed={type === 'P'}
        className={`${h} font-semibold border-l border-edge ${type === 'P' ? 'bg-priv/55 text-ink' : 'text-muted hover:text-ink'}`}>Private</button>
    </div>
  );
}

export function TypeMark({ type }: { type: TxType }) {
  if (type === 'B') return <span className="w-7 h-7 flex-none rounded-md bg-biz text-ink text-xs font-bold flex items-center justify-center" aria-label="Business">B</span>;
  if (type === 'P') return <span className="w-7 h-7 flex-none rounded-full bg-priv/35 border border-priv/60 text-ink text-xs font-bold flex items-center justify-center" aria-label="Private">P</span>;
  return <span className="w-7 h-7 flex-none rounded-md border-[1.5px] border-dashed border-dash text-muted text-xs font-bold flex items-center justify-center" aria-label="Unassigned">?</span>;
}

/** Transparent green for panels showing your own (personal) earnings and income. */
export const EARN_BOX = 'glass glass-earn';
export const EARN_BOX_STRONG = 'glass glass-earn glass-strong';

/** The colour system, one meaning per colour on every page:
 *  blue = Nexium / business · bronze = you spent privately · green = you earned · grey = neither (own-account moves). */
export const TONE = { biz: 'text-biz-strong', priv: 'text-priv-strong', earn: 'text-earn-strong', none: 'text-muted' } as const;
export const txTone = (t: Tx) => (t.internal ? TONE.none : t.type === 'B' ? TONE.biz : t.type === 'P' ? TONE.priv : TONE.none);

export const rowTint = (t: TxType, internal?: boolean) => (internal ? 'bg-card row-plain' : t === 'B' ? 'row-glass glass-biz' : t === 'P' ? 'row-glass glass-priv' : 'bg-card row-plain');

/** Shown instead of the business/private switch for conversions between own accounts. */
export function ExchangeMark({ transfer }: { transfer?: boolean }) {
  return <span className="inline-flex items-center h-[30px] text-[13px] text-muted whitespace-nowrap" title={transfer ? 'Move between your own accounts' : 'Currency exchange between your own accounts'}>{transfer ? 'Own account' : 'Exchange'}</span>;
}

/** Amount in original currency, plus what the bank charged in AED for card payments in another currency. */
export function Amount({ t, align = 'right' }: { t: Tx; align?: 'right' | 'left' }) {
  return (
    <div className={`tnum ${align === 'right' ? 'text-right' : ''}`}>
      <div className={`font-semibold whitespace-nowrap ${txTone(t)}`}>{money(t.amount, true)} {t.currency}</div>
      {t.chargedAed != null && t.currency !== 'AED' && <div className="text-xs text-note mt-0.5 whitespace-nowrap">charged {money(Math.abs(t.chargedAed))} AED</div>}
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { v: T; label: string; tone?: 'B' | 'P' }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex gap-1 border border-edge p-1 rounded-md">
      {options.map(o => (
        <button key={o.v} type="button" onClick={() => onChange(o.v)} aria-pressed={value === o.v}
          className={`h-8 px-3.5 rounded-[3px] text-[13px] font-semibold flex-1 sm:flex-none whitespace-nowrap ${value === o.v ? `bg-white/10 ${o.tone === 'B' ? 'text-biz-text' : o.tone === 'P' ? 'text-priv-text' : 'text-ink'}` : 'text-muted hover:text-ink'}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center sm:p-6" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}
        className={`bg-card border border-line rounded-t-2xl sm:rounded-2xl shadow-lift w-full ${wide ? 'sm:max-w-4xl' : 'sm:max-w-lg'} max-h-[92vh] overflow-auto safe-bottom`}>
        <div className="flex items-center justify-between px-5 pt-4 pb-2 sticky top-0 bg-card z-10">
          <h2 className="text-lg font-bold m-0">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="w-10 h-10 -mr-2 flex items-center justify-center text-muted hover:text-ink">{Icon.close}</button>
        </div>
        <div className="px-5 pb-5">{children}</div>
      </div>
    </div>
  );
}

/* ---------- Questions ---------- */
// The app's own window for "are you sure?" and for a message, in place of the browser's boxes: those look
// different everywhere and some browsers answer them by themselves.
type Question = { message: string; ok: string; danger: boolean; info: boolean; done: (yes: boolean) => void };
let openQuestion: ((q: Question) => void) | null = null;
const DANGER = /^(delete|remove|replace)\b/i;
/** Asks a yes/no question in the app's own window. The first word of a question like "Delete …?" names the button. */
export function ask(message: string, opts: { ok?: string; info?: boolean } = {}): Promise<boolean> {
  const verb = (message.match(/^(Delete|Remove|Replace|Disconnect|Set)\b/) || [])[1];
  return new Promise(resolve => {
    const q: Question = { message, ok: opts.ok || (opts.info ? 'OK' : verb === 'Set' ? 'Set aside' : verb || 'OK'), danger: !opts.info && DANGER.test(message), info: !!opts.info, done: resolve };
    if (openQuestion) openQuestion(q); else resolve(opts.info ? true : window.confirm(message));
  });
}
/** Shows a message with one button. */
export const tell = (message: string) => ask(message, { info: true });

/** Mounted once: draws the question that ask() or tell() opened. */
export function QuestionHost() {
  const [q, setQ] = useState<Question | null>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { openQuestion = setQ; return () => { openQuestion = null; }; }, []);
  useEffect(() => {
    if (!q) return;
    // A question that deletes starts on Cancel, so Enter alone never deletes.
    (q.danger ? cancelRef : okRef).current?.focus();
    // Before any window underneath hears it, so Escape closes only the question.
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); q.done(q.info); setQ(null); } };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, [q]);
  if (!q) return null;
  const answer = (yes: boolean) => { q.done(yes); setQ(null); };
  return (
    <div className="fixed inset-0 z-[70] bg-black/60 flex items-end sm:items-center justify-center sm:p-6" onClick={() => answer(q.info)}>
      <div role="alertdialog" aria-modal="true" aria-describedby="question-text" onClick={e => e.stopPropagation()}
        className="bg-card border border-line rounded-t-2xl sm:rounded-2xl shadow-lift w-full sm:max-w-md p-5 safe-bottom">
        <p id="question-text" className="m-0 text-[15px] leading-relaxed break-words">{q.message}</p>
        <div className="flex justify-end gap-2 mt-5">
          {!q.info && <button ref={cancelRef} type="button" className="btn btn-ghost" onClick={() => answer(false)}>Cancel</button>}
          <button ref={okRef} type="button" className={`btn ${q.danger ? 'btn-ghost !text-danger !border-danger/50' : 'btn-primary'}`} onClick={() => answer(true)}>{q.ok}</button>
        </div>
      </div>
    </div>
  );
}

/* ---------- Totals ---------- */
export function summarize(txs: Tx[], rates: Data['settings']['rates'], aside?: Map<string, number>) {
  let biz = 0, priv = 0, transfer = 0, fx = 0, unassigned = 0, bizTr = 0, bizFx = 0, privTr = 0, privFx = 0;
  for (const t of txs) {
    if (t.internal) continue; // conversions between own accounts are neither business nor private
    const v = Math.min(0, aed(t, rates) + (aside?.get(t.id) || 0)); // without the part passed on under a private agreement
    if (v < 0) { if (t.type === 'B') biz -= v; else if (t.type === 'P') priv -= v; else unassigned++; }
    if (t.type === 'B') { bizTr += t.txFee || 0; bizFx += t.fxFee || 0; }
    else if (t.type === 'P') { privTr += t.txFee || 0; privFx += t.fxFee || 0; }
    transfer += t.txFee || 0;
    fx += t.fxFee || 0;
  }
  return { biz, priv, transfer, fx, unassigned, bizTr, bizFx, privTr, privFx };
}

/** Small eye in a panel's corner: shows or hides that panel's numbers. */
export function EyeButton({ visible, onToggle, label }: { visible: boolean; onToggle: () => void; label: string }) {
  return (
    <button type="button" aria-pressed={!visible} aria-label={visible ? `Hide ${label} numbers` : `Show ${label} numbers`} title={visible ? 'Hide numbers' : 'Show numbers'} onClick={onToggle}
      className="w-7 h-7 -my-1 -mr-1 flex-none rounded-md flex items-center justify-center text-muted hover:text-ink hover:bg-sel [&_svg]:w-4 [&_svg]:h-4">
      {visible ? Icon.eye : Icon.eyeOff}
    </button>
  );
}

/** Placeholder for a hidden amount. */
export const MASK = '••••••';

export function MonthChart({ months, data, show = { biz: true, priv: true }, numbers }: { months: string[]; data: { biz: number; priv: number }[]; show?: { biz: boolean; priv: boolean }; numbers?: { visible: boolean; onToggle: () => void } }) {
  const keys = (['biz', 'priv'] as const).filter(k => show[k]);
  const max = Math.max(1, ...data.map(d => Math.max(...keys.map(k => d[k]), 0)));
  return (
    <section aria-label="Spending by month" className="bg-card border border-line rounded-xl p-4 sm:p-5 flex flex-col gap-3">
      <div className="flex flex-wrap justify-between items-center gap-3">
        <div className="font-semibold">Spending by month · AED</div>
        <div className="flex gap-4 text-xs text-soft">
          {show.biz && <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-biz" />Business</span>}
          {show.priv && <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm bg-priv/55 border border-priv-text" />Private</span>}
          {numbers && <EyeButton visible={numbers.visible} onToggle={numbers.onToggle} label="chart" />}
        </div>
      </div>
      <div className="grid gap-2 sm:gap-3 items-end border-b border-line" style={{ gridTemplateColumns: `repeat(${months.length}, minmax(0, 1fr))` }}>
        {data.map((d, i) => (
          <div key={months[i]} className="flex justify-center items-end gap-1 sm:gap-1.5 h-[150px]">
            {keys.map(k => (
              <div key={k} className={`flex flex-col items-center gap-1 ${keys.length === 1 ? 'w-[60%]' : 'w-[38%]'}`}>
                <span className={`text-[10px] sm:text-[12px] tnum ${k === 'biz' ? 'text-biz-strong' : 'text-priv-strong'}`}>{d[k] && numbers?.visible !== false ? kfmt(d[k]) : ''}</span>
                <div className={`w-full rounded-t ${k === 'biz' ? 'bg-biz' : 'bg-priv/55 border border-b-0 border-priv-text'}`} style={{ height: Math.max(d[k] ? 2 : 0, Math.round(d[k] / max * 115)) }} />
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="grid gap-2 sm:gap-3 text-center text-xs text-muted" style={{ gridTemplateColumns: `repeat(${months.length}, minmax(0, 1fr))` }}>
        {months.map(m => <span key={m}>{monthLabel(m, false)}</span>)}
      </div>
    </section>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="bg-card border border-line rounded-xl p-8 text-center flex flex-col items-center gap-2">
      <div className="font-semibold">{title}</div>
      {children && <div className="text-muted max-w-md">{children}</div>}
    </div>
  );
}

export const fmtAed = (n: number) => 'AED ' + money(n);
