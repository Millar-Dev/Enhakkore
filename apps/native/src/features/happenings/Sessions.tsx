import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { errorMessage } from '@/core/errors';
import { Button, Text, useTheme } from '@/ui';
import { inZone } from './data';
import { cancelSession, registerSession, sessionButton, sessionsKey, useActivitySessions, type ActivitySession } from './listing';
import { resolveTimeZone, zoneLabel } from '@enhakkore/shared';

/**
 * The dated sessions of a recurring activity, as on the website: each one has
 * its own list, so members register for the ones they will come to. Renders
 * nothing when the activity has no sessions.
 */
export function Sessions({ slug, locale }: { slug: string; locale: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const qc = useQueryClient();
  const sessions = useActivitySessions(slug);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [showPast, setShowPast] = useState(false);
  const data = sessions.data;
  if (!data || (data.upcoming.length === 0 && data.past.length === 0)) return null;
  const when = (s: ActivitySession) => `${inZone(s.startsAt, data.timezone, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }, locale)} ${zoneLabel(new Date(s.startsAt), resolveTimeZone(data.timezone))}`;

  const act = async (s: ActivitySession, register: boolean) => {
    setBusy(s.id);
    setNote(null);
    try {
      await (register ? registerSession(s.id) : cancelSession(s.id));
      setNote(tr(register ? 'listing.sessions.registered' : 'listing.sessions.cancelled'));
      await qc.invalidateQueries({ queryKey: sessionsKey(slug) });
    } catch (error) {
      setNote(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={{ gap: t.space[3] }} testID="activity-sessions">
      <View style={{ gap: 2 }}>
        <Text variant="heading" weight="bold" accessibilityRole="header">{tr('listing.sessions.title')}</Text>
        <Text variant="caption" tone="muted">{tr('listing.sessions.help', { zone: data.timezone.replace('_', ' ') })}</Text>
      </View>
      {data.upcoming.map((s) => {
        const button = sessionButton(s);
        return (
          <View key={s.id} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], padding: t.space[4], borderRadius: 18, borderWidth: 1, borderColor: button === 'registered' ? t.colors.highlight : t.colors.border, backgroundColor: button === 'registered' ? t.colors.accent : t.colors.surface }}>
            <View style={{ width: 52, alignItems: 'center', paddingVertical: 6, borderRadius: 14, backgroundColor: t.colors.header }}>
              <Text variant="caption" weight="bold" style={{ color: t.colors.gradientStart }}>{inZone(s.startsAt, data.timezone, { month: 'short' }, locale).toUpperCase()}</Text>
              <Text variant="heading" weight="bold" style={{ color: 'white' }}>{inZone(s.startsAt, data.timezone, { day: 'numeric' }, locale)}</Text>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text weight="bold">{when(s)}</Text>
              {s.meetingPoint || s.route ? <Text variant="caption" tone="muted" numberOfLines={2}>{[s.meetingPoint, s.route].filter(Boolean).join(' · ')}</Text> : null}
              <Text variant="caption" tone="muted">{`${tr('listing.sessions.count', { count: s.registered })}${s.spacesLeft !== null ? ` · ${tr('listing.sessions.left', { count: s.spacesLeft })}` : ''}`}</Text>
              {s.status !== 'SCHEDULED' ? (
                <Text variant="caption" weight="semibold" style={{ color: s.status === 'CANCELLED' ? t.colors.danger : t.colors.warning }}>{`${tr(s.status === 'CANCELLED' ? 'listing.sessions.statusCancelled' : 'listing.sessions.statusChanged')}${s.notice ? ` — ${s.notice}` : ''}`}</Text>
              ) : null}
            </View>
            {button === 'cancelled' ? null : button === 'registered' ? (
              <Button label={tr('listing.sessions.going')} variant="secondary" full={false} loading={busy === s.id} onPress={() => void act(s, false)} accessibilityHint={tr('listing.sessions.cancelHint')} />
            ) : (
              <Button label={tr(button === 'full' ? 'listing.sessions.full' : 'listing.sessions.register')} full={false} disabled={button === 'full'} loading={busy === s.id} onPress={() => void act(s, true)} />
            )}
          </View>
        );
      })}
      {note ? <Text tone="muted" accessibilityLiveRegion="polite">{note}</Text> : null}
      {data.past.length ? (
        <View style={{ gap: t.space[1] }}>
          <Pressable onPress={() => setShowPast((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: showPast }} style={{ paddingVertical: 6 }}>
            <Text weight="semibold" tone="muted">{`${showPast ? '▾' : '▸'} ${tr('listing.sessions.past', { count: data.past.length })}`}</Text>
          </Pressable>
          {showPast
            ? data.past.map((s) => (
                <Text key={s.id} variant="caption" tone="muted">{`${when(s)} · ${tr('listing.sessions.count', { count: s.registered })}${s.status === 'CANCELLED' ? ` · ${tr('listing.sessions.statusCancelled')}` : ''}`}</Text>
              ))
            : null}
        </View>
      ) : null}
    </View>
  );
}
