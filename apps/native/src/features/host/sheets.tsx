import Ionicons from '@expo/vector-icons/Ionicons';
import { CURRENCIES, type HostField } from '@enhakkore/shared';
import { Image } from 'expo-image';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Button, Text, useTheme } from '@/ui';
import { findUsernames, useManagedGroups } from './data';
import { addMinutes, validTime, type BuilderConfig, type City, type ConfigOption, type Country, type Form } from './form';
import { Chip, DayStrip, Field, Input, Label, Pill, Pills, RadioCard, Segment, Sheet, Stepper, ToggleRow, niceDate } from './parts';

export type SetForm = <K extends keyof Form>(key: K, value: Form[K]) => void;
export type Patch = (p: Partial<Form>) => void;
interface Common {
  visible: boolean;
  f: Form;
  set: SetForm;
  patch: Patch;
  errors: Record<string, string>;
  onClose: () => void;
}

const TIMES = ['06:00', '07:00', '09:00', '12:00', '15:00', '17:00', '18:00', '19:00', '20:00', '21:00'];
const LENGTHS = [60, 90, 120, 180, 240, 480];
const WEEK: [number, string][] = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];

function Done({ label, onPress }: { label?: string; onPress: () => void }) {
  const { t: tr } = useTranslation();
  return <Button label={label ?? tr('host.done')} onPress={onPress} testID="host-sheet-done" />;
}

/** "HH:MM" typed by hand, applied when valid. */
function TimeInput({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <Input
      value={draft}
      onChangeText={(s) => {
        const clean = s.replace(/[^0-9:]/g, '').slice(0, 5);
        const withColon = /^\d{3,4}$/.test(clean) ? `${clean.slice(0, clean.length - 2)}:${clean.slice(-2)}` : clean;
        setDraft(withColon);
        const padded = withColon.length === 4 ? `0${withColon}` : withColon;
        if (validTime(padded)) onChange(padded);
      }}
      keyboardType="numbers-and-punctuation"
      placeholder="HH:MM"
      accessibilityLabel={label}
      style={{ width: 96, textAlign: 'center' }}
    />
  );
}

/* --------------------------------- When --------------------------------- */

export function WhenSheet({ visible, f, set, patch, errors, onClose, isEvent, zone, sessions }: Common & { isEvent: boolean; zone: string; sessions: string[] }) {
  const { t: tr } = useTranslation();
  const t = useTheme();
  const types: [Form['scheduleType'], string][] = [['ONE_TIME', tr('host.when.once')], ['MULTI_DAY', tr('host.when.multi')], ...(isEvent ? [] : ([['RECURRING', tr('host.when.repeats')], ['ONGOING', tr('host.when.ongoing')]] as [Form['scheduleType'], string][]))];
  const doneLabel = f.scheduleType === 'RECURRING' && sessions.length ? tr('host.when.doneSessions', { count: sessions.length }) : undefined;
  return (
    <Sheet visible={visible} title={tr('host.rows.when')} onClose={onClose} footer={<Done label={doneLabel} onPress={onClose} />} testID="host-when-sheet">
      <Segment items={types} value={f.scheduleType} onChange={(v) => set('scheduleType', v)} label={tr('host.rows.when')} />
      {errors['schedule.startsAt'] ? <Text tone="danger" variant="caption" weight="semibold">{errors['schedule.startsAt']}</Text> : null}

      {!(f.scheduleType === 'RECURRING' && f.repeatEvery === 'CUSTOM') ? (
        <View style={{ gap: 8 }}>
          <Label>{f.scheduleType === 'MULTI_DAY' ? tr('host.when.firstDay') : f.scheduleType === 'ONE_TIME' ? tr('host.when.day') : tr('host.when.startsOn')}</Label>
          <DayStrip value={f.startDate} onPick={(d) => patch({ startDate: d, ...(f.endDate && f.endDate < d ? { endDate: '' } : {}) })} testID="host-day-strip" />
        </View>
      ) : null}

      <View style={{ gap: 8 }}>
        <Label>{tr('host.when.startsAt')}</Label>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          {TIMES.map((time) => (
            <Pill key={time} label={time} on={f.startTime === time} onPress={() => patch({ startTime: time, endTime: addMinutes(time, f.durationMinutes) })} />
          ))}
          <TimeInput value={f.startTime} onChange={(v) => patch({ startTime: v, endTime: addMinutes(v, f.durationMinutes) })} label={tr('host.when.exactTime')} />
        </View>
      </View>

      {f.scheduleType === 'ONE_TIME' || f.scheduleType === 'RECURRING' ? (
        <View style={{ gap: 8 }}>
          <Label>{tr('host.when.lasts')}</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {LENGTHS.map((m) => (
              <Pill key={m} label={m === 480 ? tr('host.when.allDay') : m % 60 ? tr('host.when.hm', { h: Math.floor(m / 60), m: m % 60 }) : tr('host.when.hours', { count: m / 60 })} on={f.durationMinutes === m} onPress={() => patch({ durationMinutes: m, endTime: addMinutes(f.startTime, m) })} />
            ))}
          </View>
          <Text variant="caption" tone="muted">{tr('host.when.endsAround', { time: f.endTime || addMinutes(f.startTime, f.durationMinutes) })}</Text>
        </View>
      ) : null}

      {f.scheduleType === 'MULTI_DAY' ? (
        <View style={{ gap: 8 }}>
          <Label error={errors['schedule.endsAt']}>{tr('host.when.lastDay')}</Label>
          {f.startDate ? <DayStrip value={f.endDate} from={f.startDate} onPick={(d) => set('endDate', d)} /> : <Text variant="caption" tone="muted">{tr('host.when.firstDayFirst')}</Text>}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text variant="caption" tone="muted">{tr('host.when.endsAt')}</Text>
            <TimeInput value={f.endTime} onChange={(v) => set('endTime', v)} label={tr('host.when.endsAt')} />
          </View>
        </View>
      ) : null}

      {f.scheduleType === 'RECURRING' ? (
        <View style={{ gap: 12, padding: t.space[4], borderRadius: 18, backgroundColor: t.colors.surfaceRaised }}>
          <Label>{tr('host.when.repeats')}</Label>
          <Pills
            items={[['WEEKLY', tr('host.when.weekly')], ['FORTNIGHTLY', tr('host.when.fortnightly')], ['MONTHLY', tr('host.when.monthly')], ['CUSTOM', tr('host.when.pickDates')]]}
            value={f.repeatEvery}
            onChange={(v) => set('repeatEvery', v)}
          />
          {f.repeatEvery === 'WEEKLY' || f.repeatEvery === 'FORTNIGHTLY' ? (
            <View style={{ flexDirection: 'row', gap: 4 }}>
              {WEEK.map(([day, label]) => {
                const on = f.repeatDays.includes(day);
                return (
                  <Pressable key={day} onPress={() => set('repeatDays', on ? f.repeatDays.filter((d) => d !== day) : [...f.repeatDays, day])} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={label} style={{ flex: 1, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? t.colors.primary : t.colors.surface, borderWidth: 1, borderColor: on ? t.colors.primary : t.colors.border }}>
                    <Text variant="caption" weight="semibold" style={{ color: on ? t.colors.onPrimary : t.colors.text }}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          {f.repeatEvery === 'CUSTOM' ? (
            <View style={{ gap: 8 }}>
              <Text variant="caption" tone="muted">{tr('host.when.tapDates')}</Text>
              <DayStrip
                value=""
                onPick={(d) => {
                  const next = f.customDates.includes(d) ? f.customDates.filter((x) => x !== d) : [...f.customDates, d].sort();
                  patch({ customDates: next, startDate: next[0] ?? '' });
                }}
              />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {f.customDates.map((d) => (
                  <Chip key={d} label={niceDate(d)} onRemove={() => { const next = f.customDates.filter((x) => x !== d); patch({ customDates: next, startDate: next[0] ?? '' }); }} />
                ))}
              </View>
            </View>
          ) : (
            <View style={{ gap: 6 }}>
              <Text variant="caption" tone="muted">{tr('host.when.until')}</Text>
              {f.startDate ? <DayStrip value={f.repeatUntil} from={f.startDate} onPick={(d) => set('repeatUntil', f.repeatUntil === d ? '' : d)} /> : null}
              <Text variant="caption" tone="faint">{f.repeatUntil ? niceDate(f.repeatUntil) : tr('host.when.sixMonths')}</Text>
            </View>
          )}
          {sessions.length ? (
            <View style={{ gap: 6 }}>
              <Text variant="caption" tone="muted">{tr('host.when.oneListing')}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
                {sessions.slice(0, 8).map((d) => (
                  <View key={d} style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: t.colors.surface }}>
                    <Text variant="caption" weight="semibold">{niceDate(d)}</Text>
                  </View>
                ))}
                {sessions.length > 8 ? <Text variant="caption" tone="muted">{tr('host.when.more', { count: sessions.length - 8 })}</Text> : null}
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      {f.scheduleType === 'ONGOING' ? (
        <View style={{ gap: 6 }}>
          <Label hint={tr('host.optional')}>{tr('host.when.endsOn')}</Label>
          {f.startDate ? <DayStrip value={f.endDate} from={f.startDate} onPick={(d) => set('endDate', f.endDate === d ? '' : d)} /> : null}
        </View>
      ) : null}

      <Text variant="caption" tone="faint">{tr('host.when.zone', { zone: zone.replace(/_/g, ' ') })}</Text>
    </Sheet>
  );
}

/* --------------------------------- Where --------------------------------- */

export function WhereSheet({ visible, f, set, patch, errors, onClose, isTrip, countries, cities, country }: Common & { isTrip: boolean; countries: Country[]; cities: City[]; country?: Country }) {
  const { t: tr } = useTranslation();
  const t = useTheme();
  const [pickCountry, setPickCountry] = useState(false);
  const [cq, setCq] = useState('');
  const [q, setQ] = useState('');
  const [extra, setExtra] = useState('');
  const countryHits = useMemo(() => {
    const n = cq.trim().toLowerCase();
    return (n ? countries.filter((c) => c.name.toLowerCase().includes(n)) : countries).slice(0, 40);
  }, [countries, cq]);
  const cityHits = useMemo(() => {
    const n = q.trim().toLowerCase();
    return n ? cities.filter((c) => c.name.toLowerCase().includes(n)).slice(0, 8) : [];
  }, [cities, q]);
  const cityName = f.cityName || cities.find((c) => c.id === f.cityId)?.name;

  return (
    <Sheet visible={visible} title={tr('host.rows.where')} onClose={onClose} footer={<Done onPress={onClose} />} testID="host-where-sheet">
      {!isTrip ? <Segment items={[['IN_PERSON', tr('host.where.inPerson')], ['ONLINE', tr('host.where.online')]]} value={f.mode} onChange={(v) => set('mode', v)} label={tr('host.rows.where')} /> : null}

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: t.space[3], borderRadius: 14, backgroundColor: t.colors.surfaceRaised }}>
        <Text style={{ flex: 1 }} numberOfLines={1}>{tr('host.where.country')}: <Text weight="bold">{country?.name ?? tr('host.where.notChosen')}</Text></Text>
        <Pressable onPress={() => setPickCountry((v) => !v)} accessibilityRole="button" testID="host-country-change" style={{ minHeight: 36, justifyContent: 'center', paddingHorizontal: 8 }}>
          <Text weight="semibold" style={{ textDecorationLine: 'underline' }}>{pickCountry ? tr('common.close') : tr('host.where.change')}</Text>
        </Pressable>
      </View>
      {errors['location.countryId'] ? <Text tone="danger" variant="caption" weight="semibold">{errors['location.countryId']}</Text> : null}
      {pickCountry ? (
        <View style={{ gap: 6 }}>
          <Input value={cq} onChangeText={setCq} placeholder={tr('host.where.searchCountry')} accessibilityLabel={tr('host.where.searchCountry')} autoCorrect={false} testID="host-country-search" />
          {countryHits.map((c) => (
            <Pressable key={c.id} onPress={() => { patch({ countryId: c.id, cityId: '', cityName: '', region: '', currency: c.currency || f.currency }); setPickCountry(false); setCq(''); }} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 4, borderBottomWidth: 1, borderBottomColor: t.colors.border }}>
              <Text weight={c.id === f.countryId ? 'bold' : 'regular'}>{c.name}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {f.mode === 'ONLINE' && !isTrip ? (
        <Field label={tr('host.where.onlineLabel')} hint={tr('host.where.onlineHint')} error={errors['location.onlineDetails']}>
          <Input value={f.onlineDetails} onChangeText={(v) => set('onlineDetails', v)} maxLength={500} placeholder={tr('host.where.onlinePlaceholder')} autoCapitalize="none" testID="host-online" />
        </Field>
      ) : (
        <>
          {cityName ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, paddingHorizontal: 14, borderRadius: 999, backgroundColor: t.colors.primary }}>
                <Ionicons name="location" size={14} color={t.colors.onPrimary} />
                <Text weight="semibold" style={{ color: t.colors.onPrimary }}>{cityName}</Text>
              </View>
              <Pressable onPress={() => patch({ cityId: '', cityName: '' })} accessibilityRole="button">
                <Text variant="caption" tone="muted" style={{ textDecorationLine: 'underline' }}>{tr('host.where.changeCity')}</Text>
              </Pressable>
            </View>
          ) : (
            <View style={{ gap: 6 }}>
              <Input value={q} onChangeText={setQ} editable={!!country} placeholder={country ? tr('host.where.searchCity', { country: country.name }) : tr('host.where.countryFirst')} accessibilityLabel={tr('host.where.searchCityLabel')} testID="host-city-search" />
              {cityHits.map((c) => (
                <Pressable key={c.id} onPress={() => { patch({ cityId: c.id, cityName: c.name }); setQ(''); }} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 46, borderBottomWidth: 1, borderBottomColor: t.colors.border }}>
                  <Ionicons name="business-outline" size={16} color={t.colors.textMuted} />
                  <Text weight="semibold">{c.name}</Text>
                </Pressable>
              ))}
              {q.trim().length >= 2 ? (
                <Pressable onPress={() => { set('venue', q.trim()); setQ(''); }} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 46 }}>
                  <Ionicons name="add-circle-outline" size={16} color={t.colors.textMuted} />
                  <Text weight="semibold">{tr('host.where.useAsVenue', { q: q.trim() })}</Text>
                </Pressable>
              ) : null}
            </View>
          )}
          <Field label={tr('host.where.venue')} hint={tr('host.where.venueHint')}>
            <Input value={f.venue} onChangeText={(v) => set('venue', v)} maxLength={200} placeholder={tr('host.where.venuePlaceholder')} testID="host-venue" />
          </Field>
          <Field label={tr('host.where.meeting')} hint={tr('host.where.meetingHint')} error={errors['location.meetingPoint']}>
            <Input value={f.meetingPoint} onChangeText={(v) => set('meetingPoint', v)} maxLength={200} placeholder={tr('host.where.meetingPlaceholder')} testID="host-meeting" />
          </Field>
          <View style={{ gap: 8 }}>
            <Label>{tr('host.where.morePoints')}</Label>
            {f.extraPoints.map((p, i) => <Chip key={`${p}-${i}`} label={p} onRemove={() => set('extraPoints', f.extraPoints.filter((_, j) => j !== i))} />)}
            {f.extraPoints.length < 4 ? (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Input value={extra} onChangeText={setExtra} maxLength={120} placeholder={tr('host.where.morePlaceholder')} style={{ flex: 1 }} onSubmitEditing={() => { if (extra.trim()) { set('extraPoints', [...f.extraPoints, extra.trim()]); setExtra(''); } }} />
                <Button label={tr('host.add')} variant="secondary" full={false} disabled={!extra.trim()} onPress={() => { set('extraPoints', [...f.extraPoints, extra.trim()]); setExtra(''); }} />
              </View>
            ) : null}
          </View>
          <Field label={tr('host.where.region')} hint={tr('host.optional')}>
            <Input value={f.region} onChangeText={(v) => set('region', v)} maxLength={120} />
          </Field>
          <Field label={tr('host.where.directions')} hint={tr('host.where.directionsHint')}>
            <Input value={f.directions} onChangeText={(v) => set('directions', v)} maxLength={800} multiline />
          </Field>
          <View style={{ gap: 8, padding: t.space[4], borderRadius: 18, borderWidth: 1, borderColor: t.colors.border }}>
            <Field label={`🔒 ${tr('host.where.private')}`} hint={tr('host.where.privateHint')}>
              <Input value={f.privateLocation} onChangeText={(v) => set('privateLocation', v)} maxLength={300} placeholder={tr('host.where.privatePlaceholder')} testID="host-private-location" />
            </Field>
          </View>
        </>
      )}
    </Sheet>
  );
}

/* ------------------------------ Participation ------------------------------ */

export function JoinSheet({ visible, f, set, errors, onClose, isTrip, option, paidRefusal, reviewed }: Common & { isTrip: boolean; option: ConfigOption; paidRefusal: string | null; reviewed: boolean }) {
  const { t: tr } = useTranslation();
  const t = useTheme();
  const [more, setMore] = useState(!!(f.minParticipants || f.ageRestriction || f.eligibility));
  const [curOpen, setCurOpen] = useState(false);
  const visibility = option.visibility ?? 'ANY';
  const modes = ([['OPEN', tr('host.join.open'), tr('host.join.openBody')], ['APPROVAL', tr('host.join.approval'), tr('host.join.approvalBody')], ['INVITE', tr('host.join.invite'), tr('host.join.inviteBody')]] as const).filter(([v]) => (visibility === 'PUBLIC' ? v !== 'INVITE' : visibility === 'PRIVATE' ? v === 'INVITE' : true) && !(option.destination === 'EVENT' && v === 'APPROVAL'));
  // Repair 5 (J-7): events register instantly, so "You approve each person" is not offered for them.
  const currencies = Object.keys(CURRENCIES);
  return (
    <Sheet visible={visible} title={tr('host.rows.join')} onClose={onClose} footer={<Done onPress={onClose} />} testID="host-join-sheet">
      <Segment items={[['FREE', tr('host.join.free')], ['PAID', tr('host.join.paid')]]} value={f.paid ? 'PAID' : 'FREE'} onChange={(v) => set('paid', v === 'PAID')} label={tr('host.join.price')} />
      {f.paid && paidRefusal ? <View style={{ padding: t.space[3], borderRadius: 14, backgroundColor: t.colors.dangerSurface }}><Text tone="danger">{paidRefusal}</Text></View> : null}
      {f.paid && !paidRefusal ? (
        <View style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
            <View style={{ gap: 8 }}>
              <Label>{tr('host.join.currency')}</Label>
              <Pressable onPress={() => setCurOpen((v) => !v)} accessibilityRole="button" accessibilityLabel={tr('host.join.currency')} style={{ minHeight: 48, minWidth: 88, borderRadius: 14, borderWidth: 1, borderColor: t.colors.borderStrong, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 4, backgroundColor: t.colors.surface }}>
                <Text weight="bold">{f.currency}</Text>
                <Ionicons name="chevron-down" size={14} color={t.colors.text} />
              </Pressable>
            </View>
            <View style={{ flex: 1 }}>
              <Field label={isTrip ? tr('host.join.pricePerson') : tr('host.join.price')} error={errors['participation.price']}>
                <Input value={f.price} onChangeText={(v) => set('price', v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" placeholder="0" testID="host-price" />
              </Field>
            </View>
          </View>
          {curOpen ? <Pills items={currencies.map((c) => [c, c] as [string, string])} value={f.currency} onChange={(c) => { set('currency', c); setCurOpen(false); }} /> : null}
          {!isTrip ? (
            <Field label={tr('host.join.howPay')} hint={tr('host.join.howPayHint')} error={errors['participation.paymentInstructions']}>
              <Input value={f.paymentInstructions} onChangeText={(v) => set('paymentInstructions', v)} maxLength={1000} multiline placeholder={tr('host.join.howPayPlaceholder')} testID="host-pay" />
            </Field>
          ) : null}
          {reviewed ? <Text variant="caption" style={{ color: t.colors.warning }}>{tr('host.join.paidReviewed')}</Text> : null}
        </View>
      ) : null}

      {!isTrip ? (
        <>
          <View style={{ gap: 8 }}>
            <Label>{tr('host.join.who')}</Label>
            {modes.map(([v, title, body]) => <RadioCard key={v} title={title} body={body} on={f.joinMode === v} onPress={() => set('joinMode', v)} testID={`host-join-${v}`} />)}
          </View>
          <View style={{ gap: 8 }}>
            <Label error={errors['participation.capacity']}>{tr('host.join.places')}</Label>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Stepper value={f.capacity ? Number(f.capacity) : null} onChange={(v) => set('capacity', v == null ? '' : String(v))} label={tr('host.join.places')} testID="host-capacity" />
              <Pill label={tr('host.join.noLimit')} on={!f.capacity} onPress={() => set('capacity', '')} />
            </View>
            {f.capacity ? <ToggleRow label={tr('host.join.waitlist')} hint={tr('host.join.waitlistHint')} value={f.waitlist} onChange={(v) => set('waitlist', v)} /> : null}
          </View>
        </>
      ) : null}

      {option.adultsOnly ? <View style={{ padding: t.space[3], borderRadius: 14, backgroundColor: t.colors.surfaceRaised }}><Text weight="semibold">{tr('host.join.adults')}</Text></View> : null}
      {option.minAge && !option.adultsOnly ? <Text variant="caption" tone="muted">{tr('host.join.minAge', { age: option.minAge })}</Text> : null}
      {more ? (
        <View style={{ gap: 12 }}>
          {!isTrip ? (
            <Field label={tr('host.join.minimum')} hint={tr('host.optional')}>
              <Input value={f.minParticipants} onChangeText={(v) => set('minParticipants', v.replace(/[^0-9]/g, ''))} keyboardType="number-pad" />
            </Field>
          ) : null}
          {!option.adultsOnly ? (
            <Field label={tr('host.join.age')} hint={tr('host.optional')}>
              <Input value={f.ageRestriction} onChangeText={(v) => set('ageRestriction', v)} maxLength={60} placeholder="16+" />
            </Field>
          ) : null}
          <Field label={tr('host.join.forWho')} hint={tr('host.optional')}>
            <Input value={f.eligibility} onChangeText={(v) => set('eligibility', v)} maxLength={500} placeholder={tr('host.join.forWhoPlaceholder')} />
          </Field>
        </View>
      ) : (
        <Pressable onPress={() => setMore(true)} accessibilityRole="button" style={{ minHeight: 40, justifyContent: 'center' }}>
          <Text weight="semibold" style={{ textDecorationLine: 'underline' }}>{tr('host.join.moreLink')}</Text>
        </Pressable>
      )}
    </Sheet>
  );
}

/* ---------------------------------- Host ---------------------------------- */

export function HostSheet({ visible, f, set, errors, onClose, isTrip }: Common & { isTrip: boolean }) {
  const { t: tr } = useTranslation();
  const t = useTheme();
  const groups = useManagedGroups(visible && f.hostType !== 'INDIVIDUAL');
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ username: string; firstName: string }[]>([]);
  const [showPhone, setShowPhone] = useState(!!f.organiserPhone);

  useEffect(() => {
    const needle = q.trim().replace(/^@/, '');
    if (needle.length < 2) return setFound([]);
    const timer = setTimeout(() => {
      findUsernames(needle).then(setFound).catch(() => setFound([]));
    }, 300);
    return () => clearTimeout(timer);
  }, [q]);

  const add = (username: string) => {
    const u = username.trim().replace(/^@/, '').toLowerCase();
    if (u && !f.coHosts.includes(u) && f.coHosts.length < 5) set('coHosts', [...f.coHosts, u]);
    setQ('');
    setFound([]);
  };

  return (
    <Sheet visible={visible} title={tr('host.rows.host')} onClose={onClose} footer={<Done onPress={onClose} />} testID="host-host-sheet">
      <View style={{ gap: 8 }}>
        <Label>{tr('host.hostBy.title')}</Label>
        <Pills
          items={[['INDIVIDUAL', tr('host.hostBy.me')], ['COMMUNITY', tr('host.hostBy.community')], ['CLUB', tr('host.hostBy.club')], ['ORGANISATION', tr('host.hostBy.org')]]}
          value={f.hostType}
          onChange={(v) => set('hostType', v)}
        />
      </View>
      {f.hostType !== 'INDIVIDUAL' ? (
        <>
          {groups.data?.length ? (
            <View style={{ gap: 8 }}>
              <Label hint={tr('host.hostBy.groupsHint')}>{tr('host.hostBy.groups')}</Label>
              <Pills
                items={[['', tr('host.hostBy.none')], ...groups.data.map((g) => [g.id, g.name] as [string, string])]}
                value={f.communityId}
                onChange={(v) => {
                  set('communityId', v);
                  const g = groups.data?.find((x) => x.id === v);
                  if (g && !f.displayName) set('displayName', g.name);
                }}
              />
            </View>
          ) : null}
          <Field label={tr('host.hostBy.name')} error={errors['host.displayName']}>
            <Input value={f.displayName} onChangeText={(v) => set('displayName', v)} maxLength={120} placeholder={tr('host.hostBy.namePlaceholder')} />
          </Field>
        </>
      ) : null}

      {!isTrip ? (
        <View style={{ gap: 8 }}>
          <Label hint={tr('host.hostBy.coHostsHint')} error={errors['host.coHostUsernames']}>{tr('host.hostBy.coHosts')}</Label>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {f.coHosts.map((u) => <Chip key={u} label={`@${u}`} onRemove={() => set('coHosts', f.coHosts.filter((x) => x !== u))} />)}
          </View>
          {f.coHosts.length < 5 ? (
            <>
              <Input value={q} onChangeText={setQ} autoCapitalize="none" autoCorrect={false} placeholder={tr('host.hostBy.search')} accessibilityLabel={tr('host.hostBy.search')} onSubmitEditing={() => { if (q.trim().length >= 2) add(q); }} testID="host-cohost-search" />
              {found.map((p) => (
                <Pressable key={p.username} onPress={() => add(p.username)} accessibilityRole="button" style={{ minHeight: 48, justifyContent: 'center', borderBottomWidth: 1, borderBottomColor: t.colors.border }}>
                  <Text weight="semibold">@{p.username}</Text>
                  <Text variant="caption" tone="muted">{p.firstName}</Text>
                </Pressable>
              ))}
            </>
          ) : null}
        </View>
      ) : null}

      <View style={{ gap: 8, padding: t.space[4], borderRadius: 18, backgroundColor: t.colors.surfaceRaised }}>
        <Text weight="semibold">{tr('host.hostBy.contact')}</Text>
        <Text variant="caption" tone="muted">{tr('host.hostBy.contactBody')}</Text>
        {showPhone ? (
          <Field label={tr('host.hostBy.phone')} hint={tr('host.hostBy.phoneHint')} error={errors['host.organiserPhone']}>
            <Input value={f.organiserPhone} onChangeText={(v) => set('organiserPhone', v)} maxLength={30} keyboardType="phone-pad" placeholder="+255…" />
          </Field>
        ) : (
          <Pressable onPress={() => setShowPhone(true)} accessibilityRole="button" style={{ minHeight: 36, justifyContent: 'center' }}>
            <Text variant="caption" weight="semibold" style={{ textDecorationLine: 'underline' }}>{tr('host.hostBy.otherPhone')}</Text>
          </Pressable>
        )}
      </View>
    </Sheet>
  );
}

/* ------------------------------ Extra questions ------------------------------ */

function DetailInput({ field: fd, value, onChange, missing }: { field: HostField; value: unknown; onChange: (v: unknown) => void; missing: boolean }) {
  const { t: tr } = useTranslation();
  const [draft, setDraft] = useState('');
  const err = missing ? tr('host.required') : undefined;
  if (fd.type === 'toggle') return <ToggleRow label={fd.label} hint={fd.help} value={!!value} onChange={onChange} testID={`host-field-${fd.key}`} />;
  if (fd.type === 'chips' || fd.type === 'select') {
    const list = Array.isArray(value) ? (value as string[]) : typeof value === 'string' && value ? [value] : [];
    const multi = fd.type === 'chips';
    return (
      <Field label={fd.label} hint={fd.help} error={err}>
        <Pills items={(fd.options ?? []).map((o) => [o, o] as [string, string])} value={list} onChange={(o) => onChange(multi ? (list.includes(o) ? list.filter((x) => x !== o) : [...list, o]) : list.includes(o) ? '' : o)} testPrefix={`host-field-${fd.key}`} />
      </Field>
    );
  }
  if (fd.type === 'number') {
    return (
      <Field label={`${fd.label}${fd.unit ? ` (${fd.unit})` : ''}`} hint={fd.help} error={err}>
        <Stepper value={typeof value === 'number' ? value : null} onChange={(v) => onChange(v ?? undefined)} min={fd.min ?? 0} max={fd.max ?? 100000} placeholder={fd.placeholder ?? '0'} label={fd.label} testID={`host-field-${fd.key}`} />
      </Field>
    );
  }
  if (fd.type === 'list') {
    const list = Array.isArray(value) ? (value as string[]) : [];
    const add = () => {
      const v = draft.trim();
      if (v && !list.includes(v) && list.length < 30) onChange([...list, v]);
      setDraft('');
    };
    return (
      <Field label={fd.label} hint={fd.help} error={err}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Input value={draft} onChangeText={setDraft} placeholder={fd.placeholder} onSubmitEditing={add} style={{ flex: 1 }} accessibilityLabel={fd.label} testID={`host-field-${fd.key}`} />
          <Button label={tr('host.add')} variant="secondary" full={false} onPress={add} disabled={!draft.trim()} />
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {list.map((v) => <Chip key={v} label={v} onRemove={() => onChange(list.filter((x) => x !== v))} />)}
        </View>
      </Field>
    );
  }
  return (
    <Field label={fd.label} hint={fd.help} error={err}>
      <Input value={typeof value === 'string' ? value : ''} onChangeText={onChange} placeholder={fd.placeholder} multiline={fd.type === 'textarea'} testID={`host-field-${fd.key}`} />
    </Field>
  );
}

export function FieldSheet({ visible, field, value, onChange, onClose, missing }: { visible: boolean; field: HostField | null; value: unknown; onChange: (v: unknown) => void; onClose: () => void; missing: boolean }) {
  return (
    <Sheet visible={visible} title={field?.label ?? ''} onClose={onClose} footer={<Done onPress={onClose} />} testID="host-field-sheet">
      {field ? <DetailInput field={field} value={value} onChange={onChange} missing={missing} /> : null}
    </Sheet>
  );
}

/* ---------------------------------- Trips ---------------------------------- */

export function TripSheet({ visible, f, set, errors, onClose, config }: Common & { config: BuilderConfig }) {
  const { t: tr } = useTranslation();
  const t = useTheme();
  const [d, setD] = useState({ startDate: '', endDate: '', capacity: '12' });
  const [q, setQ] = useState('');
  const dests = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (n ? config.destinations.filter((x) => `${x.name} ${x.region ?? ''}`.toLowerCase().includes(n)) : config.destinations).slice(0, 30);
  }, [config.destinations, q]);
  const chosen = config.destinations.find((x) => x.id === f.tripDestinationId);
  return (
    <Sheet visible={visible} title={tr('host.rows.trip')} onClose={onClose} footer={<Done onPress={onClose} />} testID="host-trip-sheet">
      <Field label={tr('host.trip.destination')} error={errors['trip.destinationId']}>
        {chosen ? <Chip label={`${chosen.name}${chosen.region ? `, ${chosen.region}` : ''}`} onRemove={() => set('tripDestinationId', '')} /> : (
          <View style={{ gap: 6 }}>
            <Input value={q} onChangeText={setQ} placeholder={tr('host.trip.searchDestination')} accessibilityLabel={tr('host.trip.destination')} />
            {dests.map((x) => (
              <Pressable key={x.id} onPress={() => set('tripDestinationId', x.id)} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center', borderBottomWidth: 1, borderBottomColor: t.colors.border }}>
                <Text weight="semibold">{x.name}{x.region ? `, ${x.region}` : ''}</Text>
              </Pressable>
            ))}
          </View>
        )}
      </Field>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View style={{ flex: 1 }}><Field label={tr('host.trip.days')}><Input value={f.durationDays} onChangeText={(v) => set('durationDays', v.replace(/[^0-9]/g, ''))} keyboardType="number-pad" /></Field></View>
        <View style={{ flex: 1 }}><Field label={tr('host.trip.nights')}><Input value={f.durationNights} onChangeText={(v) => set('durationNights', v.replace(/[^0-9]/g, ''))} keyboardType="number-pad" /></Field></View>
      </View>
      <View style={{ gap: 8 }}>
        <Label>{tr('host.trip.style')}</Label>
        <Segment items={[['BUDGET', tr('host.trip.budget')], ['COMFORT', tr('host.trip.comfort')], ['LUXURY', tr('host.trip.luxury')]]} value={f.tripStyle} onChange={(v) => set('tripStyle', v)} label={tr('host.trip.style')} />
      </View>
      <View style={{ gap: 10 }}>
        <Label hint={tr('host.trip.departuresHint')} error={errors['trip.departures']}>{tr('host.trip.departures')}</Label>
        <View style={{ gap: 10, padding: t.space[3], borderRadius: 18, backgroundColor: t.colors.surfaceRaised }}>
          <Text variant="caption" tone="muted">{tr('host.trip.leaves')}{d.startDate ? ` · ${niceDate(d.startDate)}` : ''}</Text>
          <DayStrip value={d.startDate} onPick={(x) => setD({ ...d, startDate: x, endDate: d.endDate && d.endDate < x ? '' : d.endDate })} />
          <Text variant="caption" tone="muted">{tr('host.trip.returns')}{d.endDate ? ` · ${niceDate(d.endDate)}` : ''}</Text>
          {d.startDate ? <DayStrip value={d.endDate} from={d.startDate} onPick={(x) => setD({ ...d, endDate: x })} /> : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text variant="caption" tone="muted">{tr('host.trip.seats')}</Text>
            <Stepper value={Number(d.capacity) || null} onChange={(v) => setD({ ...d, capacity: String(v ?? 1) })} max={200} label={tr('host.trip.seats')} />
          </View>
          <Button
            label={tr('host.trip.addDeparture')}
            disabled={!d.startDate || !d.endDate || d.endDate < d.startDate}
            onPress={() => {
              set('departures', [...f.departures, d].sort((a, b) => a.startDate.localeCompare(b.startDate)));
              setD({ startDate: '', endDate: '', capacity: d.capacity });
            }}
          />
        </View>
        {f.departures.map((x, i) => <Chip key={`${x.startDate}-${i}`} label={`${niceDate(x.startDate)} → ${niceDate(x.endDate)} · ${tr('host.trip.seatsCount', { count: Number(x.capacity) || 0 })}`} onRemove={() => set('departures', f.departures.filter((_, j) => j !== i))} />)}
      </View>
    </Sheet>
  );
}

/* --------------------------- Requirements & options --------------------------- */

export function MoreSheet({ visible, f, set, onClose, isTrip }: Common & { isTrip: boolean }) {
  const { t: tr } = useTranslation();
  const [tag, setTag] = useState('');
  const addTag = () => {
    const v = tag.trim().replace(/^#/, '');
    if (v && !f.tags.includes(v) && f.tags.length < 10) set('tags', [...f.tags, v]);
    setTag('');
  };
  return (
    <Sheet visible={visible} title={tr('host.rows.more')} onClose={onClose} footer={<Done onPress={onClose} />} testID="host-more-sheet">
      <Field label={tr('host.more.requirements')} hint={tr('host.optional')}>
        <Input value={f.requirements} onChangeText={(v) => set('requirements', v)} maxLength={1000} multiline placeholder={tr('host.more.requirementsPlaceholder')} />
      </Field>
      <Field label={tr('host.more.cancellation')} hint={tr('host.optional')}>
        <Input value={f.cancellationTerms} onChangeText={(v) => set('cancellationTerms', v)} maxLength={2000} multiline />
      </Field>
      <Field label={tr('host.more.tags')} hint={tr('host.more.tagsHint')}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Input value={tag} onChangeText={setTag} maxLength={40} placeholder={tr('host.more.tagPlaceholder')} onSubmitEditing={addTag} style={{ flex: 1 }} autoCapitalize="none" />
          <Button label={tr('host.add')} variant="secondary" full={false} onPress={addTag} disabled={!tag.trim()} />
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>{f.tags.map((x) => <Chip key={x} label={`#${x}`} onRemove={() => set('tags', f.tags.filter((y) => y !== x))} />)}</View>
      </Field>
      {!isTrip ? (
        <>
          <ToggleRow label={tr('host.more.chat')} hint={tr('host.more.chatHint')} value={f.chatEnabled} onChange={(v) => set('chatEnabled', v)} testID="host-chat" />
          <ToggleRow label={tr('host.more.attendees')} hint={tr('host.more.attendeesHint')} value={f.attendeesVisible} onChange={(v) => set('attendeesVisible', v)} />
          <View style={{ gap: 8 }}>
            <Label>{tr('host.more.checkIn')}</Label>
            <Pills items={[['NONE', tr('host.more.checkNone')], ['QR', tr('host.more.checkQr')], ['MANUAL', tr('host.more.checkManual')]]} value={f.verification} onChange={(v) => set('verification', v)} />
          </View>
        </>
      ) : null}
      <Field label={tr('host.more.video')} hint={tr('host.optional')}>
        <Input value={f.videoUrl} onChangeText={(v) => set('videoUrl', v.trim())} autoCapitalize="none" keyboardType="url" placeholder="https://" />
      </Field>
    </Sheet>
  );
}

/* --------------------------------- Kinds --------------------------------- */

export function KindSheet({ visible, options, current, onPick, onClose }: { visible: boolean; options: ConfigOption[]; current: string; onPick: (o: ConfigOption) => void; onClose: () => void }) {
  const { t: tr } = useTranslation();
  return (
    <Sheet visible={visible} title={tr('host.changeKind')} onClose={onClose} testID="host-kind-sheet">
      <KindGrid options={options} current={current} onPick={onPick} />
    </Sheet>
  );
}

export function KindGrid({ options, current, onPick }: { options: ConfigOption[]; current?: string; onPick: (o: ConfigOption) => void }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
      {options.map((o) => {
        const on = o.key === current;
        return (
          <Pressable
            key={o.key}
            onPress={() => onPick(o)}
            accessibilityRole="button"
            accessibilityLabel={o.label}
            testID={`host-kind-${o.key}`}
            style={({ pressed }) => ({ width: '47.5%', minHeight: 104, padding: t.space[3], borderRadius: 20, justifyContent: 'space-between', borderWidth: 1.5, borderColor: on ? t.colors.primary : t.colors.border, backgroundColor: on ? t.colors.surfaceRaised : t.colors.surface, transform: [{ scale: pressed ? 0.98 : 1 }] })}
          >
            <Text style={{ fontSize: 26 }}>{o.icon}</Text>
            <View>
              <Text weight="bold" numberOfLines={1}>{o.label}</Text>
              {o.blurb ? <Text variant="caption" tone="muted" numberOfLines={2}>{o.blurb}</Text> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

/* --------------------------------- Photos --------------------------------- */

export function GalleryStrip({ urls, onRemove, onAdd, busy }: { urls: string[]; onRemove: (u: string) => void; onAdd: () => void; busy: boolean }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {urls.map((u) => (
        <View key={u} style={{ width: 76, height: 76, borderRadius: 14, overflow: 'hidden', backgroundColor: t.colors.surfaceRaised }}>
          <Image source={{ uri: u }} style={{ width: '100%', height: '100%' }} contentFit="cover" accessibilityIgnoresInvertColors />
          <Pressable onPress={() => onRemove(u)} accessibilityRole="button" accessibilityLabel={tr('host.removePhoto')} hitSlop={6} style={{ position: 'absolute', right: 4, top: 4, width: 22, height: 22, borderRadius: 11, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="close" size={13} color="#fff" />
          </Pressable>
        </View>
      ))}
      {urls.length < 12 ? (
        <Pressable onPress={onAdd} disabled={busy} accessibilityRole="button" accessibilityLabel={tr('host.addPhotos')} testID="host-gallery-add" style={{ width: 76, height: 76, borderRadius: 14, borderWidth: 1, borderStyle: 'dashed', borderColor: t.colors.borderStrong, alignItems: 'center', justifyContent: 'center' }}>
          {busy ? <ActivityIndicator color={t.colors.primary} /> : <Ionicons name="images-outline" size={22} color={t.colors.textMuted} />}
        </Pressable>
      ) : null}
    </View>
  );
}
