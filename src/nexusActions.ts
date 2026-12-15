// What NEXUS-01 may propose to change. It never writes itself: its answer can end with a list of proposals,
// the app checks each one against the data, shows them in the panel, and enters them only after "Apply".
// Nothing can be deleted this way.
import { CURRENCIES } from './types';
import type { Currency, Data, InvoiceRecord, ThirdPartyPayment } from './types';
import { money, uid } from './util';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MARK = 'ACTIONS:';

/** One checked proposal, ready to be entered. */
export type Planned =
  | { do: 'pay'; id: string; amount: number; date: string; note?: string; label: string }
  | { do: 'invoice'; id: string; set: Partial<Pick<InvoiceRecord, 'party' | 'number' | 'date' | 'currency' | 'gross' | 'country' | 'comment'>>; label: string }
  | { do: 'third_add'; item: ThirdPartyPayment; label: string }
  | { do: 'third_settle'; id: string; date: string; amount?: number; label: string }
  | { do: 'sort'; id: string; type: 'B' | 'P'; label: string }
  | { do: 'forget'; id: string; label: string };

/** The part of the instructions that tells the assistant how to propose changes. */
export const ACTION_HELP = `You can propose changes to the data, but you cannot make them yourself: the app shows your proposals to the user, who enters them with one click on "Apply". When the user asks you to enter, correct, mark or sort something, say in one or two sentences what you propose and end your answer with a line "${MARK}" followed by one JSON array and nothing after it. Never say that something has been entered or saved. Allowed entries, with ids taken only from the data below:
{"do":"pay","id":"<invoice id>","amount":<number in the invoice currency, leave out for the whole open rest>,"date":"YYYY-MM-DD","note":"<optional>"} adds a payment to an invoice
{"do":"invoice","id":"<invoice id>","set":{"date":"YYYY-MM-DD","party":"..","number":"..","currency":"AED","gross":0,"country":"..","comment":".."}} corrects fields of an invoice; give only the fields that change
{"do":"third_add","forWhom":"..","paidTo":"..","amount":0,"currency":"AED","date":"YYYY-MM-DD","note":"<optional>"} adds a payment made for someone else
{"do":"third_settle","id":"<third party id>","date":"YYYY-MM-DD","amount":<leave out when all of it came back>} marks such a payment as settled
{"do":"sort","id":"<transaction id>","type":"B" or "P"} sorts a transaction as business (B) or private (P)
{"do":"forget","id":"<note id>"} removes one of your notes
You cannot delete anything else. Apart from these, you keep notes: {"do":"remember","text":"<one short sentence>"} is saved at once, without a click, and you get all notes back with every later question, also in new conversations. Add one on your own whenever the user states a lasting preference, corrects you, or explains who a counterparty is or how something is to be treated; not for things that are already in the data, and never for passwords, tokens or account numbers. If a change is not in this list, say that the user has to make it in the app.`;

const realDay = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const day = (iso: string) => `${iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(2, 4)}`;
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
const cur = (v: unknown): v is Currency => CURRENCIES.includes(v as Currency);
const paidOf = (i: InvoiceRecord) => (i.payments?.length ? i.payments.reduce((t, p) => t + p.amount, 0) : i.paid || 0);

/** The answer without its list of proposals: what is shown as text, also while it is still being written. */
export const shownText = (text: string) => { const i = text.lastIndexOf(MARK); return (i < 0 ? text : text.slice(0, i)).trimEnd(); };

/** Reads the proposals at the end of an answer and keeps those that fit the data. */
export function readPlan(text: string, d: Data): { plan: Planned[]; rejected: number; notes: string[] } {
  const at = text.lastIndexOf(MARK);
  if (at < 0) return { plan: [], rejected: 0, notes: [] };
  const raw = text.slice(at + MARK.length);
  let list: unknown;
  try { list = JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1)); } catch { return { plan: [], rejected: 1, notes: [] }; }
  if (!Array.isArray(list)) return { plan: [], rejected: 1, notes: [] };
  const notes: string[] = [];
  const known = new Set((d.nexusNotes || []).map(x => x.text.toLowerCase()));
  const plan: Planned[] = [];
  let rejected = 0;
  for (const x of list.slice(0, 200) as Record<string, unknown>[]) {
    if (x && x.do === 'remember') {
      const note = str(x.text, 300);
      // Nothing that looks like a secret or an account number is kept.
      if (!note || /password|passwort|token|api[ _-]?key|\b[A-Z]{2}\d{2}[A-Z0-9]{10,}\b/i.test(note)) rejected++;
      else if (!known.has(note.toLowerCase())) { known.add(note.toLowerCase()); notes.push(note); }
      continue;
    }
    const p = check(x, d, plan);
    if (p) plan.push(p); else rejected++;
  }
  return { plan, rejected, notes };
}

function check(x: Record<string, unknown>, d: Data, before: Planned[]): Planned | null {
  if (!x || typeof x !== 'object') return null;
  if (x.do === 'pay') {
    const i = (d.invoiceBook || []).find(v => v.id === x.id);
    if (!i || i.cancelled || i.proforma || !realDay(x.date)) return null;
    // The open rest after the payments proposed earlier in the same list.
    const rest = i.gross - paidOf(i) - before.reduce((t, p) => (p.do === 'pay' && p.id === i.id ? t + p.amount : t), 0);
    const amount = num(x.amount) ? x.amount : Math.round(rest * 100) / 100;
    if (!amount) return null;
    const note = str(x.note);
    return { do: 'pay', id: i.id, amount, date: x.date, note, label: `Payment · ${i.number || i.party} · ${money(amount)} ${i.currency} · ${day(x.date)}${note ? ` · ${note}` : ''}` };
  }
  if (x.do === 'invoice') {
    const i = (d.invoiceBook || []).find(v => v.id === x.id);
    const s = x.set as Record<string, unknown> | undefined;
    if (!i || !s || typeof s !== 'object') return null;
    const set: Extract<Planned, { do: 'invoice' }>['set'] = {};
    const said: string[] = [];
    if (s.date !== undefined) { if (!realDay(s.date)) return null; set.date = s.date; said.push(`date ${day(s.date)}`); }
    if (s.currency !== undefined) { if (!cur(s.currency)) return null; set.currency = s.currency; said.push(`currency ${s.currency}`); }
    if (s.gross !== undefined) { if (!num(s.gross)) return null; set.gross = s.gross; said.push(`amount ${money(s.gross)}`); }
    for (const k of ['party', 'number', 'country', 'comment'] as const) {
      if (s[k] === undefined) continue;
      const v = str(s[k], k === 'comment' ? 500 : 120);
      if (!v) return null;
      set[k] = v; said.push(`${k === 'party' ? 'name' : k} ${v}`);
    }
    if (!said.length) return null;
    return { do: 'invoice', id: i.id, set, label: `Invoice · ${i.number || i.party} · ${said.join(' · ')}` };
  }
  if (x.do === 'third_add') {
    const forWhom = str(x.forWhom, 120), paidTo = str(x.paidTo, 120);
    if (!forWhom || !paidTo || !num(x.amount) || x.amount <= 0 || !cur(x.currency) || !realDay(x.date)) return null;
    const item: ThirdPartyPayment = { id: uid('tp'), forWhom, paidTo, amount: x.amount, currency: x.currency, date: x.date, note: str(x.note, 500) };
    return { do: 'third_add', item, label: `Third parties · new · for ${forWhom} to ${paidTo} · ${money(x.amount)} ${x.currency} · ${day(x.date)}` };
  }
  if (x.do === 'third_settle') {
    const t = (d.thirdParty || []).find(v => v.id === x.id);
    if (!t || !realDay(x.date) || (x.amount !== undefined && (!num(x.amount) || x.amount <= 0))) return null;
    const amount = num(x.amount) ? x.amount : undefined;
    return { do: 'third_settle', id: t.id, date: x.date, amount, label: `Third parties · settled · ${t.forWhom} to ${t.paidTo} · ${money(amount ?? t.amount)} ${t.currency} · ${day(x.date)}` };
  }
  if (x.do === 'forget') {
    const note = (d.nexusNotes || []).find(v => v.id === x.id);
    return note ? { do: 'forget', id: note.id, label: `Forget the note · ${note.text}` } : null;
  }
  if (x.do === 'sort') {
    const t = d.transactions.find(v => v.id === x.id);
    if (!t || (x.type !== 'B' && x.type !== 'P')) return null;
    return { do: 'sort', id: t.id, type: x.type, label: `Transaction · ${day(t.date)} · ${t.counterparty} · ${money(t.amount)} ${t.currency} · ${x.type === 'B' ? 'business' : 'private'}` };
  }
  return null;
}

/** What "Apply" enters: the changed invoices and third-party payments, and the transactions to sort. Works on
 *  the data as it is at the click, so several proposals for the same invoice add up. */
export function carryOut(plan: Planned[], d: Data): { invoices: InvoiceRecord[]; third: ThirdPartyPayment[]; business: string[]; private: string[]; forget: string[] } {
  const inv = new Map<string, InvoiceRecord>(), third = new Map<string, ThirdPartyPayment>();
  const business: string[] = [], priv: string[] = [], forget: string[] = [];
  const invoice = (id: string) => inv.get(id) || (d.invoiceBook || []).find(v => v.id === id);
  for (const p of plan) {
    if (p.do === 'pay') {
      const i = invoice(p.id); if (!i) continue;
      // An invoice that only carries one paid sum keeps it as its first payment.
      const pays = i.payments?.length ? i.payments : i.paid ? [{ id: uid('pay'), amount: i.paid, date: i.paidDate }] : [];
      inv.set(i.id, { ...i, paid: undefined, paidDate: undefined, payments: [...pays, { id: uid('pay'), amount: p.amount, date: p.date, note: p.note }] });
    } else if (p.do === 'invoice') {
      const i = invoice(p.id); if (i) inv.set(i.id, { ...i, ...p.set });
    } else if (p.do === 'third_add') {
      third.set(p.item.id, p.item);
    } else if (p.do === 'third_settle') {
      const t = third.get(p.id) || (d.thirdParty || []).find(v => v.id === p.id);
      if (t) third.set(t.id, { ...t, settled: true, settledDate: p.date, settledAmount: p.amount });
    } else if (p.do === 'forget') {
      forget.push(p.id);
    } else if (p.do === 'sort') {
      (p.type === 'B' ? business : priv).push(p.id);
    }
  }
  return { invoices: [...inv.values()], third: [...third.values()], business, private: priv, forget };
}
