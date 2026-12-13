// "Fetch statements": reads the statement files from your Google Drive folders, skips what was
// imported before, and prepares one import for all new files (oldest first, duplicates skipped).
import type { Account, Data, Statement, Tx } from './types';
import { accountFrom, duplicateFinder, readStatement, type StatementResult } from './banks';
import { typeFor } from './classify';
import type { Draft, Loaded } from './importers';
import { uid } from './util';

export interface SourceFile { id: string; name: string; bank: string; modifiedTime?: string; /** The subfolders the file lies in. */ folder?: string; }
/** Raised whenever a statement reader is added or changed: files remembered as unreadable or without anything new
 *  are then read once more, without the owner having to ask for it. */
export const READERS = 2;
/** How a file that needs no second look is remembered: with its change date, so an edited file is read again. */
export const seenKey = (f: { id: string; modifiedTime?: string }) => (f.modifiedTime ? `${f.id}@${f.modifiedTime}` : f.id);
export type PlanStatus = 'new' | 'balance' | 'nothing-new' | 'unrecognised' | 'error';
export interface Plan {
  file: SourceFile;
  result: StatementResult | null;
  /** Transactions not in the ledger yet (and not in an earlier file of this batch). */
  fresh: Draft[];
  dups: number;
  status: PlanStatus;
  error?: string;
}

/** Statement files already imported: fetched before (same Drive file) or uploaded by hand under the same name. */
export function alreadyImported(d: Data, f: { id: string; name: string; modifiedTime?: string }) {
  const seen = d.settings.seenFiles || [];
  return seen.includes(f.id) || seen.includes(seenKey(f)) || d.statements.some(s => s.sourceFileId === f.id || (!s.sourceFileId && s.name === f.name));
}

/** Reads each file, creates missing accounts on the fly, and works out what is new. */
export function planFetch(items: { file: SourceFile; loaded?: Loaded; error?: string }[], d: Data): { plans: Plan[]; newAccounts: Account[] } {
  const accounts = [...d.accounts];
  const newAccounts: Account[] = [];
  const read = items.map(it => {
    if (!it.loaded) return { it, res: null as StatementResult | null };
    let res = readStatement(it.loaded, accounts, d.settings.rates, it.file.name);
    if (res && res.unknown.length) {
      for (const u of res.unknown) {
        if (findNew(newAccounts, u.bank, u.currency)) continue;
        const a = accountFrom(u);
        newAccounts.push(a); accounts.push(a);
      }
      res = readStatement(it.loaded, accounts, d.settings.rates, it.file.name);
    }
    return { it, res };
  });
  // Monthly statements first, oldest first; long overview statements (e.g. "last 6 months") only after
  // all of them, so they just fill gaps and the monthly files keep their own transactions.
  // For the same period the PDF comes before the CSV/Excel export: Wio's PDF names the card currency.
  const days = (p?: { from: string; to: string }) => (p ? (Date.parse(p.to) - Date.parse(p.from)) / 864e5 : 0);
  const long = (r: StatementResult | null) => (r?.bank === 'Wio' && days(r.period) > 40 ? 1 : 0);
  read.sort((a, b) => long(a.res) - long(b.res) || (a.res?.period?.from || '9999').localeCompare(b.res?.period?.from || '9999') || (a.res?.period?.to || '').localeCompare(b.res?.period?.to || '') || pdfFirst(a.it.loaded) - pdfFirst(b.it.loaded));
  // Same transaction in an earlier file or already in the ledger (PDF and CSV carry different reference numbers).
  const finder = duplicateFinder(d.transactions);
  const plans: Plan[] = read.map(({ it, res }) => {
    if (it.error) return { file: it.file, result: null, fresh: [], dups: 0, status: 'error', error: it.error };
    if (!res) return { file: it.file, result: null, fresh: [], dups: 0, status: 'unrecognised' };
    const { fresh, dups: dl } = finder.check(res.drafts.filter(x => x.accountId));
    const dups = dl.length;
    const status: PlanStatus = fresh.length ? 'new' : res.drafts.length === 0 && res.balances.length ? 'balance' : 'nothing-new';
    return { file: it.file, result: res, fresh, dups, status };
  });
  return { plans, newAccounts };
}

const pdfFirst = (l?: Loaded) => (l?.kind === 'pdf' ? 0 : 1);

function findNew(list: Account[], bank: string, currency: string) {
  return list.find(a => a.bank === bank && a.currency === currency);
}

/** Turns a statement's new lines into ledger transactions. */
export function toTxs(drafts: Draft[], statementId: string, accounts: Account[], d: Data): Tx[] {
  const data = { ...d, accounts };
  return drafts.map(x => {
    const acc = accounts.find(a => a.id === x.accountId);
    return {
      id: uid('tx'), date: x.date, accountId: x.accountId, counterparty: x.counterparty, note: x.note, pi: x.pi,
      amount: x.amount, currency: x.currency, chargedAed: x.chargedAed,
      ...(x.fee ? (acc?.kind === 'card' ? { fxFee: x.fee } : { txFee: x.fee }) : {}),
      ...(x.txFee ? { txFee: x.txFee } : {}), ...(x.fxFee ? { fxFee: x.fxFee } : {}), ...(x.feeNative ? { feeNative: x.feeNative } : {}),
      ...(x.ref ? { ref: x.ref } : {}), ...(x.internal ? { internal: true } : {}),
      ...(x.internal ? { type: 'B' as const, typeBy: 'auto' as const } : typeFor(x, acc, data)), statementId, source: 'import' as const,
    };
  });
}

export function statementFor(p: Plan, count: number): Statement {
  return { id: uid('st'), name: p.file.name, importedAt: new Date().toISOString(), count, sourceFileId: p.file.id, bank: p.result?.bank || p.file.bank, accountId: p.fresh[0]?.accountId || p.result?.balances[0]?.accountId };
}

/** Latest balance per account over the chosen statements. */
export function latestBalances(plans: Plan[]) {
  const m = new Map<string, { value: number; date: string }>();
  for (const p of plans) for (const b of p.result?.balances || []) {
    const cur = m.get(b.accountId);
    if (!cur || cur.date <= b.date) m.set(b.accountId, { value: b.value, date: b.date });
  }
  return m;
}
