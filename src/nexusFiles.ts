// Files handed to NEXUS-01 with a question. They are read in the browser: a document becomes text, a photo
// (and a scanned PDF without text) becomes a picture that is made smaller first. Nothing is stored in the app's data.
import { pdfLines } from './importers';

export interface Attachment {
  id: string;
  name: string;
  /** Text read from a document. */
  text?: string;
  /** Pictures as data URLs: the photo itself, or the first pages of a scan. */
  images?: string[];
  /** What was done with the file, shown next to its name. */
  note: string;
}

const MAX_TEXT = 40000;
const MAX_SIDE = 1600;
const SCAN_PAGES = 3;
export const DOC_TYPES = '.pdf,.xlsx,.xls,.csv,.txt,.md,.json';

const cut = (s: string) => (s.length > MAX_TEXT ? { text: s.slice(0, MAX_TEXT), cut: true } : { text: s, cut: false });
const jpeg = (c: HTMLCanvasElement) => c.toDataURL('image/jpeg', 0.85);

async function shrink(file: File): Promise<string> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return jpeg(c);
}

/** The first pages of a PDF as pictures, for a scan that carries no text. */
async function scanPages(file: File): Promise<string[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfjs: any = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const out: string[] = [];
  for (let n = 1; n <= Math.min(doc.numPages, SCAN_PAGES); n++) {
    const page = await doc.getPage(n);
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: Math.min(2, MAX_SIDE / Math.max(base.width, base.height)) });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    await page.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise;
    out.push(jpeg(c));
  }
  return out;
}

export async function readAttachment(file: File): Promise<Attachment> {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const name = file.name || 'photo.jpg';
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (file.type.startsWith('image/')) return { id, name, images: [await shrink(file)], note: 'photo' };
  if (ext === 'pdf') {
    const lines = await pdfLines(file);
    const joined = lines.join('\n').trim();
    if (joined.length < 40) {
      const images = await scanPages(file);
      return { id, name, images, note: `scan · ${images.length} ${images.length === 1 ? 'page' : 'pages'} as pictures` };
    }
    const t = cut(joined);
    return { id, name, text: t.text, note: t.cut ? 'text · cut to the first part' : 'text' };
  }
  if (ext === 'xlsx' || ext === 'xls') {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const XLSX: any = await import('xlsx');
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
    const t = cut((wb.SheetNames as string[]).map(s => `# Sheet ${s}\n${XLSX.utils.sheet_to_csv(wb.Sheets[s], { blankrows: false })}`).join('\n\n'));
    return { id, name, text: t.text, note: t.cut ? 'table · cut to the first part' : 'table' };
  }
  if (['csv', 'txt', 'md', 'json'].includes(ext) || file.type.startsWith('text/')) {
    const t = cut(await file.text());
    return { id, name, text: t.text, note: t.cut ? 'text · cut to the first part' : 'text' };
  }
  throw new Error(`${name} cannot be read here. Use a PDF, a table (xlsx, csv), a text file or a photo.`);
}
