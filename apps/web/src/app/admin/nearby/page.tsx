'use client';

import { useEffect, useState } from 'react';
import { askConfirm } from '@/components/ui/AskSheet';
import { AdminShell, Panel, btn } from '@/components/admin/AdminShell';
import { ApiError, api } from '@/lib/api';
import { useApi } from '@/lib/useApi';

interface Config {
  enabled: boolean; autoDetect: boolean; manualDiscovery: boolean; cards: boolean; push: boolean;
  radiusChoices: number[]; defaultRadiusM: number; minRadiusM: number; maxRadiusM: number;
  freshnessSec: number; minUpdateIntervalSec: number; maxAccuracyM: number; exitMarginPct: number;
  cooldownMin: number; maxNotificationsPerDay: number; sharedInterestNotifications: boolean;
  minorPolicy: 'AGE_GROUPS' | 'DISABLED' | 'MINORS_ONLY'; maxSpeedKmh: number;
}
interface Overview {
  config: Config; defaults: Config; canEdit: boolean;
  now: { membersOn: number; paused: number; invisible: number; freshLocations: number; pairsNearNow: number };
  today: Record<string, number>; last7Days: Record<string, number>;
}

const SWITCHES: [keyof Config, string, string][] = [
  ['enabled', 'Enhakkore Nearby', 'Master switch. Turning it off deletes every stored position at once.'],
  ['autoDetect', 'Automatic detection', 'Members’ open pages send positions on a timer.'],
  ['manualDiscovery', 'Manual discovery', 'The Nearby page with Refresh.'],
  ['cards', 'In-app nearby cards', 'The floating card while the site is open.'],
  ['push', 'Push notifications', 'Generic lock-screen alerts (never a name).'],
  ['sharedInterestNotifications', 'Shared-interest wording', '“Someone with shared interests is nearby.”'],
];
const NUMBERS: [keyof Config, string, string][] = [
  ['defaultRadiusM', 'Default distance (m)', 'Used for members who have not picked one.'],
  ['minRadiusM', 'Smallest distance (m)', ''],
  ['maxRadiusM', 'Largest distance (m)', ''],
  ['freshnessSec', 'Location kept for (seconds)', 'After this a position is deleted and no longer matched.'],
  ['minUpdateIntervalSec', 'Minimum seconds between updates', 'Faster updates are ignored.'],
  ['maxAccuracyM', 'Worst accepted accuracy (m)', 'Readings less accurate than this cannot start a match.'],
  ['exitMarginPct', 'Leave margin (%)', 'A match ends only beyond the distance plus this margin, so it does not flicker.'],
  ['cooldownMin', 'Alert cooldown per pair (minutes)', ''],
  ['maxNotificationsPerDay', 'Nearby notifications per member per day', ''],
  ['maxSpeedKmh', 'Implausible movement (km/h)', 'Jumps faster than this are rejected.'],
];
const METRICS: [string, string][] = [
  ['enabled', 'Members who turned Nearby on'],
  ['location_updates', 'Location updates'],
  ['matches', 'Nearby matches'],
  ['notifications', 'Notifications sent'],
  ['notifications_grouped', 'Grouped into one notification'],
  ['notifications_suppressed', 'Held back (daily limit)'],
  ['push_delivered', 'Push accepted by a device service'],
  ['push_not_delivered', 'Push not delivered / not subscribed'],
  ['permission_denied', 'Location permission denied'],
  ['rejected_implausible', 'Implausible movement rejected'],
  ['reports', 'Reports from Nearby'],
];

/** Super Admin settings for Enhakkore Nearby. Counts only — no member positions, no map. */
export default function NearbyAdminPage() {
  const overview = useApi<Overview>('/cc/nearby');
  const [draft, setDraft] = useState<Config | null>(null);
  const [radii, setRadii] = useState('');
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (overview.data) { setDraft(overview.data.config); setRadii(overview.data.config.radiusChoices.join(', ')); }
  }, [overview.data]);

  const data = overview.data;
  const canEdit = !!data?.canEdit;

  async function save() {
    if (!draft || !data) return;
    if (data.config.enabled && !draft.enabled && !(await askConfirm('Switch Enhakkore Nearby off for everyone? All stored positions are deleted now.'))) return;
    setBusy(true);
    setMessage(null);
    try {
      const radiusChoices = radii.split(/[\s,]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0);
      await api.put('/cc/nearby', { ...draft, radiusChoices });
      await overview.reload();
      setMessage({ tone: 'ok', text: 'Saved.' });
    } catch (caught) {
      setMessage({ tone: 'error', text: caught instanceof ApiError ? caught.message : 'Could not save.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminShell title="Enhakkore Nearby" permission="settings.view">
      <div className="grid max-w-4xl gap-5">
        {overview.error && <p className="rounded-xl bg-danger-soft p-3 text-sm text-danger">{overview.error}</p>}
        {message && <p role="status" className={`rounded-xl p-3 text-sm ${message.tone === 'ok' ? 'bg-safari-50 text-safari-700' : 'bg-danger-soft text-danger'}`}>{message.text}</p>}
        <p className="text-sm text-[#555]">Members discover each other only when both turned Nearby on. Only distance bands are shown to members. This page shows totals only: there is no member list, no map and no coordinates.</p>

        {data && (
          <Panel title="Right now">
            <dl className="grid grid-cols-2 gap-3 text-sm md:grid-cols-5" data-testid="nearby-now">
              {([['membersOn', 'Nearby on'], ['paused', 'Paused'], ['invisible', 'Invisible'], ['freshLocations', 'Fresh positions'], ['pairsNearNow', 'Pairs nearby now']] as const).map(([key, label]) => (
                <div key={key} className="rounded-xl bg-[#f7f4ee] p-3"><dt className="text-xs text-[#666]">{label}</dt><dd className="text-xl font-extrabold">{data.now[key]}</dd></div>
              ))}
            </dl>
          </Panel>
        )}

        {data && (
          <Panel title="Activity">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-[#666]"><th className="py-1">Measure</th><th className="py-1 text-right">Today</th><th className="py-1 text-right">Last 7 days</th></tr></thead>
              <tbody>
                {METRICS.map(([key, label]) => (
                  <tr key={key} className="border-t border-[#eee]"><td className="py-1.5">{label}</td><td className="py-1.5 text-right font-semibold">{data.today[key] ?? 0}</td><td className="py-1.5 text-right font-semibold">{data.last7Days[key] ?? 0}</td></tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-[#666]">“Push accepted” means the browser’s push service took the message, not that the member saw it.</p>
          </Panel>
        )}

        {draft && (
          <Panel title="Settings" actions={canEdit ? <button type="button" disabled={busy} onClick={() => void save()} className={btn.primary}>Save</button> : undefined}>
            {!canEdit && <p className="mb-3 rounded-xl bg-[#f7f4ee] p-3 text-sm text-[#555]">Only the Super Admin can change these settings.</p>}
            <fieldset disabled={!canEdit || busy} className="grid gap-4">
              <ul className="divide-y divide-[#eee]">
                {SWITCHES.map(([key, label, help]) => (
                  <li key={key} className="flex items-center justify-between gap-3 py-2">
                    <span><span className="block text-sm font-semibold">{label}</span><span className="text-xs text-[#666]">{help}</span></span>
                    <input type="checkbox" aria-label={label} checked={!!draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.checked })} className="h-5 w-5" />
                  </li>
                ))}
              </ul>
              <label className="grid gap-1 text-sm">
                <span className="font-semibold">Distances members can choose (m)</span>
                <input value={radii} onChange={(event) => setRadii(event.target.value)} className="h-10 rounded-xl border border-[#ddd] px-3" />
                <span className="text-xs text-[#666]">For example 250, 500, 1000. Values outside the smallest and largest are dropped.</span>
              </label>
              <div className="grid gap-3 md:grid-cols-2">
                {NUMBERS.map(([key, label, help]) => (
                  <label key={key} className="grid gap-1 text-sm">
                    <span className="font-semibold">{label}</span>
                    <input type="number" inputMode="numeric" value={Number(draft[key])} onChange={(event) => setDraft({ ...draft, [key]: Number(event.target.value) })} className="h-10 rounded-xl border border-[#ddd] px-3" />
                    {help && <span className="text-xs text-[#666]">{help}</span>}
                  </label>
                ))}
              </div>
              <fieldset className="grid gap-2 text-sm">
                <legend className="font-semibold">Members under 18</legend>
                <label className="flex items-start gap-2"><input type="radio" name="minor" checked={draft.minorPolicy !== 'DISABLED'} onChange={() => setDraft({ ...draft, minorPolicy: 'AGE_GROUPS' })} className="mt-1" /> <span>Age groups (recommended): members only see their own age group, 13–15, 16–17 or 18+. Adults and minors are never matched. Teens only see “within 2 km” and get no arrival alerts.</span></label>
                <label className="flex items-start gap-2"><input type="radio" name="minor" checked={draft.minorPolicy === 'DISABLED'} onChange={() => setDraft({ ...draft, minorPolicy: 'DISABLED' })} className="mt-1" /> <span>Pause Nearby for everyone under 18 (emergency switch).</span></label>
                <p className="text-xs text-[#666]">Members without a date of birth, and members under 13, can never use Nearby.</p>
              </fieldset>
            </fieldset>
          </Panel>
        )}
      </div>
    </AdminShell>
  );
}
