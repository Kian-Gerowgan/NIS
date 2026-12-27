export type TxType = 'B' | 'P' | 'U';
export type Currency = 'AED' | 'USD' | 'EUR' | 'GBP' | 'CNY' | 'RUB';
export const CURRENCIES: Currency[] = ['AED', 'USD', 'EUR', 'GBP', 'CNY', 'RUB'];
/** What one unit is worth in AED until the owner sets his own rate in Settings. */
export const DEFAULT_RATES: Record<Currency, number> = { AED: 1, USD: 3.6725, EUR: 4.28, GBP: 4.9, CNY: 0.51, RUB: 0.043 };
/** The rate of a currency to AED: the owner's, or the starting value when data saved before the currency existed has none. */
export const rateOf = (rates: Partial<Record<Currency, number>> | undefined, c: Currency): number => rates?.[c] || DEFAULT_RATES[c] || 1;

export interface Account {
  id: string;
  name: string;
  currency: Currency;
  kind: 'bank' | 'card';
  /** Bank name, e.g. Wio, NBD, UBL (accounts from before this field: taken from the name). */
  bank?: string;
  /** Account number or IBAN, used to recognise the account in statements. */
  number?: string;
  /** Balance in the account currency, as of `balanceDate` (taken from the latest statement or typed in). */
  balance?: number;
  balanceDate?: string;
  /** Type new imported transactions get when no rule matches. Bank accounts: business; the card: to review. */
  defaultType: TxType;
  /** Closed account (e.g. the old Wio accounts): kept for its transactions, left out of the balances. */
  closed?: boolean;
  /** For a card: the bank account it draws from (shown as a hint). */
  fundingAccountId?: string;
}

export interface Tx {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  accountId: string;
  counterparty: string;
  note?: string;
  pi?: string;
  /** Signed amount in the original currency: negative = out, positive = in. */
  amount: number;
  currency: Currency;
  /** For card payments in a foreign currency: what the bank actually took in AED (signed like `amount`). */
  chargedAed?: number;
  /** Fees in AED, always positive. */
  txFee?: number;
  fxFee?: number;
  /** A fee charged in the account's own currency (e.g. the Swift fee on the USD account), as on the statement. */
  feeNative?: number;
  /** Bank reference number from the statement (used to skip duplicates). */
  ref?: string;
  /** Money moved between your own accounts (e.g. "USD to AED"): neither business nor private spending. */
  internal?: boolean;
  /** Marked internal because the counterparty is one of your own accounts (Settings › Own accounts). */
  ownTransfer?: boolean;
  type: TxType;
  /** Who set the type: account default, an "Always" rule, the Excel list, learned from earlier choices, or by hand (hand always wins). */
  typeBy?: 'auto' | 'rule' | 'excel' | 'learned' | 'manual';
  /** Excel row this transaction was matched with. */
  refId?: string;
  statementId?: string;
  source: 'manual' | 'import' | 'excel' | 'demo';
}

export interface Statement {
  id: string;
  name: string;
  accountId?: string;
  importedAt: string;
  count: number;
  driveFileId?: string;
  /** The statement file in your own Google Drive folder it was fetched from. */
  sourceFileId?: string;
  bank?: string;
}

/** One row of the old Excel ledger. Not a transaction: only used to tell whether a statement
 *  transaction was business (the company's columns) or private (the other columns), plus its PI # and comment. */
export interface RefEntry {
  id: string;
  date: string;
  subject: string;
  pi?: string;
  note?: string;
  /** Signed, as in the Excel. */
  amount: number;
  currency: Currency;
  fee?: number;
  type: 'B' | 'P';
}

/* ---------- Earnings & settlement ---------- */

/** How the owner's share of a deal is calculated. */
export type CalcMethod = 'margin' | 'savings' | 'percent' | 'fixed';

/** A business line the owner earns from (one customer or product line). */
export interface Project {
  id: string; name: string; note?: string; archived?: boolean;
  /** Position under Earnings (lowest first); projects without one keep their list order. */
  order?: number;
  /** Subpages of the project, e.g. Customer A › Shipments, Spare Parts, Other trades. */
  sections?: ProjectSection[];
  /** A running account with one customer instead of single deals: deposits, invoices issued, supplier invoices. */
  account?: TradeAccount;
  /** orders: the project page itself lists orders (invoices to the customer against supplier invoices), without subpages. */
  layout?: 'orders';
}
export interface ProjectSection {
  id: string; name: string;
  /** shipments: each deal is a shipment with products, logistics costs and supplier payments. */
  /** orders: each deal pairs the invoices to the customer with the supplier invoices; the margin is what Nexium earned. */
  kind?: 'shipments' | 'orders';
}

/** Money received from the customer (a wire, a deposit). fee = bank fee on it. */
export interface AcctDeposit { id: string; date: string; sender: string; info?: string; amount?: number; fee?: number; }
/** An invoice of Nexium to the customer. */
export interface AcctInvoice { id: string; number: string; date: string; net?: number; gross?: number; /** What arrived for this invoice and when; the gap to gross is what the banks kept. */ received?: number; receivedDate?: string; }
/** A supplier's invoice to Nexium for this customer. local = the amount in the invoice's own currency; gross = in the account currency. */
export interface AcctPurchase { id: string; supplier: string; number?: string; date: string; local?: number; localCur?: ShipCur; gross?: number; fee?: number; }
/** Commission per year = (invoices issued − supplier invoices − bank fees) × share, by invoice date. */
export interface TradeAccount { currency: Currency; share?: number; /** Who is invoiced, when that is not the project's own name. */ customer?: string; deposits: AcctDeposit[]; invoices: AcctInvoice[]; purchases: AcctPurchase[]; }

/** Currencies a shipment can be priced or paid in. */
export type ShipCur = 'USD' | 'CNY' | 'RUB' | 'EUR' | 'AED' | 'AUD';
export const SHIP_CURS: ShipCur[] = ['USD', 'CNY', 'RUB', 'EUR', 'AED', 'AUD'];

/** One product of a shipment. */
export interface ShipLine {
  id: string;
  product: string;
  supplier?: string;
  /** Order quantity in kg. */
  qty?: number;
  /** Negotiated CIF price per kg. */
  price?: number;
  priceCur: ShipCur;
  /** Landed cost per kg the customer paid before. */
  prev?: number;
  prevCur: ShipCur;
  /** Domestic logistics per kg in the deal currency, typed in. Empty: taken from the costs list. */
  logistics?: number;
  /** Invoiced: this line's saving counts as booked (in the settlement). */
  booked?: boolean;
}
/** A domestic logistics cost (customs, broker, rail, truck …), spread per kg over the products it applies to. */
export interface ShipCost {
  id: string;
  label: string;
  amount?: number;
  currency: ShipCur;
  /** Products it applies to; empty = all. */
  lineIds?: string[];
  /** Kilograms to divide by; empty = the quantity of the products it applies to. */
  perKg?: number;
}
export interface ShipPayment { id: string; date: string; label: string; amount?: number; currency: ShipCur; }
export interface Shipment {
  /** 1 unit of a currency in the deal currency, e.g. CNY 0.1465, RUB 0.0118. */
  rates: Partial<Record<ShipCur, number>>;
  ratesDate?: string;
  lines: ShipLine[];
  costs: ShipCost[];
  payments: ShipPayment[];
}

/** An invoice of Nexium to the customer, within an order. */
export interface OrderSale { id: string; customer: string; invoice?: string; amount?: number; received?: number; date?: string; currency: ShipCur; /** 1 unit in the deal currency, when different. */ rate?: number; }
/** A supplier's invoice to Nexium, within an order. */
export interface OrderPurchase { id: string; supplier: string; invoice?: string; date?: string; amount?: number; paid?: number; paidDate?: string; currency: ShipCur; rate?: number; }
/** A payment to a supplier that is not tied to one invoice (paying in instalments). */
export interface OrderPayment { id: string; date?: string; amount?: number; currency: ShipCur; rate?: number; }
export interface TradeOrder {
  sales: OrderSale[];
  purchases: OrderPurchase[];
  /** When filled, these are what was paid to the suppliers (instead of "paid" per invoice). */
  payments?: OrderPayment[];
  /** What your share % applies to: the margin (default) or the supplier invoices (e.g. 5 % of the purchase). */
  /** saving: your share of (order value at previous prices − supplier cost); the customer keeps partnerShare % of it. */
  basis?: 'margin' | 'cost' | 'saving';
  /** What the order would have cost the customer before (deal currency); only for basis saving. */
  reference?: number;
  /** The customer's own share of the saving, in percent. */
  partnerShare?: number;
}

/** One shipment / order / invoice of a project, with the owner's commission. */
export interface Deal {
  id: string;
  projectId: string;
  /** The project's subpage this deal belongs to (Project.sections). */
  sectionId?: string;
  title: string;
  date: string;
  currency: Currency;
  method: CalcMethod;
  /** margin: revenue · savings: previous cost · percent: base amount */
  a?: number;
  /** margin: costs · savings: new cost */
  b?: number;
  /** the owner's share in % (margin, savings, percent). */
  share?: number;
  /** fixed: the commission itself. */
  fixed?: number;
  /** Plus/minus correction, e.g. −939.13 for damaged goods. */
  adjust?: number;
  /** What Nexium earned on the deal in total (deal currency), before the owner's share. Empty: taken from
   *  revenue − costs (margin / savings) or, otherwise, the same as the owner's commission. */
  total?: number;
  invoices?: string;
  note?: string;
  /** A shipment: the commission comes from its products (savings × share + correction), not from a / b. */
  shipment?: Shipment;
  /** A trade order: the commission is your share of the margin (received from the customer − paid to suppliers). */
  order?: TradeOrder;
  /** booked = counted in the settlement with Nexium; open = expected, not counted yet. */
  status: 'open' | 'booked';
}

/** A fixed monthly fee paid straight to the private account (trustee / director fees, salary). Not part of the settlement. */
export interface IncomeSource {
  id: string;
  name: string;
  payer?: string;
  amount: number;
  currency: Currency;
  /** YYYY-MM */
  start: string;
  end?: string;
  /** month (YYYY-MM) → date received */
  received: Record<string, string>;
  note?: string;
}

/** A manual line in the settlement with Nexium: + Nexium owes the owner more, − the owner received / owes. */
export interface SettlementEntry { id: string; date: string; title: string; amount: number; currency: Currency; note?: string; }

/** Something still to be settled (paid on behalf of someone, to invoice …). */
export interface OpenItem { id: string; date?: string; title: string; amount: number; currency: Currency; note?: string; done?: boolean; }

/** An open invoice of Nexium: money still to come in (receivable) or still to pay (payable). */
export interface Invoice {
  id: string;
  kind: 'receivable' | 'payable';
  /** Customer or supplier. */
  party: string;
  /** Invoice / PI number. */
  invoice?: string;
  /** Always positive. */
  amount: number;
  currency: Currency;
  /** Due date (YYYY-MM-DD). */
  date: string;
  note?: string;
  /** Received / paid: no longer listed as open. */
  done?: boolean;
}

/** A payment made for someone else (a partner, a friend, another company) that is to come back. Kept by hand;
 *  it changes neither the company's revenue and costs nor the owner's earnings. */
export interface ThirdPartyPayment {
  id: string;
  /** For whom the payment was made. */
  forWhom: string;
  /** The company or person the money went to. */
  paidTo: string;
  amount: number;
  currency: Currency;
  /** Transfer date, YYYY-MM-DD. */
  date: string;
  settled?: boolean;
  /** When it came back, and how much (in the payment's currency); less than the amount means part settled. */
  settledDate?: string;
  settledAmount?: number;
  note?: string;
}

/** A lasting note of the assistant: a preference, a correction, who someone is. */
export interface NexusNote { id: string; /** YYYY-MM-DD */ date: string; text: string }

/** What a news entry is about: an existing project, new business, sourcing, or the company in general. */
export type NewsCat = 'project' | 'new' | 'sourcing' | 'company';
/** An entry of the News room: short news about the company. source is empty for entries written by hand. */
export interface NewsItem { id: string; /** YYYY-MM-DD */ date: string; cat: NewsCat; title: string; text: string; projectId?: string; link?: string; pinned?: boolean; source?: string }

/** A named set of company figures: what a chart or table on the page Ask NEXUS-01 is drawn from. */
export interface AskSet { id: string; title: string; unit: string; note?: string; labels: string[]; series: { name: string; values: number[] }[] }
/** A question for the meeting, with the kept answer and the figures its chart was drawn from on that day. */
export interface AskItem { id: string; q: string; answer?: string; /** ISO time of the answer */ at?: string; chart?: { as: 'bar' | 'line' | 'table'; set: AskSet } }

/** Something Nexium still has to pay that is not an invoice: a tax, a loan. No amount = not known yet. */
export interface Obligation { id: string; title: string; amount?: number; currency: Currency; /** YYYY-MM-DD */ due?: string; note?: string; done?: boolean; }

/** An important paper (licence, contract, ID): what it is, when it runs out, and where the file lies. The file itself stays in your own Drive. */
export interface DocRecord {
  id: string;
  name: string;
  /** Free heading the list is grouped by, e.g. Company. */
  group: string;
  kind?: string;
  number?: string;
  /** YYYY-MM-DD */
  issued?: string;
  /** YYYY-MM-DD; none = does not expire. */
  expires?: string;
  /** Days before expiry from which it is flagged. Default 60. */
  remindDays?: number;
  /** Link to the file. */
  url?: string;
  /** The agreement this is the contract of. */
  agreementId?: string;
  note?: string;
}

/** A transfer made by hand under an agreement (from an account the app does not read), filed under a month. */
export interface AgreementTransfer { id: string; /** YYYY-MM */ month: string; date: string; amount: number; note?: string }
/** A recurring arrangement that runs without invoices: a monthly fee, or a monthly transfer of which only a part is kept. */
export interface Agreement {
  id: string;
  title: string;
  /** Who it is with. */
  party?: string;
  /** expense: a business payment each month. split: a monthly payment of which `keep` stays as income and the rest
   *  is passed on under a private agreement; that rest is recorded only and counts in no total. */
  kind: 'expense' | 'split';
  /** Per month, always positive. */
  amount: number;
  currency: Currency;
  /** YYYY-MM */
  start: string;
  end?: string;
  /** Text the counterparty carries on the bank statement; payments are found by it and the amount. */
  match?: string;
  /** Link to the contract (the file stays in your own Drive). */
  contractUrl?: string;
  /** split: what you keep each month, in the agreement's currency. */
  keep?: number;
  /** split: what the rest is, e.g. a repayment. */
  restLabel?: string;
  /** Bank payment id → the month (YYYY-MM) it was for, where that is not the month it was made in. */
  paidFor?: Record<string, string>;
  /** split: the transfers of the rest, entered by hand. */
  transfers?: AgreementTransfer[];
  note?: string;
}

/** "Remember for future": counterparty (normalised) → type. */
export interface Rule { id: string; match: string; label: string; type: 'B' | 'P'; }

export interface Settings {
  /** AED per unit of each currency, used for totals. USD is pegged. */
  rates: Record<Currency, number>;
  ratesDate: string;
  /** Month (YYYY-MM) → what actually arrived of the fixed income in AED, entered by hand; it replaces the conversion. */
  transferred?: Record<string, number>;
  /** Currency of the settlement with Nexium and of the overview totals. */
  settleCurrency?: Currency;
  /** Google Drive folders the "Fetch statements" button reads. */
  statementFolders?: StatementFolder[];
  /** Drive files checked by "Fetch statements" that had nothing new (not looked at again). */
  seenFiles?: string[];
  /** The set of statement readers seenFiles was built with; after a new reader the list starts again. */
  readers?: number;
  /** Google Drive folders the "Fetch invoices" button reads; subfolders are included. */
  invoiceFolders?: InvoiceFolder[];
  /** Drive files set aside in "Fetch invoices" (not an invoice, or not wanted): not proposed again. */
  seenInvoiceFiles?: string[];
  /** Invoices read from files by "Fetch data" that wait in Review until they are added or set aside. */
  invoiceInbox?: InvoiceProposal[];
  /** Review › Entries to fix: lines marked "It is right" (invoice id and kind of problem), not shown again. */
  checkedInvoices?: string[];
  /** Names of your own accounts / group companies (e.g. "My Company LLC"): transfers to or from them are
   *  moves between your own accounts, not business or private spending. */
  ownAccounts?: string[];
}

/** An invoice as read from a file in a Drive folder: a proposal, not in the invoice list before it is confirmed. */
export interface InvoiceProposal {
  /** Drive id of the file the proposal was read from. */
  id: string;
  /** All files of this invoice (the same invoice as Excel and as PDF, say). */
  fileIds: string[];
  fileName: string;
  folder: string;
  side: InvoiceRecord['side'];
  party: string;
  number: string;
  date: string;
  currency: Currency;
  gross: string;
  /** What could be read from the file itself. */
  read: ('date' | 'total' | 'currency')[];
  /** A proforma: listed, but left out of every total. */
  proforma: boolean;
  /** An invoice in the app that looks like the same one (same amount and name or date). */
  likely?: string;
  /** Why nothing was read, when that is the case. */
  problem?: string;
  cancelled: boolean;
}

/** A Drive folder with invoice files: outgoing invoices (debitor) or suppliers' invoices (creditor). */
export interface InvoiceFolder {
  id: string;
  side: 'debitor' | 'creditor';
  path: string;
  /** Drive folder id, found from the path on the first fetch. */
  folderId?: string;
  /** Names of subfolders that are not read, separated by commas (e.g. papers that are no invoices). */
  skip?: string;
}

export interface StatementFolder {
  id: string;
  bank: string;
  /** Path in Google Drive, e.g. My Drive/Finances/Bank Statements_WIO */
  path: string;
  /** Drive folder id, found from the path on the first fetch. */
  folderId?: string;
}

export interface Data {
  version: 1;
  accounts: Account[];
  transactions: Tx[];
  statements: Statement[];
  rules: Rule[];
  /** The Excel ledger, kept as a reference list for business/private. */
  reference?: RefEntry[];
  projects?: Project[];
  deals?: Deal[];
  incomeSources?: IncomeSource[];
  settlementEntries?: SettlementEntry[];
  openItems?: OpenItem[];
  /** Every invoice issued and received, with what was paid and when. */
  invoiceBook?: InvoiceRecord[];
  /** Yearly budgets, entered from the budget documents. */
  budgets?: Budget[];
  /** Recurring arrangements without invoices (fees, transfers with a private part). */
  agreements?: Agreement[];
  /** Important papers with their expiry dates. */
  documents?: DocRecord[];
  /** Nexium's open receivables and payables. */
  invoices?: Invoice[];
  /** What Nexium still owes apart from invoices (taxes, loans), entered by hand. */
  obligations?: Obligation[];
  /** Questions for the page Ask NEXUS-01, with their kept answers. */
  asks?: AskItem[];
  /** Entries of the News room. */
  news?: NewsItem[];
  /** What NEXUS-01 was told to keep in mind, across conversations and devices. */
  nexusNotes?: NexusNote[];
  /** Payments made for others (page "Third parties"). */
  thirdParty?: ThirdPartyPayment[];
  settings: Settings;
  /** Tombstones: id → date deleted, so a device with an old copy can't bring deleted items back. */
  deleted: Record<string, string>;
  /** True while the built-in demo data is shown. */
  sample?: boolean;
}

/** One project (or the pipeline) in a yearly budget. Amounts in the budget's currency. */
export interface BudgetProject {
  id: string;
  name: string;
  revenue: number;
  /** Gross profit / margin. */
  gp: number;
  /** Expected result of the year before, as reviewed in this budget. */
  prevRevenue?: number;
  prevGp?: number;
  /** Parts of the line shown underneath: a one-off deal, or the opportunities of the pipeline. */
  parts?: { name: string; revenue: number; gp: number; note?: string; oneOff?: boolean; /** Quarter (1 to 4) a one-off deal is planned in. */ quarter?: number }[];
  /** Names (comma-separated) under which the project appears in invoices and under Earnings, where they differ from its name here. */
  match?: string;
}
export interface BudgetCost { id: string; name: string; group: string; amount: number; note?: string }
/** What the budget plans for you privately. No amount = not set yet. */
export interface BudgetIncome { id: string; name: string; amount?: number; note?: string }
export interface Budget {
  id: string;
  /** YYYY */
  year: string;
  title: string;
  currency: Currency;
  /** Name of the budget document in your Budgets folder. */
  file?: string;
  note?: string;
  projects: BudgetProject[];
  costs: BudgetCost[];
  income: BudgetIncome[];
  /** Plan per quarter (Q1 to Q4), where the budget gives one. */
  quarters?: { revenue: number[]; gp: number[]; costs: number[]; commissions?: number[]; tax?: number[] };
  /** Plan per month (Jan to Dec), where the budget gives one; takes the place of the quarters. */
  months?: { revenue?: number[]; gp?: number[]; costs?: number[] };
  /** Cost line → payees (comma-separated text found in the bank statements) whose payments are that line's actual costs. */
  costMatch?: Record<string, string>;
  /** Below EBITDA, per year, as positive amounts: commissions under the agreements, and corporate tax. */
  commissions?: number;
  tax?: number;
}

/** One payment towards an invoice, in the invoice's currency. */
export interface InvoicePayment { id: string; date?: string; amount: number; note?: string }
/** An invoice of Nexium to a customer (debitor) or of a supplier to Nexium (creditor). */
export interface InvoiceRecord {
  id: string;
  side: 'debitor' | 'creditor';
  party: string;
  customerNo?: string;
  country?: string;
  /** Invoice date (YYYY-MM-DD). */
  date: string;
  number: string;
  currency: Currency;
  net?: number;
  /** What is due; negative for a refund or credit. */
  gross: number;
  /** What was paid in total, when there are no single payments. */
  paid?: number;
  paidDate?: string;
  /** Single payments; when filled, their sum is what was paid. */
  payments?: InvoicePayment[];
  comment?: string;
  /** Never became an order: listed, but left out of every total. */
  cancelled?: boolean;
  /** A proforma that was invoiced again later: listed, but left out of every total, so nothing counts twice. */
  proforma?: boolean;
  /** Drive file the invoice was fetched from. */
  sourceFileId?: string;
}
