'use client';

import Link from 'next/link';
import { AdminShell } from '@/components/admin/AdminShell';
import { useCached } from '@/components/admin/kit';
import { INK } from '@/components/ui/canvas';
import { useSession } from '@/lib/session';

interface Line { key: string; label: string }
interface Ineffective extends Line { why: string; stillWorks: Line[]; coveredByAnotherRole: number }
interface Role {
  id: string;
  name: string;
  description: string | null;
  scope: 'ALL' | 'OWN';
  people: number;
  works: Line[];
  ownOnly: Line[];
  ineffective: Ineffective[];
  needsReview: boolean;
  summary: string;
}

/**
 * Repair 4 Part B, B14: the owner's read-only review of custom roles whose saved permissions no longer give what
 * they appear to. Each role shows what works, what works on the person's own listings only, and what gives
 * nothing, with the reason. Nothing here changes a role or who holds it: the owner decides, and changes a role in
 * the role editor, which keeps its password confirmation and its before-and-after record. People are counted, never named.
 */
export default function RoleReviewPage() {
  const { user } = useSession();
  const owner = user?.role === 'ADMIN';
  const review = useCached<{ roles: Role[]; needingReview: number; checkedAt: string }>(owner ? '/cc/people/roles/review' : null);
  const roles = review.data?.roles ?? [];
  const flagged = roles.filter((role) => role.needsReview);
  const fine = roles.filter((role) => !role.needsReview);

  return (
    <AdminShell title="Role review" permission="staff.view">
      <style>{'@keyframes vaRise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}'}</style>
      <div className="mx-auto grid max-w-3xl gap-4" data-testid="role-review">
        <section className="rounded-[22px] bg-[#111521] p-5 text-white md:p-6">
          <p className="text-[0.75rem] font-bold uppercase tracking-[0.14em] text-[#d4b07a]">Owner review</p>
          <h1 className="mt-1 text-[1.5rem] font-bold leading-tight">
            {!owner ? 'For the owner only' : !review.data ? 'Checking roles…' : flagged.length ? `${flagged.length} role${flagged.length === 1 ? '' : 's'} to look at` : 'Every role works as shown ✨'}
          </h1>
          <p className="mt-1 text-[0.85rem] text-white/70">Some roles saved before the partner rules hold permissions that now give nothing. This list only reads: it changes no role and no person. You decide what to change, in the role editor.</p>
        </section>

        {!owner && <p className="rounded-2xl bg-white px-4 py-8 text-center text-[0.88rem] text-[#5d6474] ring-1 ring-[#e9e4da]">Only the owner account can open the role review.</p>}
        {owner && review.error && !review.data && <p className="rounded-2xl bg-[#fdf0ee] px-4 py-3 text-[0.88rem] text-[#b42318]">{review.error}</p>}
        {owner && !review.data && !review.error && <div className="grid gap-3">{[0, 1].map((i) => <div key={i} className="h-40 animate-pulse rounded-2xl bg-[#f4efe6]" />)}</div>}

        {flagged.map((role, i) => (
          <article key={role.id} className="rounded-[20px] bg-white p-4 ring-1 ring-[#e9e4da]" style={{ animation: `vaRise .3s ease-out ${Math.min(i, 8) * 30}ms both` }} data-testid="role-review-row">
            <p className="flex flex-wrap items-center gap-1.5 text-[0.7rem] font-bold uppercase tracking-wide text-[#5d6474]">
              <span className="rounded-full bg-[#f4efe6] px-2 py-0.5 text-[#232838]">{role.scope === 'OWN' ? 'Own listings only' : 'Sees everything in its sections'}</span>
              <span>{role.people} {role.people === 1 ? 'person' : 'people'}</span>
            </p>
            <h3 className={`mt-1 text-[1rem] font-bold ${INK}`}>{role.name}</h3>
            {role.description && <p className="text-[0.78rem] text-[#5d6474]">{role.description}</p>}
            <p className="mt-2 text-[0.85rem] text-[#232838]">{role.summary}</p>

            <h4 className="mt-3 text-[0.78rem] font-bold text-[#b42318]">Gives nothing, or only in part ({role.ineffective.length})</h4>
            <ul className="mt-1 grid gap-2">
              {role.ineffective.map((item) => (
                <li key={item.key} className="rounded-2xl bg-[#fdf0ee] px-3 py-2" data-testid="role-ineffective">
                  <p className={`text-[0.85rem] font-semibold ${INK}`}>{item.label} <span className="font-mono text-[0.72rem] font-normal text-[#5d6474]">{item.key}</span></p>
                  <p className="text-[0.8rem] leading-relaxed text-[#232838]">{item.why}</p>
                  {item.stillWorks.length > 0 && <p className="mt-1 text-[0.78rem] text-[#256b3a]">Still works, on their own listings: {item.stillWorks.map((w) => w.label).join(', ')}</p>}
                  {item.coveredByAnotherRole > 0 && <p className="mt-1 text-[0.78rem] text-[#5d6474]">{item.coveredByAnotherRole} of the people with this role get it anyway, from another role.</p>}
                </li>
              ))}
            </ul>

            {role.ownOnly.length > 0 && (
              <>
                <h4 className="mt-3 text-[0.78rem] font-bold text-[#8a6630]">Works on their own listings only ({role.ownOnly.length})</h4>
                <div className="mt-1 flex flex-wrap gap-1.5">{role.ownOnly.map((p) => <span key={p.key} className="rounded-full bg-[#fbf6ec] px-2.5 py-1 text-[0.75rem] text-[#8a6630]">{p.label}</span>)}</div>
              </>
            )}
            {role.works.length > 0 && (
              <>
                <h4 className="mt-3 text-[0.78rem] font-bold text-[#256b3a]">Works ({role.works.length})</h4>
                <div className="mt-1 flex flex-wrap gap-1.5">{role.works.map((p) => <span key={p.key} className="rounded-full bg-[#eef6ef] px-2.5 py-1 text-[0.75rem] text-[#256b3a]">{p.label}</span>)}</div>
              </>
            )}
            <p className="mt-3 text-[0.78rem] text-[#5d6474]">Removing what gives nothing does not change what anyone can do today. Saving asks you to confirm your password and keeps a before-and-after record.</p>
            <Link href={`/admin/staff?role=${encodeURIComponent(role.id)}`} className="mt-2 inline-flex h-10 items-center rounded-full bg-[#111521] px-5 text-[0.85rem] font-semibold text-white" data-testid="role-open-editor">Open in the role editor</Link>
          </article>
        ))}

        {owner && review.data && fine.length > 0 && (
          <section className="rounded-[20px] bg-white p-4 ring-1 ring-[#e9e4da]">
            <h4 className="text-[0.78rem] font-bold text-[#256b3a]">Working as shown ({fine.length})</h4>
            <div className="mt-2 flex flex-wrap gap-1.5">{fine.map((role) => <span key={role.id} className="rounded-full bg-[#eef6ef] px-2.5 py-1 text-[0.75rem] text-[#256b3a]">{role.name} · {role.people}</span>)}</div>
          </section>
        )}
      </div>
    </AdminShell>
  );
}
