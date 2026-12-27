// Invented demo data shown until the first Google Drive connection. Ids start with "demo-" so sync never uploads them by accident.
import type { Account, Data, Tx } from './types';
import { DEFAULT_RATES } from './types';

// The company debit card draws from Wio AED, so card payments are in that account: it holds business
// and private payments, so its new transactions go to Review unless the Excel list or a rule decides.
export const DEFAULT_ACCOUNTS: Account[] = [
  { id: 'acc-wio-aed', name: 'Wio Business AED', currency: 'AED', kind: 'bank', defaultType: 'U' },
  { id: 'acc-wio-usd', name: 'Wio Business USD', currency: 'USD', kind: 'bank', defaultType: 'B' },
  { id: 'acc-wio-eur', name: 'Wio Business EUR', currency: 'EUR', kind: 'bank', defaultType: 'B' },
  { id: 'acc-wio-gbp', name: 'Wio Business GBP', currency: 'GBP', kind: 'bank', defaultType: 'B' },
];

export const DEFAULT_SETTINGS: Data['settings'] = { rates: { ...DEFAULT_RATES }, ratesDate: '2026-10-02' };

const t = (id: string, date: string, accountId: string, counterparty: string, amount: number, currency: Tx['currency'], type: Tx['type'], extra: Partial<Tx> = {}): Tx =>
  ({ id: 'demo-' + id, date, accountId, counterparty, amount, currency, type, source: 'demo', ...extra });

const W = 'acc-wio-aed', U = 'acc-wio-usd', C = 'acc-wio-aed';

export function sampleData(): Data {
  return {
    version: 1,
    sample: true,
    accounts: [
      { ...DEFAULT_ACCOUNTS[0], balance: 180000, balanceDate: '2026-10-02' },
      { ...DEFAULT_ACCOUNTS[1], balance: 42000, balanceDate: '2026-10-02' },
      { ...DEFAULT_ACCOUNTS[2], balance: 9000, balanceDate: '2026-09-30' },
      DEFAULT_ACCOUNTS[3],
    ],
    transactions: [
      t('1', '2026-10-02', W, 'Workspace Tools Inc', -105, 'AED', 'B', { note: 'Workspace subscription' }),
      t('2', '2026-10-02', U, 'Supplier One Ltd', -2400, 'USD', 'B', { note: 'Supplier payment', txFee: 18 }),
      t('3', '2026-10-02', U, 'Supplier Two Ltd', -3100, 'USD', 'B', { note: 'Supplier payment', txFee: 18 }),
      t('4', '2026-10-01', C, 'Optician', -80, 'EUR', 'P', { chargedAed: -342.4 }),
      t('5', '2026-10-01', W, 'Accounting Office', -9000, 'AED', 'B', { note: 'Bookkeeping' }),
      t('6', '2026-10-01', C, 'Online Shop', -110, 'EUR', 'U', { chargedAed: -470.8, fxFee: 9, note: 'Order' }),
      t('7', '2026-09-30', W, 'AI Assistant', -80, 'AED', 'B', { note: 'Subscription' }),
      t('8', '2026-09-29', W, 'Tax Authority', -19000, 'AED', 'B', { note: 'Tax 2025' }),
      t('9', '2026-09-29', C, 'Online Shop', -480, 'AED', 'U'),
      t('10', '2026-09-29', C, 'Cash Machine', -1600, 'EUR', 'P', { chargedAed: -6848, fxFee: 150, note: 'Cash' }),
      t('11', '2026-09-28', W, 'Customer A', 2000, 'AED', 'B', { note: 'Invoice 1001' }),
      t('12', '2026-09-28', W, 'Employee', -5000, 'AED', 'B', { note: 'Salary September 2026' }),
      t('13', '2026-09-28', C, 'Supermarket', -13, 'EUR', 'P', { chargedAed: -55.64, fxFee: 1 }),
      t('14', '2026-09-24', C, 'Beverage Delivery', -44, 'EUR', 'P', { chargedAed: -188.32, fxFee: 4 }),
      t('15', '2026-09-22', C, 'Supermarket', -42, 'EUR', 'P', { chargedAed: -179.76, fxFee: 4 }),
      t('16', '2026-08-28', W, 'Employee', -5000, 'AED', 'B', { note: 'Salary August 2026' }),
      t('17', '2026-08-14', U, 'Supplier One Ltd', -4100, 'USD', 'B', { txFee: 18 }),
      t('18', '2026-08-09', C, 'Supermarket', -63, 'EUR', 'P', { chargedAed: -269.64, fxFee: 5 }),
      t('19', '2026-07-30', W, 'Accounting Office', -9000, 'AED', 'B'),
      t('20', '2026-07-12', C, 'Airline', -600, 'EUR', 'B', { chargedAed: -2568, fxFee: 50 }),
    ],
    statements: [],
    rules: [],
    settings: DEFAULT_SETTINGS,
    deleted: {},
  };
}

export const emptyData = (): Data => ({
  version: 1, accounts: DEFAULT_ACCOUNTS.map(a => ({ ...a })), transactions: [], statements: [], rules: [], settings: DEFAULT_SETTINGS, deleted: {},
});
