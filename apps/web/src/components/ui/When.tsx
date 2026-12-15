'use client';

import { DEFAULT_TIMEZONE, formatWhen, localDayStrip, parseTimeZone, resolveTimeZone, viewerTimeNote, type WhenStyle } from '@enhakkore/shared';
import { useSession } from '@/lib/session';
import { useDetectedTimeZone } from '@/lib/timeZone';

/**
 * Times on the website, one way everywhere:
 *
 *   <When at={startsAt} venueTz={item.timezone} />   → "Sat 19 Dec, 19:00 GMT+3 (16:00 your time)"
 *   <When at={message.createdAt} style="time" />     → "16:00" in the member's zone
 *
 * Venue-bound times (events, activities, sessions, trips) are rendered in the
 * venue's zone with its label on the server and on the first browser render —
 * identical text, so no hydration mismatch — and the member's own time is added
 * after mount, once their zone is known (saved setting → browser).
 *
 * Personal times (chats, notifications, my records) have no venue: the server
 * cannot know the reader's zone, so the text appears after mount (the element
 * keeps its machine-readable dateTime from the start).
 */
export function useViewerTimeZone(): string | null {
  const { user } = useSession();
  const detected = useDetectedTimeZone();
  // The saved zone is only trusted after mount too, so the first render matches the server.
  return detected ? (parseTimeZone(user?.timeZone) ?? detected) : null;
}

type Instant = string | Date | null | undefined;

function iso(at: Instant): string | undefined {
  if (!at) return undefined;
  const d = typeof at === 'string' ? new Date(at) : at;
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

export function When({
  at,
  venueTz,
  style = 'datetime',
  showViewerTime = true,
  className,
  fallback = null,
}: {
  at: Instant;
  /** Where it happens. Omit for personal times. */
  venueTz?: string | null;
  style?: WhenStyle;
  showViewerTime?: boolean;
  className?: string;
  fallback?: React.ReactNode;
}) {
  const viewer = useViewerTimeZone();
  const dateTime = iso(at);
  if (!dateTime) return <>{fallback}</>;
  const venue = venueTz === undefined ? null : resolveTimeZone(venueTz, DEFAULT_TIMEZONE);
  const text = venue
    ? formatWhen(dateTime, { venueTz: venue, viewerTz: viewer, style, showViewerTime })
    : viewer
      ? formatWhen(dateTime, { viewerTz: viewer, style })
      : '';
  return (
    <time dateTime={dateTime} className={className}>
      {text || ' '}
    </time>
  );
}

/**
 * Only the member's own time for a venue time shown next to it ("· 16:00 your time"),
 * or nothing when their clock matches the venue's. Rendered after mount only.
 */
export function YourTime({ at, venueTz, className = 'text-ink-muted' }: { at: Instant; venueTz: string | null | undefined; className?: string }) {
  const viewer = useViewerTimeZone();
  const dateTime = iso(at);
  const note = dateTime && viewer ? viewerTimeNote(dateTime, resolveTimeZone(venueTz, DEFAULT_TIMEZONE), viewer) : '';
  return note ? <span className={className}> · {note}</span> : null;
}

/**
 * A day strip in the member's zone ("Yesterday, Today, Tomorrow, Thu 17 Dec…"):
 * `count` local dates starting `from` days away from their today. Before mount
 * it is Dar es Salaam's strip (same on server and browser), then the member's.
 * Keep the picked day as `picked ?? today` so "today" follows the zone once known.
 */
export function useDayStrip(from: number, count: number): { today: string; ready: boolean; days: { value: string; label: string }[] } {
  const viewer = useViewerTimeZone();
  const zone = viewer ?? DEFAULT_TIMEZONE;
  const dates = localDayStrip(zone, from, count);
  const today = dates[-from] ?? localDayStrip(zone, 0, 1)[0]!;
  const yesterday = localDayStrip(zone, -1, 1)[0];
  const tomorrow = localDayStrip(zone, 1, 1)[0];
  return {
    today,
    /** False until the member's zone is known: wait before loading "today". */
    ready: viewer !== null,
    days: dates.map((value) => ({
      value,
      label: value === today ? 'Today' : value === yesterday ? 'Yesterday' : value === tomorrow ? 'Tomorrow' : new Date(`${value}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }),
    })),
  };
}
