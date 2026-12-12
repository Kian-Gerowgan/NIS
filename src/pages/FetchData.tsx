// "Fetch data": one window for everything the app reads from your Google Drive folders. Statements and
// invoices are looked up together; each list is checked and confirmed on its own, nothing is taken over before.
import { Modal } from '../ui';
import { FetchPanel } from './FetchPanel';
import { InvoiceFetchPanel } from './InvoiceFetchPanel';
import type { Page } from '../App';

export function FetchData({ go, onClose, tick, error }: { go: (p: Page) => void; onClose: () => void; /** Changes when a fetch should start. */ tick: number; error?: string }) {
  const leave = (p: Page) => { onClose(); go(p); };
  return (
    <Modal title="Fetch data from Google Drive" onClose={onClose} wide>
      <div className="flex flex-col gap-4">
        <p className="m-0 text-[13px] text-note">Looks in your statement and invoice folders for files that are not in the app yet. The app only reads there. You check each list, then import or add.</p>
        {error && <div className="text-[13px] text-danger" role="alert">{error}</div>}
        <FetchPanel go={leave} auto={tick} />
        <InvoiceFetchPanel go={leave} auto={tick} />
      </div>
    </Modal>
  );
}
