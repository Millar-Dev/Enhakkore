'use client';

import { Suspense, useCallback } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AdminShell } from '@/components/admin/AdminShell';
import { useToast } from '@/components/admin/kit';
import { ControlPanel } from '@/components/admin/moderation/ControlPanel';
import { HeldQueue } from '@/components/admin/moderation/HeldQueue';
import { ModerationHistory } from '@/components/admin/moderation/ModerationHistory';
import { TestBox, WordLibrary } from '@/components/admin/moderation/WordLibrary';
import { forget, useLive, type Settings, type TermsPage } from '@/components/admin/moderation/common';
import { can } from '@/lib/admin';
import { useSession } from '@/lib/session';

type Tab = 'overview' | 'queue' | 'words' | 'test' | 'history';
const TABS: { key: Tab; label: string; icon: string }[] = [
  { key: 'overview', label: 'Overview', icon: '⏻' },
  { key: 'queue', label: 'Review queue', icon: '⏳' },
  { key: 'words', label: 'Words', icon: '📖' },
  { key: 'test', label: 'Test', icon: '🧪' },
  { key: 'history', label: 'History', icon: '🕘' },
];

/**
 * Content Moderation Control Centre: the abusive-word master switch and its six
 * categories, the held-post review queue, the word library, the test box and
 * the history. The Owner can switch moderation on and off here without help.
 *
 * Applies only to community and general posts (announcements, recaps, recap
 * comments, trip reviews, group resources) — never to personal messages,
 * group chats or community chat. Every action is checked again by the API.
 */
export default function ContentModerationPage() {
  return (
    <AdminShell title="Content moderation" permission="reviews.view">
      <Suspense fallback={null}>
        <ControlCentre />
      </Suspense>
    </AdminShell>
  );
}

function ControlCentre() {
  const { user } = useSession();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const raw = params.get('tab');
  const tab: Tab = TABS.some((t) => t.key === raw) ? (raw as Tab) : 'overview';
  const go = useCallback((next: Tab) => router.replace(next === 'overview' ? pathname : `${pathname}?tab=${next}`, { scroll: false }), [router, pathname]);

  const settings = useLive<Settings>('/cc/content-moderation/settings');
  const terms = useLive<TermsPage>('/cc/content-moderation/terms?limit=1');
  const toast = useToast('moderation-toast');

  const access = {
    canView: can(user, 'reviews.view'),
    canDecide: can(user, 'reviews.edit'),
    canManage: can(user, 'reviews.word_filter'),
    roleName: user?.adminRoleName ?? (user?.role === 'ADMIN' ? 'Owner' : 'Team member'),
  };
  const pending = settings.data?.pendingHolds ?? 0;

  const refreshTop = () => { forget('/cc/content-moderation/settings'); forget('/cc/content-moderation/terms'); void settings.reload(); void terms.reload(); };

  return (
    <div className="grid gap-5">
      <nav className="no-scrollbar -mx-3 flex gap-1.5 overflow-x-auto px-3 md:mx-0 md:px-0" role="tablist" aria-label="Control centre sections">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => go(t.key)}
            data-testid={`tab-${t.key}`}
            className={`relative inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full px-4 text-[0.88rem] font-bold transition active:scale-[0.97] ${tab === t.key ? 'bg-[#111521] text-white shadow-[0_8px_20px_-10px_rgba(17,21,33,0.8)]' : 'bg-white text-[#232838] ring-1 ring-[#e9e4da] hover:ring-[#8d93a1]'}`}
          >
            <span aria-hidden>{t.icon}</span>
            {t.label}
            {t.key === 'queue' && pending > 0 && <span className={`rounded-full px-1.5 text-[0.72rem] tabular-nums ${tab === t.key ? 'bg-[#d4b07a] text-[#0b0e16]' : 'bg-[#fff4e0] text-[#8a5a00]'}`} data-testid="tab-queue-count">{pending}</span>}
          </button>
        ))}
        {settings.data && (
          <span className={`ml-auto hidden shrink-0 items-center gap-2 self-center rounded-full px-3 py-1.5 text-[0.78rem] font-bold md:inline-flex ${settings.data.enabled ? 'bg-[#e6f4ec] text-[#1f6f4a]' : 'bg-[#f0eeea] text-[#5d6474]'}`}>
            <span className={`h-2 w-2 rounded-full ${settings.data.enabled ? 'bg-[#22c55e]' : 'bg-[#8d93a1]'}`} aria-hidden />Moderation {settings.data.enabled ? 'ON' : 'OFF'}
          </span>
        )}
      </nav>

      {settings.error && !settings.data && <p className="rounded-2xl bg-[#fde8e4] p-4 text-[0.88rem] font-semibold text-[#9f1d10]" role="alert">{settings.error}</p>}

      <div role="tabpanel" style={{ animation: 'enh-fade .22s ease-out' }} key={tab}>
        {tab === 'overview' && (
          <ControlPanel
            settings={settings.data}
            terms={terms.data}
            access={access}
            onSettings={settings.setData}
            onOpenQueue={() => go('queue')}
            onOpenWords={() => go('words')}
            toast={toast.show}
          />
        )}
        {tab === 'queue' && <HeldQueue toast={toast.show} onDecided={refreshTop} />}
        {tab === 'words' && <WordLibrary canManageHint={access.canManage} toast={toast.show} onChanged={refreshTop} />}
        {tab === 'test' && <TestBox />}
        {tab === 'history' && <ModerationHistory toast={toast.show} />}
      </div>
      {toast.node}
    </div>
  );
}
