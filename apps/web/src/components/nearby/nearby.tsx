'use client';

import Link from 'next/link';
import { askConfirm, askText } from '@/components/ui/AskSheet';
import { api } from '@/lib/api';

/** Shared pieces of Enhakkore Nearby: types, the member card and reading the device position. */

export interface NearbyCard {
  matchId: string;
  userId: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  band: string;
  sharedInterests: string[];
  interests: string[];
  since: string;
}

export interface NearbySettings {
  status: 'OFF' | 'ACTIVE' | 'PAUSED';
  invisible: boolean;
  autoDetect: boolean;
  radiusM: number;
  notify: boolean;
  sharedInterestAlerts: boolean;
  showPhoto: boolean;
  showUsername: boolean;
  showInterests: boolean;
  consentedAt: string | null;
  locationPermission: string;
  updatedAt: string | null;
}

export interface NearbyState {
  config: { enabled: boolean; autoDetect: boolean; manualDiscovery: boolean; cards: boolean; push: boolean; radiusChoices: number[]; freshnessSec: number; minUpdateIntervalSec: number };
  consentVersion: string;
  eligible: boolean;
  reason: string | null;
  settings: NearbySettings;
  location: { updatedAt: string; expiresAt: string } | null;
}

export const BAND_LABEL: Record<string, string> = {
  LT250: 'Within 250 m',
  LT500: 'Within 500 m',
  LT1000: 'Within 1 km',
  LT2000: 'Within 2 km',
  NEARBY: 'Nearby',
};

/** One reading of the device position. Only called after the member chose to share it. */
export function readPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new Error('This browser cannot share a location.'));
    navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 20_000, maximumAge: 30_000 });
  });
}

export function sendPosition(position: GeolocationPosition) {
  return api.post<{ stored: boolean; throttled: boolean; reason?: string; matches?: NearbyCard[] }>('/nearby/location', {
    lat: position.coords.latitude,
    lng: position.coords.longitude,
    accuracy: Math.max(0, position.coords.accuracy ?? 1000),
  });
}

export type NearbyAction = 'dismiss' | 'connect' | 'block' | 'report';

/**
 * Carry out a card action. Returns what to tell the member and whether the
 * card should go, or null when the member cancelled. Throws on API errors.
 */
export async function nearbyAction(card: NearbyCard, action: NearbyAction): Promise<{ text: string | null; remove: boolean } | null> {
  if (action === 'dismiss') {
    await api.post(`/nearby/matches/${card.matchId}/dismiss`);
    return { text: null, remove: true };
  }
  if (action === 'connect') {
    await api.post(`/social/follows/${card.userId}`);
    return { text: `You now follow ${card.name}.`, remove: false };
  }
  if (action === 'block') {
    if (!(await askConfirm(`Block ${card.name}? Neither of you will see the other in Nearby, chats or communities.`))) return null;
    await api.post('/community/blocks', { userId: card.userId });
    return { text: `${card.name} is blocked.`, remove: true };
  }
  const reason = await askText(`Why are you reporting ${card.name}? They will not be told who reported them.`);
  if (!reason || reason.trim().length < 3) return null;
  const block = await askConfirm(`Also block ${card.name}?`);
  await api.post(`/nearby/matches/${card.matchId}/report`, { reason: reason.trim(), block });
  return { text: 'Thank you. Our team will review the report.', remove: true };
}

export function NearbyCardView({ card, onAction, compact = false }: { card: NearbyCard; onAction: (action: NearbyAction) => void; compact?: boolean }) {
  return (
    <article className="rounded-2xl border border-line bg-ds-surface-raised p-4" data-testid="nearby-card">
      <div className="flex items-center gap-3">
        {card.avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={card.avatarUrl} alt="" className="h-12 w-12 shrink-0 rounded-full object-cover" />
        ) : (
          <span aria-hidden className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-ds-surface-sunken text-lg font-bold text-ink-soft">{card.name.slice(0, 1)}</span>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold text-ink">{card.name}</p>
          <p className="truncate text-xs text-ink-muted">{card.username ? `@${card.username} · ` : ''}{BAND_LABEL[card.band] ?? 'Nearby'}</p>
        </div>
      </div>
      {card.sharedInterests.length > 0 && <p className="mt-2 text-sm text-ink-soft">You both like {card.sharedInterests.join(', ')}</p>}
      {!compact && card.interests.length > 0 && card.sharedInterests.length === 0 && <p className="mt-2 text-xs text-ink-muted">Interests: {card.interests.slice(0, 5).join(', ')}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {card.username && <Link href={`/u/${card.username}`} className="inline-flex h-9 items-center rounded-full bg-ds-primary px-4 text-xs font-bold text-ds-primary-ink">View profile</Link>}
        <button type="button" onClick={() => onAction('connect')} className="h-9 rounded-full border border-line px-4 text-xs font-semibold">Connect</button>
        <button type="button" onClick={() => onAction('dismiss')} className="h-9 rounded-full border border-line px-4 text-xs font-semibold">Dismiss</button>
        <button type="button" onClick={() => onAction('block')} className="h-9 rounded-full border border-line px-4 text-xs font-semibold text-danger">Block</button>
        <button type="button" onClick={() => onAction('report')} className="h-9 rounded-full border border-line px-4 text-xs font-semibold text-danger">Report</button>
      </div>
    </article>
  );
}
