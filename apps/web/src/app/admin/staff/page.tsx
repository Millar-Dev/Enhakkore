'use client';

import { askConfirm } from '@/components/ui/AskSheet';
import { useEffect, useState } from 'react';
import { AdminShell, Panel, StatusPill, btn } from '@/components/admin/AdminShell';
import { ApiError, api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/useApi';
import { Select } from '@/components/ui/Select';
import Link from 'next/link';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Staff and their roles. Only the owner can give access, change a role's
 * permissions or revoke access — the API enforces this as well.
 */
export default function StaffPage() {
  const { user } = useSession();
  const owner = user?.role === 'ADMIN';
  const staff = useApi<any[]>('/cc/people/staff');
  const roles = useApi<{ roles: any[]; modules: { key: string; label: string }[]; actions: { key: string; label: string }[]; partnerPermissions?: string[]; special?: { key: string; module: string; label: string; description: string }[] }>('/cc/people/roles');
  const [editing, setEditing] = useState<any | null>(null);
  const [invite, setInvite] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [rolesFor, setRolesFor] = useState<string | null>(null);
  const [person, setPerson] = useState({ email: '', name: '' });
  const [memberQ, setMemberQ] = useState('');
  const [memberHits, setMemberHits] = useState<{ id: string; name: string; email: string; role: string }[]>([]);
  useEffect(() => {
    if (memberQ.trim().length < 2) { setMemberHits([]); return; }
    const t = setTimeout(() => void api.get<{ items: { id: string; name: string; email: string; role: string }[] }>(`/cc/people/members?q=${encodeURIComponent(memberQ.trim())}&pageSize=6`).then((r) => setMemberHits(r.items.filter((m) => m.role !== 'ADMIN').slice(0, 6))).catch(() => setMemberHits([])), 250);
    return () => clearTimeout(t);
  }, [memberQ]);
  const [savingRole, setSavingRole] = useState(false);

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
  // A role for partners holds only rights that have an owner to check; the server refuses the others.
  const partnerSafe = roles.data?.partnerPermissions ?? [];
  const own = editing?.scope === 'OWN';
  const setScope = (scope: string) => setEditing((role: any) => {
    if (scope !== 'OWN') return { ...role, scope };
    const held = (key: string) => role.permissions.includes('*') || role.permissions.includes(key) || role.permissions.includes(`${key.split('.')[0]}.*`);
    return { ...role, scope, permissions: partnerSafe.filter(held) };
  });
  // Opened from the role review (B14): /admin/staff?role=<id> opens that role in the editor; nothing is saved until the owner saves.
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (opened || !owner || !roles.data) return;
    const id = new URLSearchParams(window.location.search).get('role');
    const role = id ? roles.data.roles.find((item) => item.id === id) : null;
    setOpened(true);
    if (role) { setEditing({ ...role }); if (role.scope === 'OWN') setScope('OWN'); }
  }, [opened, owner, roles.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (permission: string) => setEditing((role: any) => ({ ...role, permissions: role.permissions.includes(permission) ? role.permissions.filter((item: string) => item !== permission) : [...role.permissions, permission] }));

  return (
    <AdminShell title="Staff & roles" permission="staff.view" actions={owner ? <button className={btn.gold} onClick={() => setInvite(true)}>+ Give someone access</button> : undefined}>
      {notice && <p className="mb-4 rounded-lg bg-[#fbf6ec] p-3 text-sm text-warning">{notice}</p>}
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
                const result = await api.post<{ email: string; invited: boolean; emailed: boolean; sentTo: string | null }>('/cc/people/staff', { email: String(form.get('email')), name: String(form.get('name') ?? '') || undefined, roleIds });
                setInvite(false);
                setPerson({ email: '', name: '' });
                // The one-time invitation link goes to the invitee by email only; it is never shown here.
                if (!result.invited) setNotice(`${result.email} now has access.`);
                else if (result.emailed) setNotice(`Invitation emailed to ${result.sentTo}. They choose their own password from the link (it works once, for 72 hours), then sign in at /admin/login.`);
                else setNotice(`Access given, but email is not connected, so the invitation could not be delivered to ${result.sentTo}. Connect email, then send them a password link from this page.`);
                await staff.reload();
              } catch (caught) {
                setNotice(caught instanceof ApiError ? Object.values(caught.fields)[0] ?? caught.message : 'Could not give access.');
              }
            }}
          >
            <div className="sm:col-span-3">
              <input value={memberQ} onChange={(e) => setMemberQ(e.target.value)} placeholder="🔍 Find one of your members by name or email" className="field" aria-label="Find a member" />
              {memberHits.length > 0 && (
                <ul className="mt-1 divide-y divide-line overflow-hidden rounded-xl border border-line bg-white" data-testid="member-hits">
                  {memberHits.map((m) => (
                    <li key={m.id}><button type="button" className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-[#f7f4ee]" onClick={() => { setPerson({ email: m.email, name: m.name }); setMemberQ(''); setMemberHits([]); }}>
                      <span className="min-w-0 truncate"><strong>{m.name}</strong> <span className="text-xs text-ink-muted">{m.email}</span></span><span className="shrink-0 text-xs font-semibold">{m.role === 'STAFF' ? 'Already team' : 'Choose'}</span>
                    </button></li>
                  ))}
                </ul>
              )}
            </div>
            <input name="email" type="email" required placeholder="Their email" className="field" value={person.email} onChange={(e) => setPerson((p) => ({ ...p, email: e.target.value }))} />
            <input name="name" placeholder="Their name (for a new account)" className="field" value={person.name} onChange={(e) => setPerson((p) => ({ ...p, name: e.target.value }))} />
            <fieldset className="sm:col-span-3"><legend className="text-sm font-semibold">Roles (one or more — permissions combine)</legend>
              <p className="mt-1 text-xs text-ink-muted">A role marked “own listings only” stays limited to their own listings, whatever other roles you add.</p>
              <div className="mt-2 flex flex-wrap gap-2">{(roles.data?.roles ?? []).map((role) => <label key={role.id} className="flex min-h-10 items-center gap-2 rounded-full border border-line px-3 text-sm"><input type="checkbox" name="roleIds" value={role.id} /> {role.name}{role.scope === 'OWN' ? <span className="text-xs text-ink-muted">· own listings only</span> : null}</label>)}</div>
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
                    <button type="button" aria-expanded={rolesFor === person.id} className={btn.secondary} onClick={() => setRolesFor((v) => (v === person.id ? null : person.id))}>Roles {rolesFor === person.id ? '▴' : '▾'}</button>
                    <button className={btn.secondary} onClick={async () => { try { const result = await api.post<{ emailed: boolean; sentTo: string }>(`/cc/people/people/${person.id}/password-link`); setNotice(result.emailed ? `${person.name}: a one-time password link was emailed to ${result.sentTo}.` : 'Email is not connected, so the link could not be delivered. Connect email first.'); } catch (caught) { setNotice(caught instanceof ApiError ? caught.message : 'Could not create a link.'); } }}>Password link</button>
                    <button className={btn.danger} onClick={async () => { if ((await askConfirm(`Revoke ${person.name}'s access to the control centre? They keep an ordinary member account.`))) { await api.patch(`/cc/people/staff/${person.id}`, { roleId: null }); await staff.reload(); } }}>Revoke access</button>
                  </>
                )}
              </div>
              {owner && person.role === 'STAFF' && rolesFor === person.id && (() => {
                const current = [person.adminRole?.id, ...(person.extraRoles ?? []).map((item: { role: { id: string } }) => item.role.id)].filter(Boolean) as string[];
                return (
                  <div className="w-full basis-full rounded-xl border border-line bg-white p-3" data-testid="role-picker">
                    <p className="mb-2 text-xs font-semibold text-ink-muted">Tap a role to give it or take it away. Permissions combine.</p>
                    <div className="flex flex-wrap gap-2">
                      {(roles.data?.roles ?? []).map((role) => {
                        const has = current.includes(role.id);
                        return (
                          <button key={role.id} type="button" aria-pressed={has} disabled={savingRole} className={`chip ${has ? 'chip-active' : ''}`} onClick={async () => {
                            const next = has ? current.filter((id) => id !== role.id) : [...current, role.id];
                            if (next.length === 0) { setNotice('Keep at least one role, or use Revoke access.'); return; }
                            setSavingRole(true);
                            try { await api.patch(`/cc/people/staff/${person.id}`, { roleIds: next }); await staff.reload(); setNotice(`${person.name}: ${has ? 'removed' : 'added'} ${role.name}.`); }
                            catch (caught) { setNotice(caught instanceof ApiError ? caught.message : 'Could not change the roles.'); }
                            finally { setSavingRole(false); }
                          }}>{has ? '✓ ' : '+ '}{role.name}</button>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title="Roles" actions={owner ? <span className="flex flex-wrap gap-2"><Link href="/admin/staff/role-review" className={btn.secondary} data-testid="role-review-link">Review roles</Link><button className={btn.secondary} onClick={() => setEditing({ name: '', description: '', permissions: [], scope: 'ALL' })}>+ New role</button></span> : undefined}>
        <ul className="grid gap-2 text-sm md:grid-cols-2">
          {(roles.data?.roles ?? []).map((role) => (
            <li key={role.id} className="rounded-xl border border-line p-3">
              <p className="font-semibold">{role.name} <span className="text-xs font-normal text-ink-muted">· {role._count.users} {role._count.users === 1 ? 'person' : 'people'}{role.scope === 'OWN' ? ' · own listings only' : ''}</span></p>
              <p className="text-xs text-ink-muted">{role.description}</p>
              {owner && (
                <div className="mt-2 flex gap-2">
                  <button className={btn.small} onClick={() => { setEditing({ ...role }); if (role.scope === 'OWN') setScope('OWN'); }}>Edit permissions</button>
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
              <Select aria-label="What this role sees" className="field" value={editing.scope} onChange={(event) => setScope(event.target.value)}><option value="ALL">Sees everything in its sections</option><option value="OWN">Sees only listings assigned to them (partners)</option></Select>
              <input className="field sm:col-span-2" placeholder="What this role is for" value={editing.description ?? ''} onChange={(event) => setEditing({ ...editing, description: event.target.value })} />
            </div>
            {own && <p className="mt-3 rounded-xl bg-[#fbf6ec] p-3 text-sm text-ink-soft" data-testid="partner-role-note">For partner businesses. They work on the places, experiences and events assigned to them, read enquiries about their own places, and see nothing of anyone else’s. Payment instructions, organiser names and ticket links stay with the team.</p>}
            {!own && <label className="mt-3 flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={editing.permissions.includes('*')} onChange={() => toggle('*')} /> Everything (super administrator)</label>}
            <div className="mt-3 overflow-x-auto" tabIndex={0} role="region" aria-label="Staff table">
              <table className="w-full min-w-[560px] text-xs">
                <thead><tr><th className="py-2 text-left">Section</th>{roles.data.actions.map((action) => <th key={action.key}>{action.label}</th>)}</tr></thead>
                <tbody className="divide-y divide-line">
                  {roles.data.modules.filter((module) => !own || partnerSafe.some((key) => key.startsWith(`${module.key}.`))).map((module) => (
                    <tr key={module.key}>
                      <td className="py-2 pr-2">{module.label}</td>
                      {roles.data!.actions.map((action) => {
                        const key = `${module.key}.${action.key}`;
                        const all = editing.permissions.includes(`${module.key}.*`) || editing.permissions.includes('*');
                        if (own && !partnerSafe.includes(key)) return <td key={action.key} className="text-center text-ink-faint" aria-label={`${module.label}: ${action.label} is not available`}>–</td>;
                        return <td key={action.key} className="text-center"><input type="checkbox" disabled={all} checked={all || editing.permissions.includes(key)} onChange={() => toggle(key)} aria-label={`${module.label}: ${action.label}`} /></td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!own && (roles.data.special ?? []).length > 0 && (
              <div className="mt-4 grid gap-2">
                <p className="text-xs font-bold uppercase tracking-wide text-ink-muted">Sensitive permissions</p>
                <p className="text-xs text-ink-muted">Never included by “all” in a section — give them one by one.</p>
                {roles.data.special!.map((perm) => {
                  const all = editing.permissions.includes('*');
                  return (
                    <label key={perm.key} className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning/10 p-3 text-sm">
                      <input type="checkbox" className="mt-1" disabled={all} checked={all || editing.permissions.includes(perm.key)} onChange={() => toggle(perm.key)} />
                      <span><span className="font-semibold">{perm.label}</span><span className="block text-xs text-ink-muted">{perm.description}</span></span>
                    </label>
                  );
                })}
              </div>
            )}
            <div className="mt-4 flex gap-2"><button className={btn.primary} onClick={async () => { if ((await askConfirm('Save these permissions? Changes apply to everyone with this role on their next action.'))) void saveRole(); }}>Save role</button><button className={btn.secondary} onClick={() => setEditing(null)}>Cancel</button></div>
          </div>
        </div>
      )}
    </AdminShell>
  );
}

