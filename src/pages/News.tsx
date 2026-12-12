// News room: what is new at the company, newest first and month by month. An entry is short on purpose:
// a headline and two or three sentences, so the list can be walked through in a call. Entries are written
// by hand for now; "source" is where an entry from another place (Notion, the assistant) will say so.
// Only the company belongs here.
import { useState } from 'react';
import { useStore } from '../store';
import { orderedProjects } from '../finance';
import type { NewsCat, NewsItem } from '../types';
import { Icon, Modal, ask } from '../ui';
import { monthLabel, today, uid } from '../util';

export const NEWS_CATS: { v: NewsCat; label: string; one: string; tag: string }[] = [
  { v: 'project', label: 'Projects', one: 'Project', tag: 'bg-nfi/15 text-nfi' },
  { v: 'new', label: 'New business', one: 'New business', tag: 'bg-biz/25 text-biz-text' },
  { v: 'sourcing', label: 'Sourcing', one: 'Sourcing', tag: 'bg-priv/25 text-priv-strong' },
  { v: 'company', label: 'Company', one: 'Company', tag: 'bg-white/10 text-soft' },
];
const catOf = (v: NewsCat) => NEWS_CATS.find(c => c.v === v) || NEWS_CATS[3];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SOURCE: Record<string, string> = { notion: 'from Notion', assistant: 'from NEXUS-01' };

/** Pinned entries first, then the newest. */
export const sortNews = (xs: NewsItem[]) => [...xs].sort((a, b) => (a.pinned === b.pinned ? (a.date < b.date ? 1 : a.date > b.date ? -1 : 0) : a.pinned ? -1 : 1));

/** One entry: the day, what it is about, the headline and the text. */
export function NewsEntry({ n, onEdit, compact }: { n: NewsItem; onEdit?: () => void; compact?: boolean }) {
  const { data } = useStore();
  const project = n.projectId ? (data.projects || []).find(p => p.id === n.projectId) : undefined;
  const c = catOf(n.cat);
  return (
    <article className={`grid grid-cols-[3.25rem_1fr] gap-x-4 ${compact ? 'py-3' : 'py-4'} border-t border-line2 first:border-0`}>
      <div className="text-[13px] text-note tnum leading-tight"><span className={`block ${compact ? 'text-base' : 'text-lg'} font-bold text-ink`}>{n.date.slice(8, 10)}</span>{MON[+n.date.slice(5, 7) - 1]}</div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
          <span className={`px-2 py-0.5 rounded font-semibold ${c.tag}`}>{c.one}</span>
          {project && <a href={`#earnings/${project.id}`} onClick={() => window.scrollTo(0, 0)} className="px-2 py-0.5 rounded bg-white/[.07] text-soft font-semibold no-underline hover:text-ink">{project.name}</a>}
          {n.pinned && <span className="text-warn font-semibold">● pinned for the next call</span>}
        </div>
        <h3 className={`m-0 mt-1.5 ${compact ? 'text-[15px]' : 'text-[17px]'} font-bold leading-snug`}>{n.title}</h3>
        {n.text && <p className={`m-0 mt-1 text-[14px] leading-relaxed text-ink/90 whitespace-pre-wrap max-w-[75ch] ${compact ? 'line-clamp-2' : ''}`}>{n.text}</p>}
        {!compact && <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-note">
          <span>{SOURCE[n.source || ''] || 'entered by hand'}</span>
          {n.link && /^https?:\/\//.test(n.link) && <a href={n.link} target="_blank" rel="noopener noreferrer" className="text-note underline underline-offset-2">Open link</a>}
          {onEdit && <button type="button" className="text-note underline underline-offset-2" onClick={onEdit}>Edit</button>}
        </div>}
      </div>
    </article>
  );
}

export function News() {
  const { data } = useStore();
  const [cat, setCat] = useState<NewsCat | ''>('');
  const [edit, setEdit] = useState<NewsItem | null | undefined>(undefined);
  const all = sortNews(data.news || []);
  const shown = all.filter(n => !cat || n.cat === cat);
  const pinned = shown.filter(n => n.pinned), rest = shown.filter(n => !n.pinned);
  const months = [...new Set(rest.map(n => n.date.slice(0, 7)))];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3 pb-5 border-b border-line">
        <div>
          <h1 className="m-0 text-2xl font-bold">News room</h1>
          <div className="text-soft mt-1">What is new at Nexium</div>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setEdit(null)}>{Icon.plus}Add news</button>
      </div>

      <div role="group" aria-label="Category" className="flex flex-wrap gap-1.5">
        {[{ v: '' as const, label: 'All' }, ...NEWS_CATS].map(c => (
          <button key={c.v || 'all'} type="button" aria-pressed={cat === c.v} onClick={() => setCat(c.v)}
            className={`h-8 px-3.5 rounded-full border text-[13px] font-semibold ${cat === c.v ? 'bg-white/10 border-edge text-ink' : 'border-line text-muted hover:text-ink'}`}>{c.label}</button>
        ))}
      </div>

      {shown.length === 0 && <div className="py-6 text-soft">{all.length ? 'Nothing in this category.' : 'No news yet.'}</div>}

      {pinned.length > 0 && <section>
        <h2 className="m-0 mb-1 text-xs font-semibold tracking-[.08em] uppercase text-warn">For the next call</h2>
        {pinned.map(n => <NewsEntry key={n.id} n={n} onEdit={() => setEdit(n)} />)}
      </section>}

      {months.map(mo => (
        <section key={mo}>
          <h2 className="m-0 mb-1 text-xs font-semibold tracking-[.08em] uppercase text-note">{monthLabel(mo)}</h2>
          {rest.filter(n => n.date.startsWith(mo)).map(n => <NewsEntry key={n.id} n={n} onEdit={() => setEdit(n)} />)}
        </section>
      ))}

      {edit !== undefined && <NewsEditor item={edit || undefined} onClose={() => setEdit(undefined)} />}
    </div>
  );
}

function NewsEditor({ item, onClose }: { item?: NewsItem; onClose: () => void }) {
  const { data, saveItem, deleteItems } = useStore();
  const [n, setN] = useState<NewsItem>(item || { id: uid('news'), date: today(), cat: 'project', title: '', text: '' });
  const save = () => {
    if (!n.title.trim() || !n.date) return;
    saveItem('news', { ...n, title: n.title.trim(), text: n.text.trim(), link: n.link?.trim() || undefined, projectId: n.projectId || undefined, pinned: n.pinned || undefined });
    onClose();
  };
  return (
    <Modal title={item ? 'Edit news' : 'Add news'} onClose={onClose}>
      <form className="grid grid-cols-2 gap-3" onSubmit={ev => { ev.preventDefault(); save(); }}>
        <label className="label">Date<input className="input" type="date" value={n.date} onChange={ev => setN({ ...n, date: ev.target.value })} required /></label>
        <label className="label">Category<select className="input" value={n.cat} onChange={ev => setN({ ...n, cat: ev.target.value as NewsCat })}>{NEWS_CATS.map(c => <option key={c.v} value={c.v}>{c.one}</option>)}</select></label>
        <label className="label col-span-2">Project · optional<select className="input" value={n.projectId || ''} onChange={ev => setN({ ...n, projectId: ev.target.value || undefined })}><option value="">No project</option>{orderedProjects(data).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="label col-span-2">Headline<input className="input" value={n.title} onChange={ev => setN({ ...n, title: ev.target.value })} required autoFocus /></label>
        <label className="label col-span-2">What happened · two or three sentences<textarea className="input !h-28 py-2 leading-relaxed resize-y" value={n.text} onChange={ev => setN({ ...n, text: ev.target.value })} /></label>
        <label className="label col-span-2">Link · optional<input className="input" type="url" inputMode="url" placeholder="https://" value={n.link || ''} onChange={ev => setN({ ...n, link: ev.target.value })} /></label>
        <label className="col-span-2 flex items-center gap-2 text-[13px] text-soft"><input type="checkbox" className="w-4 h-4" checked={!!n.pinned} onChange={ev => setN({ ...n, pinned: ev.target.checked })} />Pin for the next call</label>
        <div className="col-span-2 flex justify-between gap-2 pt-2">
          {item ? <button type="button" className="btn btn-ghost !text-danger" onClick={async () => { if (await ask('Delete this news entry?')) { deleteItems('news', [item.id]); onClose(); } }}>Delete</button> : <span />}
          <div className="flex gap-2"><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button type="submit" className="btn btn-primary">Save</button></div>
        </div>
      </form>
    </Modal>
  );
}
