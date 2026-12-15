// Everything NFI holds, as compact text for NEXUS-01: what the side panel sends with a question when
// "Share all NFI data" is on. Read-only figures; no account numbers, links, folder paths or sorting rules.
import { companySets, setsAsText } from './askData';
import type { Data, InvoiceRecord } from './types';
import { today } from './util';

/** Transactions older than this many months are left out, and never more than MAX_TX of them go along. */
const TX_MONTHS = 12;
const MAX_TX = 1000;

const n = (v?: number) => (v == null ? '' : String(Math.round(v * 100) / 100));
const row = (...xs: (string | number | undefined | false)[]) => xs.map(x => (x == null || x === false ? '' : String(x).replace(/[|\n\r]+/g, ' ').trim())).join(' | ');
const paidOf = (i: InvoiceRecord) => (i.payments?.length ? i.payments.reduce((t, p) => t + p.amount, 0) : i.paid || 0);
const lastPaid = (i: InvoiceRecord) => (i.payments?.length ? i.payments.map(p => p.date || '').sort().pop() : i.paidDate) || '';

export function bookText(d: Data): { text: string; tx: number; txCut: boolean } {
  const out: string[] = [];
  const part = (title: string, head: string, lines: string[]) => { if (lines.length) out.push(`## ${title}\n${head}\n${lines.join('\n')}`); };
  const acc = new Map(d.accounts.map(a => [a.id, a.name]));
  const proj = new Map((d.projects || []).map(p => [p.id, p.name]));

  out.push(`Today: ${today()}. Rates (AED per unit): ${Object.entries(d.settings.rates).map(([c, r]) => `${c} ${r}`).join(', ')}. Totals currency: ${d.settings.settleCurrency || 'USD'}.`);

  part('YOUR NOTES FROM EARLIER CONVERSATIONS (what the user asked you to keep in mind; follow them)', 'id | date | note', (d.nexusNotes || []).map(x => row(x.id, x.date, x.text)));

  let sets = '';
  try { sets = setsAsText(companySets(d).sets); } catch { /* figures that cannot be worked out are left out */ }
  if (sets) out.push(`# COMPANY FIGURES AS NFI WORKS THEM OUT\n${sets}`);

  part('ACCOUNTS', 'name | currency | bank | kind | balance | balance date | closed',
    d.accounts.map(a => row(a.name, a.currency, a.bank, a.kind, n(a.balance), a.balanceDate, a.closed && 'closed')));

  part('INVOICES (debitor = issued by the company, creditor = from suppliers)', 'id | side | date | number | party | country | currency | gross | paid | last payment | flag | comment',
    (d.invoiceBook || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1))
      .map(i => row(i.id, i.side, i.date, i.number, i.party, i.country, i.currency, n(i.gross), n(paidOf(i)), lastPaid(i), i.cancelled ? 'cancelled' : i.proforma ? 'proforma' : '', i.comment)));

  const from = new Date(); from.setMonth(from.getMonth() - TX_MONTHS);
  const since = from.toISOString().slice(0, 10);
  const recent = d.transactions.filter(t => t.date >= since).sort((a, b) => (a.date < b.date ? 1 : -1));
  const tx = recent.slice(0, MAX_TX);
  part(`TRANSACTIONS since ${since}${recent.length > tx.length ? ` (the newest ${tx.length} of ${recent.length})` : ''} · type B = business, P = private, U = not sorted yet; negative = paid out`,
    'id | date | account | counterparty | amount | currency | type | own transfer | PI | note',
    tx.map(t => row(t.id, t.date, acc.get(t.accountId), t.counterparty, n(t.amount), t.currency, t.type, t.internal && 'internal', t.pi, t.note)));

  part('AGREEMENTS (per month)', 'title | party | kind | amount | currency | from | until | kept | rest is | note',
    (d.agreements || []).map(a => row(a.title, a.party, a.kind, n(a.amount), a.currency, a.start, a.end, n(a.keep), a.restLabel, a.note)));

  for (const b of d.budgets || []) {
    out.push(`## BUDGET ${b.year} · ${b.title} · ${b.currency}${b.commissions != null ? ` · commissions ${n(b.commissions)}` : ''}${b.tax != null ? ` · tax ${n(b.tax)}` : ''}\n`
      + `Projects (name | revenue | gross profit): ${b.projects.map(p => row(p.name, n(p.revenue), n(p.gp))).join(' ; ')}\n`
      + `Costs per year (name | group | amount | note): ${b.costs.map(c => row(c.name, c.group, n(c.amount), c.note)).join(' ; ')}\n`
      + `Planned for the owner (name | amount | note): ${b.income.map(c => row(c.name, n(c.amount), c.note)).join(' ; ')}`);
  }

  part('THIRD PARTIES (payments made for others)', 'id | paid on | for | paid to | amount | currency | settled | settled on | settled amount | note',
    (d.thirdParty || []).map(t => row(t.id, t.date, t.forWhom, t.paidTo, n(t.amount), t.currency, t.settled ? 'settled' : 'not settled', t.settledDate, n(t.settledAmount), t.note)));

  part('OBLIGATIONS (still to pay, not invoices)', 'title | amount | currency | due | done | note',
    (d.obligations || []).map(o => row(o.title, n(o.amount), o.currency, o.due, o.done && 'done', o.note)));

  part('OPEN ITEMS', 'date | title | amount | currency | done | note',
    (d.openItems || []).map(o => row(o.date, o.title, n(o.amount), o.currency, o.done && 'done', o.note)));

  part('EARNINGS OF THE OWNER · DEALS', 'date | project | title | currency | status | method | a | b | share % | fixed | correction | total | invoices | note',
    (d.deals || []).map(x => row(x.date, proj.get(x.projectId), x.title, x.currency, x.status, x.method, n(x.a), n(x.b), n(x.share), n(x.fixed), n(x.adjust), n(x.total), x.invoices, x.note)));

  part('EARNINGS OF THE OWNER · MONTHLY FEES', 'name | payer | amount | currency | from | until | months received | note',
    (d.incomeSources || []).map(s => row(s.name, s.payer, n(s.amount), s.currency, s.start, s.end, Object.keys(s.received || {}).sort().join(' '), s.note)));

  part('SETTLEMENT WITH THE COMPANY · MANUAL LINES', 'date | title | amount | currency | note',
    (d.settlementEntries || []).map(s => row(s.date, s.title, n(s.amount), s.currency, s.note)));

  part('DOCUMENTS', 'name | group | kind | issued | expires | note',
    (d.documents || []).map(x => row(x.name, x.group, x.kind, x.issued, x.expires, x.note)));

  part('NEWS ROOM', 'date | category | title | text',
    (d.news || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 40).map(x => row(x.date, x.cat, x.title, x.text)));

  return { text: out.join('\n\n'), tx: tx.length, txCut: recent.length > tx.length };
}
