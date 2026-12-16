import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, View } from 'react-native';
import { Button, Chip, FilterChips, GutterContext, Icon, PressableScale, SearchField, Sheet, Text, useTheme } from '@/ui';
import { flag } from './data';

/** Past this many countries the sheet fills the screen and gets a search field. */
const SEARCH_FROM = 8;

/**
 * Pick a country: "All countries" first, then every published country. A long
 * list fills the screen and can be searched by name or by code ("TZ").
 */
export function CountrySheet({ visible, countries, selected, onPick, onClose }: { visible: boolean; countries: { code: string; name: string }[]; selected: string; onPick: (code: string) => void; onClose: () => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [q, setQ] = useState('');
  const long = countries.length > SEARCH_FROM;
  // Each time the sheet opens it starts from the whole list.
  useEffect(() => {
    if (visible) setQ('');
  }, [visible]);
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const anywhere = { code: '', name: tr('explore.allCountries') };
    if (needle) return [anywhere, ...countries].filter((c) => c.name.toLowerCase().includes(needle) || c.code.toLowerCase() === needle);
    // In a long list the country in use comes right after "All countries", so it is in view when the sheet opens.
    const current = long && selected ? countries.find((c) => c.code === selected) : undefined;
    return current ? [anywhere, current, ...countries.filter((c) => c.code !== selected)] : [anywhere, ...countries];
  }, [countries, q, tr, long, selected]);

  const row = (item: { code: string; name: string }) => {
    const on = item.code === selected;
    return (
      <PressableScale
        key={item.code || 'all'}
        onPress={() => onPick(item.code)}
        accessibilityRole="button"
        accessibilityState={{ selected: on }}
        testID={`explore-country-${item.code || 'all'}`}
        style={{
          minHeight: 52,
          flexDirection: 'row',
          alignItems: 'center',
          gap: t.space[3],
          paddingHorizontal: t.space[3],
          borderRadius: t.radius.field,
          backgroundColor: on ? t.colors.goldSoft : 'transparent',
        }}
      >
        <View style={{ width: 28, alignItems: 'center' }}>
          {item.code ? (
            <Text variant="heading" accessible={false}>
              {flag(item.code)}
            </Text>
          ) : (
            <Icon name="globe" size={t.layout.icon.lg} color={on ? t.colors.gold : t.colors.textMuted} />
          )}
        </View>
        <Text weight={on ? 'semibold' : 'regular'} numberOfLines={1} style={{ flex: 1 }}>
          {item.name}
        </Text>
        {on ? <Icon name="check" size={t.layout.icon.md} color={t.colors.gold} /> : null}
      </PressableScale>
    );
  };

  return (
    <Sheet visible={visible} title={tr('explore.country')} onClose={onClose} snap={long ? 'full' : 'auto'} scroll={!long} keyboard={long} testID="explore-country-sheet">
      <GutterContext.Provider value={t.layout.gutter}>
        {long ? (
          <View style={{ flex: 1, gap: t.space[3] }}>
            <SearchField value={q} onChangeText={setQ} placeholder={tr('explore.searchCountries')} clearLabel={tr('explore.clearSearch')} shape="rounded" testID="explore-country-search" />
            <FlatList
              data={list}
              keyExtractor={(c) => c.code || 'all'}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              initialNumToRender={14}
              style={{ flex: 1, marginHorizontal: -t.space[2] }}
              contentContainerStyle={{ gap: 2, paddingHorizontal: t.space[2], paddingBottom: t.space[4] }}
              renderItem={({ item }) => row(item)}
              ListEmptyComponent={
                <Text tone="muted" style={{ paddingVertical: t.space[4], textAlign: 'center' }}>
                  {tr('explore.noCountries')}
                </Text>
              }
            />
          </View>
        ) : (
          <View style={{ gap: 2, marginHorizontal: -t.space[2] }}>{list.map(row)}</View>
        )}
      </GutterContext.Provider>
    </Sheet>
  );
}

function isoDay(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export interface FilterValues {
  city: string;
  from: string;
  past: boolean;
}

/** One group of choices in the filters sheet: a short label over its chips. */
function Group({ label, children }: { label: string; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space[2] }}>
      <Text variant="label" weight="semibold" tone="muted" accessibilityRole="header">
        {label}
      </Text>
      {children}
    </View>
  );
}

/** City, start date and (events) past events, all tap-to-pick; nothing applies until "Show results". */
export function FiltersSheet({
  visible,
  tab,
  cities,
  countryChosen,
  values,
  onApply,
  onClose,
}: {
  visible: boolean;
  tab: 'activities' | 'communities' | 'events';
  cities: { name: string; count: number }[];
  countryChosen: boolean;
  values: FilterValues;
  onApply: (values: FilterValues) => void;
  onClose: () => void;
}) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const [draft, setDraft] = useState(values);
  // Each time the sheet opens it starts from the filters in use.
  useEffect(() => {
    if (visible) setDraft(values);
  }, [visible, values]);
  const days = useMemo(
    () => [
      { key: '', label: tr('explore.anyDate') },
      { key: isoDay(0), label: tr('explore.today') },
      { key: isoDay(1), label: tr('explore.tomorrow') },
      ...Array.from({ length: 12 }, (_, i) => {
        const d = new Date();
        d.setDate(d.getDate() + i + 2);
        return { key: isoDay(i + 2), label: d.toLocaleDateString(i18n.language === 'sw' ? 'sw-TZ' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) };
      }),
    ],
    [tr, i18n.language],
  );
  const cityChoices = [{ name: '', label: tr('explore.allCities'), count: 0 }, ...cities.map((c) => ({ name: c.name, label: c.name, count: c.count }))];

  return (
    <Sheet
      visible={visible}
      title={tr('explore.filters')}
      onClose={onClose}
      testID="explore-filters-sheet"
      footer={
        <>
          <Button label={tr('explore.showResults')} onPress={() => onApply(draft)} testID="explore-filters-apply" />
          <Button label={tr('explore.clearFilters')} variant="ghost" onPress={() => onApply({ city: '', from: '', past: false })} testID="explore-filters-clear" />
        </>
      }
    >
      <GutterContext.Provider value={t.layout.gutter}>
        <View style={{ gap: t.space[6], paddingTop: t.space[1] }}>
          <Group label={tr('explore.city')}>
            {countryChosen ? (
              <View accessibilityRole="radiogroup" accessibilityLabel={tr('explore.city')} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
                {cityChoices.map((c) => (
                  <Chip
                    key={c.name || 'all'}
                    label={c.label}
                    count={c.count > 0 ? c.count : undefined}
                    icon={c.name ? undefined : 'map-pin'}
                    selected={draft.city === c.name}
                    accessibilityRole="radio"
                    haptic="selection"
                    onPress={() => setDraft({ ...draft, city: c.name })}
                    testID={`explore-city-${c.name || 'all'}`}
                  />
                ))}
              </View>
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
                <Icon name="info" size={t.layout.icon.sm} color={t.colors.textMuted} />
                <Text tone="muted" style={{ flex: 1 }}>
                  {tr('explore.pickCountryFirst')}
                </Text>
              </View>
            )}
          </Group>
          {tab !== 'communities' ? (
            <Group label={tr('explore.fromDate')}>
              <FilterChips label={tr('explore.fromDate')} selected={draft.from} onSelect={(from) => setDraft({ ...draft, from })} items={days} testID="explore-days" />
            </Group>
          ) : null}
          {tab === 'events' ? (
            <Group label={tr('explore.pastEvents')}>
              <View style={{ flexDirection: 'row' }}>
                <Chip
                  label={tr('explore.includePast')}
                  icon={draft.past ? 'check' : 'clock'}
                  selected={draft.past}
                  accessibilityRole="checkbox"
                  haptic="selection"
                  onPress={() => setDraft({ ...draft, past: !draft.past })}
                  testID="explore-past"
                />
              </View>
            </Group>
          ) : null}
        </View>
      </GutterContext.Provider>
    </Sheet>
  );
}
