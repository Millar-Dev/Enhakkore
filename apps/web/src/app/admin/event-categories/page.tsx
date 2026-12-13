'use client';

import { useState } from 'react';
import { AdminShell, Panel, btn } from '@/components/admin/AdminShell';
import { ImagePick } from '@/components/admin/ImagePick';
import { askConfirm } from '@/components/ui/AskSheet';
import { Select } from '@/components/ui/Select';
import { ApiError, api } from '@/lib/api';
import { useApi } from '@/lib/useApi';

interface Cat { id: string; kind: string; name: string; slug: string; description: string | null; icon: string | null; coverImage: string | null; parentId: string | null; sortOrder: number; status: string; visible: boolean; events: number }
interface Main extends Cat { children: Cat[] }
interface Data { categories: Main[]; tags: Cat[] }
type Draft = { id?: string; kind: 'EVENT' | 'EVENT_TAG'; parentId?: string | null; name: string; description: string; icon: string; coverImage: string; visible: boolean; active: boolean };

const STATUS: Record<string, [string, string]> = { PUBLISHED: ['Active', 'bg-[#eaf5ef] text-[#1a6340]'], DRAFT: ['Switched off', 'bg-[#fbf6ec] text-[#6b4f24]'], ARCHIVED: ['Archived', 'bg-[#f4efe6] text-[#5d6474]'] };

/**
 * Event categories, subcategories and tags. Switched-off ones cannot be
 * chosen for new events; events that already have them keep them. A category
 * that events use is moved or archived, never deleted with events on it.
 */
export default function EventCategoriesPage() {
  const [q, setQ] = useState('');
  const { data, reload, error } = useApi<Data>(`/cc/event-categories${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<{ cat: Cat; to: string } | null>(null);

  const fail = (e: unknown) => setMsg(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
  const edit = (cat: Cat) => setDraft({ id: cat.id, kind: cat.kind as Draft['kind'], parentId: cat.parentId, name: cat.name, description: cat.description ?? '', icon: cat.icon ?? '', coverImage: cat.coverImage ?? '', visible: cat.visible, active: cat.status === 'PUBLISHED' });
  const fresh = (kind: Draft['kind'], parentId: string | null = null) => setDraft({ kind, parentId, name: '', description: '', icon: '', coverImage: '', visible: true, active: true });

  async function save() {
    if (!draft) return;
    setBusy(true); setMsg(null);
    try {
      const body = { name: draft.name, description: draft.description, icon: draft.icon, coverImage: draft.coverImage, visible: draft.visible, active: draft.active };
      if (draft.id) await api.patch(`/cc/event-categories/${draft.id}`, { ...body, parentId: draft.parentId });
      else await api.post('/cc/event-categories', { ...body, kind: draft.kind, parentId: draft.parentId });
      setDraft(null);
      await reload();
    } catch (e) { fail(e); } finally { setBusy(false); }
  }

  async function patch(cat: Cat, body: Record<string, unknown>) {
    setMsg(null);
    try { await api.patch(`/cc/event-categories/${cat.id}`, body); await reload(); } catch (e) { fail(e); }
  }

  async function move(list: Cat[], index: number, dir: -1 | 1) {
    const next = [...list];
    const [item] = next.splice(index, 1);
    next.splice(index + dir, 0, item!);
    try { await api.post('/cc/event-categories/reorder', { ids: next.map((c) => c.id) }); await reload(); } catch (e) { fail(e); }
  }

  async function remove(cat: Cat, to?: string) {
    setMsg(null);
    if (!to && !(await askConfirm(`Delete “${cat.name}”? This cannot be undone.`))) return;
    try {
      await api.delete(`/cc/event-categories/${cat.id}${to ? `?reassignTo=${encodeURIComponent(to)}` : ''}`);
      setRemoving(null);
      await reload();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && cat.kind === 'EVENT' && e.code === 'in_use') setRemoving({ cat, to: '' });
      else fail(e);
    }
  }

  async function archive(cat: Cat) {
    if (!(await askConfirm(`Archive “${cat.name}”? It can no longer be chosen; events that have it keep it.`))) return;
    try { await api.delete(`/cc/event-categories/${cat.id}?archive=1`); setRemoving(null); await reload(); } catch (e) { fail(e); }
  }

  const mains = data?.categories ?? [];
  const targets = removing ? (removing.cat.parentId ? mains.find((m) => m.id === removing.cat.parentId)?.children ?? [] : mains).filter((c) => c.id !== removing.cat.id && c.status === 'PUBLISHED') : [];

  const Row = ({ cat, list, index, depth }: { cat: Cat; list: Cat[]; index: number; depth: number }) => {
    const [label, tone] = STATUS[cat.status] ?? [cat.status, 'bg-[#f4efe6]'];
    return (
      <div className={`flex flex-wrap items-center gap-2 border-b border-[#eee] py-2.5 ${depth ? 'pl-6' : ''}`} data-testid="event-category" data-name={cat.name}>
        <span className="w-6 text-center text-lg">{cat.icon ?? (depth ? '·' : '📅')}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-[#0b0e16]">{cat.name}</p>
          <p className="text-xs text-[#5d6474]">{cat.events} {cat.events === 1 ? 'listing' : 'listings'}{!cat.visible ? ' · hidden from Explore' : ''}</p>
        </div>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${tone}`}>{label}</span>
        <div className="flex flex-wrap gap-1">
          <button type="button" aria-label="Move up" disabled={index === 0} onClick={() => move(list, index, -1)} className={btn.small}>↑</button>
          <button type="button" aria-label="Move down" disabled={index === list.length - 1} onClick={() => move(list, index, 1)} className={btn.small}>↓</button>
          <button type="button" onClick={() => edit(cat)} className={btn.small}>Edit</button>
          {cat.status === 'ARCHIVED'
            ? <button type="button" onClick={() => patch(cat, { archived: false })} className={btn.small}>Restore</button>
            : <button type="button" onClick={() => patch(cat, { active: cat.status !== 'PUBLISHED' })} className={btn.small}>{cat.status === 'PUBLISHED' ? 'Switch off' : 'Switch on'}</button>}
          <button type="button" onClick={() => patch(cat, { visible: !cat.visible })} className={btn.small}>{cat.visible ? 'Hide' : 'Show'}</button>
          {cat.status !== 'ARCHIVED' && <button type="button" onClick={() => archive(cat)} className={btn.small}>Archive</button>}
          <button type="button" onClick={() => remove(cat)} className={btn.smallDanger}>Delete</button>
        </div>
      </div>
    );
  };

  return (
    <AdminShell title="Event categories" permission="catalogue.view" actions={<button type="button" className={btn.primary} onClick={() => fresh('EVENT')}>Add category</button>}>
      <p className="mb-3 text-sm text-[#5d6474]">Every event has one main category, an optional subcategory and optional tags. A switched-off category cannot be chosen for new events; events that already use it keep it.</p>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search categories, subcategories and tags" className="field mb-4 w-full" aria-label="Search categories" />
      {msg && <p role="alert" className="mb-3 rounded-xl bg-[#fdf0ee] px-3 py-2 text-sm text-[#b42318]">{msg}</p>}
      {error && <p role="alert" className="mb-3 text-sm text-[#b42318]">{error}</p>}

      {draft && (
        <Panel title={draft.id ? `Edit “${draft.name}”` : draft.kind === 'EVENT_TAG' ? 'New tag' : draft.parentId ? `New subcategory of “${mains.find((m) => m.id === draft.parentId)?.name}”` : 'New main category'} className="mb-4">
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-sm font-semibold">Name<input className="field mt-1 w-full" value={draft.name} maxLength={80} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
            {draft.kind === 'EVENT' && <label className="text-sm font-semibold">Icon (emoji)<input className="field mt-1 w-full" value={draft.icon} maxLength={8} onChange={(e) => setDraft({ ...draft, icon: e.target.value })} /></label>}
            {draft.kind === 'EVENT' && draft.id && draft.parentId && (
              <label className="text-sm font-semibold">Main category
                <Select className="field mt-1 w-full" value={draft.parentId} onChange={(e) => setDraft({ ...draft, parentId: e.target.value })}>
                  {mains.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </Select>
              </label>
            )}
            {draft.kind === 'EVENT' && <label className="text-sm font-semibold md:col-span-2">Description<textarea className="field mt-1 min-h-20 w-full" value={draft.description} maxLength={500} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></label>}
            {draft.kind === 'EVENT' && !draft.parentId && <div className="md:col-span-2"><ImagePick label="Cover image (optional)" value={draft.coverImage} onChange={(url) => setDraft({ ...draft, coverImage: url })} /></div>}
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} /> Active — can be chosen for new events</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.visible} onChange={(e) => setDraft({ ...draft, visible: e.target.checked })} /> Visible in Explore</label>
          </div>
          <div className="mt-4 flex gap-2">
            <button type="button" className={btn.primary} disabled={busy || draft.name.trim().length < 2} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
            <button type="button" className={btn.secondary} onClick={() => setDraft(null)}>Cancel</button>
          </div>
        </Panel>
      )}

      {removing && (
        <Panel title={`“${removing.cat.name}” is in use`} className="mb-4">
          <p className="text-sm text-[#555]">{removing.cat.events} listing(s) use it. Move them to another {removing.cat.parentId ? 'subcategory of the same category' : 'main category'} and then delete it, or archive it so they keep it.</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Select className="field min-w-56" value={removing.to} onChange={(e) => setRemoving({ ...removing, to: e.target.value })} aria-label="Move listings to">
              <option value="">Move them to…</option>
              {targets.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
            <button type="button" className={btn.primary} disabled={!removing.to} onClick={() => remove(removing.cat, removing.to)}>Move and delete</button>
            <button type="button" className={btn.secondary} onClick={() => archive(removing.cat)}>Archive instead</button>
            <button type="button" className={btn.secondary} onClick={() => setRemoving(null)}>Cancel</button>
          </div>
        </Panel>
      )}

      <Panel title="Categories">
        {!data && <p className="text-sm text-[#5d6474]">Loading…</p>}
        {data && !mains.length && <p className="text-sm text-[#5d6474]">{q ? 'Nothing matches.' : 'No event categories yet.'}</p>}
        {mains.map((main, index) => (
          <div key={main.id}>
            <Row cat={main} list={mains} index={index} depth={0} />
            <div className="flex gap-2 py-1.5 pl-6">
              <button type="button" className="text-xs font-semibold text-[#8a6630]" onClick={() => setOpen({ ...open, [main.id]: !open[main.id] })}>{open[main.id] || q ? 'Hide' : 'Show'} {main.children.length} subcategories</button>
              <button type="button" className="text-xs font-semibold text-[#0b0e16] underline" onClick={() => fresh('EVENT', main.id)}>Add subcategory</button>
            </div>
            {(open[main.id] || q) && main.children.map((child, ci) => <Row key={child.id} cat={child} list={main.children} index={ci} depth={1} />)}
          </div>
        ))}
      </Panel>

      <Panel title="Event tags" className="mt-4" actions={<button type="button" className={btn.secondary} onClick={() => fresh('EVENT_TAG')}>Add tag</button>}>
        <p className="mb-2 text-xs text-[#5d6474]">Optional labels an event can carry several of (for example “Free entry”, “Family friendly”). Renaming a tag renames it on every event.</p>
        {data && !data.tags.length && <p className="text-sm text-[#5d6474]">No tags yet.</p>}
        {data?.tags.map((tag, index) => <Row key={tag.id} cat={tag} list={data.tags} index={index} depth={0} />)}
      </Panel>
    </AdminShell>
  );
}


