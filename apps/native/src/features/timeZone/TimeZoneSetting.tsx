import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, View } from 'react-native';
import { errorMessage } from '@/core/errors';
import { useSession } from '@/core/session/SessionProvider';
import { saveTimeZone } from '@/core/settings/timeZone';
import { deviceTimeZone } from '@/core/timeZone';
import { Card, haptics, Icon, PressableScale, SearchField, Sheet, Text, useTheme, useToast } from '@/ui';
import { currentSummary, zoneRows, type ZoneRow } from './model';

/**
 * Me → Time zone. A card showing the zone in effect (with its live clock);
 * tapping it opens a full-height sheet with search, "Automatic (detected: …)"
 * at the top and every supported zone with its offset and current time.
 * Saving is optimistic: the card changes at once, the account follows.
 */
export function TimeZoneSetting() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { status, user, setUser } = useSession();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [now, setNow] = useState(() => new Date());
  const detected = deviceTimeZone();

  // The clocks on the card and in the sheet tick each minute.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const saved = user?.timeZone ?? null;
  const summary = currentSummary(saved, detected, now);
  const automaticTitle = tr('me.timeZone.automaticDetected', { zone: detected });
  const rows = useMemo(() => zoneRows({ query, saved, detected, automaticTitle, now }), [query, saved, detected, automaticTitle, now]);

  if (status !== 'signedIn' || !user) return null;

  const choose = (row: ZoneRow) => {
    haptics.selection();
    setOpen(false);
    setQuery('');
    if (row.selected) return;
    saveTimeZone(row.id, user, setUser)
      .then((zone) => toast.show({ message: zone ? tr('me.timeZone.saved', { zone: row.title }) : tr('me.timeZone.savedAutomatic'), tone: 'success' }))
      .catch((error) => toast.show({ message: `${tr('me.timeZone.failed')} ${errorMessage(error)}`.trim(), tone: 'danger' }));
  };

  return (
    <>
      <PressableScale
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`${tr('me.timeZone.change')}: ${summary.automatic ? automaticTitle : summary.name}`}
        testID="time-zone-card"
        scaleTo={0.98}
      >
        <Card>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
            <View style={{ width: 44, height: 44, borderRadius: t.radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.goldSoft }}>
              <Icon name="globe" size={t.layout.icon.md} color={t.colors.highlightText} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="label" tone="muted">{tr('me.timeZone.title')}</Text>
              <Text weight="semibold" numberOfLines={1} testID="time-zone-value">
                {summary.automatic ? tr('me.timeZone.automatic') : summary.name}
              </Text>
              <Text variant="caption" tone="muted" numberOfLines={1}>
                {summary.automatic ? `${summary.zone} · ${summary.offset}` : `${summary.zone.replace(/_/g, ' ')} · ${summary.offset}`}
              </Text>
            </View>
            <View style={{ alignItems: 'flex-end', gap: 2 }}>
              <Text variant="heading" tabular>{summary.time}</Text>
              <Icon name="chevron-right" size={t.layout.icon.sm} color={t.colors.textMuted} />
            </View>
          </View>
          <Text variant="caption" tone="faint">
            {summary.automatic ? tr('me.timeZone.automaticBody') : tr('me.timeZone.chosenBody')}
          </Text>
        </Card>
      </PressableScale>

      <Sheet visible={open} onClose={() => { setOpen(false); setQuery(''); }} title={tr('me.timeZone.title')} snap="full" scroll={false} keyboard testID="time-zone-sheet">
        <View style={{ flex: 1, gap: t.space[3] }}>
          <SearchField value={query} onChangeText={setQuery} placeholder={tr('me.timeZone.search')} testID="time-zone-search" autoCorrect={false} autoCapitalize="none" />
          <FlatList
            data={rows}
            keyExtractor={(row) => row.key}
            keyboardShouldPersistTaps="handled"
            initialNumToRender={20}
            ListEmptyComponent={<Text tone="muted" center>{tr('me.timeZone.noResults', { query: query.trim() })}</Text>}
            ListFooterComponent={<Text variant="caption" tone="faint" style={{ paddingVertical: t.space[3] }}>{tr('me.timeZone.note')}</Text>}
            renderItem={({ item }) => (
              <PressableScale
                onPress={() => choose(item)}
                accessibilityRole="radio"
                accessibilityState={{ checked: item.selected }}
                testID={`time-zone-row-${item.key}`}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: t.space[3],
                  minHeight: 60,
                  paddingHorizontal: t.space[3],
                  paddingVertical: t.space[2],
                  marginBottom: t.space[1],
                  borderRadius: t.radius.card,
                  borderWidth: 1,
                  borderColor: item.selected ? t.colors.gold : t.colors.border,
                  backgroundColor: item.selected ? t.colors.goldSoft : t.colors.surface,
                }}
              >
                <Icon name={item.id === null ? 'navigation' : 'map-pin'} size={t.layout.icon.sm} color={item.selected ? t.colors.highlightText : t.colors.textMuted} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text weight="semibold" numberOfLines={2}>{item.title}</Text>
                  <Text variant="caption" tone="muted" numberOfLines={1}>{`${item.subtitle} · ${item.offset}`}</Text>
                </View>
                <Text tabular tone={item.selected ? 'default' : 'muted'}>{item.time}</Text>
                {item.selected ? <Icon name="check" size={t.layout.icon.sm} color={t.colors.highlightText} /> : null}
              </PressableScale>
            )}
          />
        </View>
      </Sheet>
    </>
  );
}
