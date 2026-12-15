import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, Modal, Pressable, Switch, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Text, useTheme } from '@/ui';
import { Chips } from './Chips';
import { localDayStrip } from '@enhakkore/shared';
import { memberTimeZone } from '@/core/timeZone';
import { flag } from './data';

function Sheet({ visible, title, onClose, children }: { visible: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: t.colors.background }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', padding: t.space[4], gap: t.space[3] }}>
          <Text variant="heading" style={{ flex: 1 }} accessibilityRole="header">
            {title}
          </Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={tr('common.close')} hitSlop={10} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="close" size={24} color={t.colors.text} />
          </Pressable>
        </View>
        {children}
      </SafeAreaView>
    </Modal>
  );
}

/** Searchable list of countries; "All countries" first. */
export function CountrySheet({ visible, countries, selected, onPick, onClose }: { visible: boolean; countries: { code: string; name: string }[]; selected: string; onPick: (code: string) => void; onClose: () => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const all = [{ code: '', name: tr('explore.allCountries') }, ...countries];
    return needle ? all.filter((c) => c.name.toLowerCase().includes(needle) || c.code.toLowerCase() === needle) : all;
  }, [countries, q, tr]);
  return (
    <Sheet visible={visible} title={tr('explore.country')} onClose={onClose}>
      <View style={{ paddingHorizontal: t.space[4], paddingBottom: t.space[2] }}>
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder={tr('explore.searchCountries')}
          placeholderTextColor={t.colors.textFaint}
          autoCorrect={false}
          accessibilityLabel={tr('explore.searchCountries')}
          style={{ minHeight: 48, borderRadius: t.radius.field, borderWidth: 1, borderColor: t.colors.borderStrong, backgroundColor: t.colors.surface, paddingHorizontal: t.space[3], color: t.colors.text, fontFamily: t.fonts.body, fontSize: 16 }}
        />
      </View>
      <FlatList
        data={list}
        keyExtractor={(c) => c.code || 'all'}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => {
          const on = item.code === selected;
          return (
            <Pressable
              onPress={() => onPick(item.code)}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              style={{ minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: t.space[3], paddingHorizontal: t.space[4], backgroundColor: on ? t.colors.surfaceRaised : 'transparent' }}
            >
              <Text style={{ fontSize: 20 }}>{item.code ? flag(item.code) : '🌍'}</Text>
              <Text weight={on ? 'bold' : 'regular'} style={{ flex: 1 }}>
                {item.name}
              </Text>
              {on ? <Ionicons name="checkmark" size={20} color={t.colors.highlightText} /> : null}
            </Pressable>
          );
        }}
      />
    </Sheet>
  );
}

/** A calendar day `offset` days from today on the member's clock (account time zone → phone); the API reads it in the same zone. */
function isoDay(offset: number): string {
  return localDayStrip(memberTimeZone(), offset, 1)[0]!;
}

export interface FilterValues {
  city: string;
  from: string;
  past: boolean;
}

/** City, start date and (events) past events. */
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
        const key = isoDay(i + 2);
        return { key, label: new Date(`${key}T12:00:00Z`).toLocaleDateString(i18n.language === 'sw' ? 'sw-TZ' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }) };
      }),
    ],
    [tr, i18n.language],
  );
  return (
    <Sheet visible={visible} title={tr('explore.filters')} onClose={onClose}>
      <View style={{ paddingHorizontal: t.space[4], gap: t.space[5], flex: 1 }}>
        <View style={{ gap: t.space[2] }}>
          <Text variant="label" tone="muted">
            {tr('explore.city')}
          </Text>
          {countryChosen ? (
            <Chips label={tr('explore.city')} selected={draft.city} onSelect={(city) => setDraft({ ...draft, city })} items={[{ key: '', label: tr('explore.allCities') }, ...cities.map((c) => ({ key: c.name, label: c.name, count: c.count }))]} />
          ) : (
            <Text tone="muted">{tr('explore.pickCountryFirst')}</Text>
          )}
        </View>
        {tab !== 'communities' ? (
          <View style={{ gap: t.space[2] }}>
            <Text variant="label" tone="muted">
              {tr('explore.fromDate')}
            </Text>
            <Chips label={tr('explore.fromDate')} selected={draft.from} onSelect={(from) => setDraft({ ...draft, from })} items={days} />
          </View>
        ) : null}
        {tab === 'events' ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48 }}>
            <Text>{tr('explore.includePast')}</Text>
            <Switch value={draft.past} onValueChange={(past) => setDraft({ ...draft, past })} accessibilityLabel={tr('explore.includePast')} />
          </View>
        ) : null}
        <View style={{ flex: 1 }} />
        <View style={{ gap: t.space[2], paddingBottom: t.space[4] }}>
          <Button label={tr('explore.showResults')} onPress={() => onApply(draft)} />
          <Button label={tr('explore.clearFilters')} variant="ghost" onPress={() => onApply({ city: '', from: '', past: false })} />
        </View>
      </View>
    </Sheet>
  );
}
