'use client';

import { askConfirm } from '@/components/ui/AskSheet';
import { useState } from 'react';
import { AdminShell, Panel, StatusPill, btn } from '@/components/admin/AdminShell';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/useApi';
import { Select } from '@/components/ui/Select';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Staff and their roles. Only the owner can give access, change a role's
 * permissions or revoke access — the API enforces this as well.
 */
export default function StaffPage() {
  const { user } = useSession();
  const owner = user?.role === 'ADMIN';
  const staff = useApi<any[]>('/cc/people/staff');
  const roles = useApi<{ roles: any[]; modules: { key: string; label: string }[]; actions: { key: string; label: string }[] }>('/cc/people/roles');
  const [editing, setEditing] = useState<any | null>(null);
  const [invite, setInvite] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [share, setShare] = useState<{ name: string; email: string; link: string; hours: number; emailed?: boolean } | null>(null);

  const saveRole = async () => {
    try {
      if (editing.id) await api.patch(`/cc/people/roles/${editing.id}`, { name: editing.name, description: editing.description, permissions: editing.permissions, scope: editing.scope });
      else await api.post('/cc/people/roles', { name: editing.name, description: editing.description, permissions: editing.permissions, scope: editing.scope });
      setEditing(null);
      await roles.reload();
    } catch (caught) {
      setNotice(caught instanceof ApiError ? caught.message : 'Could not save the role.');
    }
  };
  const toggle = (permission: string) => setEditing((role: any) => ({ ...role, permissions: role.permissions.includes(permission) ? role.permissions.filter((item: string) => item !== permission) : [...role.permissions, permission] }));

  return (
    <AdminShell title="Staff & roles" permission="staff.view" actions={owner ? <button className={btn.gold} onClick={() => setInvite(true)}>+ Give someone access</button> : undefined}>
      {notice && <p className="mb-4 rounded-lg bg-[#fdf4e3] p-3 text-sm text-warning">{notice}</p>}
      {share && <ShareLink {...share} onClose={() => setShare(null)} />}
      {invite && (
        <Panel title="Give a team member access" className="mb-5">
          <form
            className="grid gap-3 sm:grid-cols-3"
            onSubmit={async (event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              try {
                const roleIds = form.getAll('roleIds').map(String);
                if (roleIds.length === 0) { setNotice('Choose at least one role.'); return; }
                const result = await api.post<any>('/cc/people/staff', { email: String(form.get('email')), name: String(form.get('name') ?? '') || undefined, roleIds });
                setInvite(false);
                if (result.invitationLink) setShare({ name: String(form.get('name') ?? '') || result.email, email: result.email, link: result.invitationLink, hours: 72, emailed: !!result.emailed });
                else setNotice(`${result.email} now has access.`);
                await staff.reload();
              } catch (caught) {
                setNotice(caught instanceof ApiError ? Object.values(caught.fields)[0] ?? caught.message : 'Could not give access.');
              }
            }}
          >
            <input name="email" type="email" required placeholder="Their email" className="field" />
            <input name="name" placeholder="Their name (for a new account)" className="field" />
            <fieldset className="sm:col-span-3"><legend className="text-sm font-semibold">Roles (one or more — permissions combine)</legend>
              <div className="mt-2 flex flex-wrap gap-2">{(roles.data?.roles ?? []).map((role) => <label key={role.id} className="flex min-h-10 items-center gap-2 rounded-full border border-line px-3 text-sm"><input type="checkbox" name="roleIds" value={role.id} /> {role.name}</label>)}</div>
            </fieldset>
            <p className="text-xs text-ink-muted sm:col-span-3">Team accounts are invitation-only. A new person gets a one-time link to choose their own password — no password is ever shown to you.</p>
            <div className="flex gap-2 sm:col-span-3"><button className={btn.primary}>Give access</button><button type="button" className={btn.secondary} onClick={() => setInvite(false)}>Cancel</button></div>
          </form>
        </Panel>
      )}
      <Panel title="Team" className="mb-5">
        <ul className="divide-y divide-line text-sm">
          {(staff.data ?? []).map((person) => (
            <li key={person.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div><p className="font-semibold">{person.name} <span className="text-xs font-normal text-ink-muted">{person.email}</span></p><p className="text-xs text-ink-muted">{person.role === 'ADMIN' ? 'Owner — every permission' : [person.adminRole?.name, ...(person.extraRoles ?? []).map((item: { role: { name: string } }) => item.role.name)].filter(Boolean).join(', ') || 'No role'} · {person.activeSessions} active session{person.activeSessions === 1 ? '' : 's'} · last sign-in {person.lastLoginAt ? new Date(person.lastLoginAt).toLocaleDateString('en-GB') : 'never'}</p></div>
              <div className="flex flex-wrap items-center gap-2">
                {person.status !== 'ACTIVE' && <StatusPill status={person.status} />}
                {owner && person.role === 'STAFF' && (
                  <>
                    <details className="relative">
                      <summary className="flex h-10 cursor-pointer items-center rounded-full border border-line px-3 text-xs font-semibold">Roles ▾</summary>
                      <div className="absolute right-0 z-10 mt-1 grid w-64 gap-1 rounded-xl border border-line bg-white p-3 shadow-lg">
                        {(roles.data?.roles ?? []).map((role) => {
                          const current = [person.adminRole?.id, ...(person.extraRoles ?? []).map((item: { role: { id: string } }) => item.role.id)].filter(Boolean) as string[];
                          const has = current.includes(role.id);
                          return (
                            <label key={role.id} className="flex items-center gap-2 text-xs">
                              <input type="checkbox" checked={has} onChange={async () => { const next = has ? current.filter((id) => id !== role.id) : [...current, role.id]; if (next.length === 0) { setNotice('Keep at least one role, or use Revoke access.'); return; } await api.patch(`/cc/people/staff/${person.id}`, { roleIds: next }); await staff.reload(); }} />
                              {role.name}
                            </label>
                          );
                        })}
                      </div>
                    </details>
                    <button className={btn.secondary} onClick={async () => { try { const result = await api.post<{ link: string }>(`/cc/people/people/${person.id}/password-link`); setShare({ name: person.name, email: person.email, link: result.link, hours: 24 }); } catch (caught) { setNotice(caught instanceof ApiError ? caught.message : 'Could not create a link.'); } }}>Password link</button>
                    <button className={btn.danger} onClick={async () => { if ((await askConfirm(`Revoke ${person.name}'s access to the control centre? They keep an ordinary member account.`))) { await api.patch(`/cc/people/staff/${person.id}`, { roleId: null }); await staff.reload(); } }}>Revoke access</button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title="Roles" actions={owner ? <button className={btn.secondary} onClick={() => setEditing({ name: '', description: '', permissions: [], scope: 'ALL' })}>+ New role</button> : undefined}>
        <ul className="grid gap-2 text-sm md:grid-cols-2">
          {(roles.data?.roles ?? []).map((role) => (
            <li key={role.id} className="rounded-xl border border-line p-3">
              <p className="font-semibold">{role.name} <span className="text-xs font-normal text-ink-muted">· {role._count.users} {role._count.users === 1 ? 'person' : 'people'}{role.scope === 'OWN' ? ' · own listings only' : ''}</span></p>
              <p className="text-xs text-ink-muted">{role.description}</p>
              {owner && (
                <div className="mt-2 flex gap-2">
                  <button className={btn.small} onClick={() => setEditing({ ...role })}>Edit permissions</button>
                  {role._count.users === 0 && <button className={btn.smallDanger} onClick={async () => { if ((await askConfirm(`Delete the role “${role.name}”?`))) { await api.delete(`/cc/people/roles/${role.id}?confirm=yes`); await roles.reload(); } }}>Delete</button>}
                </div>
              )}
            </li>
          ))}
        </ul>
      </Panel>

      {editing && roles.data && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 sm:items-center sm:p-4">
          <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-t-2xl bg-white p-5 sm:rounded-2xl">
            <p className="text-lg font-bold text-acacia-700">{editing.id ? `Edit “${editing.name}”` : 'New role'}</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <input className="field" placeholder="Role name" value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} />
              <Select className="field" value={editing.scope} onChange={(event) => setEditing({ ...editing, scope: event.target.value })}><option value="ALL">Sees everything in its sections</option><option value="OWN">Sees only listings assigned to them (partners)</option></Select>
              <input className="field sm:col-span-2" placeholder="What this role is for" value={editing.description ?? ''} onChange={(event) => setEditing({ ...editing, description: event.target.value })} />
            </div>
            <label className="mt-3 flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={editing.permissions.includes('*')} onChange={() => toggle('*')} /> Everything (super administrator)</label>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[560px] text-xs">
                <thead><tr><th className="py-2 text-left">Section</th>{roles.data.actions.map((action) => <th key={action.key}>{action.label}</th>)}</tr></thead>
                <tbody className="divide-y divide-line">
                  {roles.data.modules.map((module) => (
                    <tr key={module.key}>
                      <td className="py-2 pr-2">{module.label}</td>
                      {roles.data!.actions.map((action) => {
                        const key = `${module.key}.${action.key}`;
                        const all = editing.permissions.includes(`${module.key}.*`) || editing.permissions.includes('*');
                        return <td key={action.key} className="text-center"><input type="checkbox" disabled={all} checked={all || editing.permissions.includes(key)} onChange={() => toggle(key)} aria-label={`${module.label}: ${action.label}`} /></td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex gap-2"><button className={btn.primary} onClick={async () => { if ((await askConfirm('Save these permissions? Changes apply to everyone with this role on their next action.'))) void saveRole(); }}>Save role</button><button className={btn.secondary} onClick={() => setEditing(null)}>Cancel</button></div>
          </div>
        </div>
      )}
    </AdminShell>
  );
}

/**
 * The one-time link, shown on top of the page (never lost at the top of a long
 * list on a phone), with Copy, WhatsApp and email buttons so the owner can pass
 * it on privately even when the email service cannot deliver it.
 */
function ShareLink({ name, email, link, hours, emailed, onClose }: { name: string; email: string; link: string; hours: number; emailed?: boolean; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const message = `Hi ${name}, here is your private Enhakkore sign-in link. Open it to choose your password (it works once, for ${hours} hours): ${link}`;
  return (
    <div role="dialog" aria-modal="true" aria-label="Sign-in link" className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40 p-3 sm:items-center">
      <div className="w-full max-w-md rounded-3xl bg-white p-5 shadow-2xl">
        <h2 className="text-lg font-extrabold text-[#222]">Send {name} their sign-in link</h2>
        <p className="mt-1 text-sm text-[#666]">{emailed ? `An email was also sent to ${email}. ` : ''}They open it, choose their own password, then sign in with {email}. It works once, for {hours} hours.</p>
        <p className="mt-3 break-all rounded-xl bg-[#f6f6f6] p-3 font-mono text-xs text-[#333]">{link}</p>
        <div className="mt-4 grid gap-2">
          <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setCopied(false); } }} className="h-11 rounded-full bg-[#222] text-sm font-bold text-white">{copied ? 'Copied ✓' : 'Copy link'}</button>
          <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer noopener" className="flex h-11 items-center justify-center rounded-full bg-[#25D366] text-sm font-bold text-white">Send on WhatsApp</a>
          <a href={`mailto:${email}?subject=${encodeURIComponent('Your Enhakkore sign-in link')}&body=${encodeURIComponent(message)}`} className="flex h-11 items-center justify-center rounded-full border border-[#ddd] text-sm font-bold text-[#222]">Send from my email app</a>
          <button type="button" onClick={onClose} className="h-10 text-sm font-semibold text-[#666]">Done</button>
        </div>
        <p className="mt-2 text-xs text-[#999]">Send it only to them, privately. Anyone with the link can set the password.</p>
      </div>
    </div>
  );
}
