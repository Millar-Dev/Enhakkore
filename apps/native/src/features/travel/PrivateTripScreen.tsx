import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { type ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ApiError } from '@enhakkore/api-client';
import { errorMessage } from '@/core/errors';
import { openLink } from '@/core/links';
import { useSession } from '@/core/session/SessionProvider';
import { Button, OfflineBanner, Text, TextField, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { lightTap } from '@/ui/motion';
import { ChoiceChips, Note, OptionCard, Stepper } from '../happenings/kit';
import { TRIP_ACTIVITIES, TRIP_NIGHTS, TRIP_STAYS, TRIP_STYLES, daysLeftIn, isoDate, monthsAhead, privateTripProblem, sendPrivateTrip, type PrivateTripForm } from './privateTrip';
import { tripWhatsApp, useSite } from './data';

/**
 * Private and custom trips, in the app (the website's /private-trips): where,
 * when, how many, how you like to travel, and how to reach you. Dates and
 * choices are tap-to-pick. It is a request, not a booking: the team passes
 * it to operators who run that route.
 */
export function PrivateTripScreen({ destination }: { destination?: string }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const { user } = useSession();
  const site = useSite();
  const locale = i18n.language === 'sw' ? 'sw-TZ' : 'en-GB';
  const months = useMemo(() => monthsAhead(), []);
  const [month, setMonth] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<{ reference: string; message?: string } | null>(null);
  const [f, setF] = useState<PrivateTripForm>({
    destination: destination ?? '',
    startDate: '',
    nights: null,
    travellers: 2,
    budget: '',
    style: 'COMFORT',
    accommodation: '',
    activities: [],
    notes: '',
    name: user?.name ?? '',
    email: user?.email ?? '',
    phone: user?.phone ?? '',
  });
  const set = <K extends keyof PrivateTripForm>(key: K, value: PrivateTripForm[K]) => setF((x) => ({ ...x, [key]: value }));
  const wa = tripWhatsApp(site.data, f.destination || null, 'privateTrip');

  const submit = async () => {
    const issue = privateTripProblem(f);
    if (issue) return setProblem(tr(`listing.privateTrip.problem.${issue}`));
    setBusy(true);
    setProblem(null);
    try {
      const r = await sendPrivateTrip(f);
      setDone({ reference: r.reference, message: r.message });
    } catch (error) {
      setProblem(error instanceof ApiError ? Object.values(error.fields ?? {})[0] ?? error.message : errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const header = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2] }}>
      <BackButton />
      <Text variant="heading" accessibilityRole="header" style={{ flex: 1 }}>{tr('listing.privateTrip.title')}</Text>
    </View>
  );

  if (done) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: t.colors.background }} testID="private-trip-done">
        {header}
        <ScrollView contentContainerStyle={{ padding: t.space[4], gap: t.space[4] }}>
          <View style={{ borderRadius: 28, padding: t.space[6], gap: t.space[3], alignItems: 'center', backgroundColor: t.colors.header }}>
            <Ionicons name="checkmark-circle" size={56} color={t.colors.gradientStart} />
            <Text variant="title" weight="bold" center style={{ color: 'white' }}>{tr('listing.privateTrip.doneTitle')}</Text>
            <Text center style={{ color: 'rgba(255,255,255,0.8)' }}>{done.message ?? tr('listing.privateTrip.doneBody')}</Text>
            <Text variant="caption" weight="bold" style={{ color: t.colors.gradientStart, letterSpacing: 1.2 }}>{`${tr('listing.register.reference').toUpperCase()} · ${done.reference}`}</Text>
          </View>
          {(['1', '2', '3', '4'] as const).map((n) => (
            <View key={n} style={{ flexDirection: 'row', gap: t.space[3], alignItems: 'flex-start' }}>
              <View style={{ width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.accent }}><Text variant="caption" weight="bold">{n}</Text></View>
              <Text style={{ flex: 1 }} tone="muted">{tr(`listing.privateTrip.next${n}`)}</Text>
            </View>
          ))}
          <Button label={tr('listing.privateTrip.another')} variant="secondary" onPress={() => setDone(null)} />
          <Button label={tr('listing.privateTrip.backToTravel')} variant="ghost" onPress={() => (router.canGoBack() ? router.back() : router.replace('/travel' as never))} />
        </ScrollView>
      </SafeAreaView>
    );
  }

  const chosenMonth = month === null ? null : months[month]!;
  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: t.colors.background }} testID="private-trip">
      <OfflineBanner />
      {header}
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: t.space[4], gap: t.space[4], paddingBottom: t.space[8] }}>
          <View style={{ borderRadius: 24, padding: t.space[5], gap: t.space[2], backgroundColor: t.colors.header }}>
            <Text variant="caption" weight="bold" style={{ color: t.colors.gradientStart, letterSpacing: 1.2 }}>{tr('travel.privateKicker').toUpperCase()}</Text>
            <Text variant="title" weight="bold" style={{ color: 'white' }}>{tr('listing.privateTrip.hero')}</Text>
            <Text style={{ color: 'rgba(255,255,255,0.8)' }}>{tr('listing.privateTrip.heroBody')}</Text>
          </View>

          <Block title={tr('listing.privateTrip.where')}>
            <TextField label={tr('listing.privateTrip.destination')} value={f.destination} onChangeText={(v) => set('destination', v)} maxLength={200} placeholder={tr('listing.privateTrip.destinationPlaceholder')} hint={tr('listing.privateTrip.destinationHint')} />
          </Block>

          <Block title={tr('listing.privateTrip.when')}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              <Chip on={month === null} label={tr('listing.privateTrip.flexible')} onPress={() => { setMonth(null); set('startDate', ''); }} />
              {months.map((m, i) => (
                <Chip key={m.toISOString()} on={month === i} label={m.toLocaleDateString(locale, { month: 'short', year: m.getFullYear() === months[0]!.getFullYear() ? undefined : '2-digit' })} onPress={() => { setMonth(i); set('startDate', ''); }} />
              ))}
            </ScrollView>
            {chosenMonth ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {daysLeftIn(chosenMonth).map((d) => {
                  const on = f.startDate === isoDate(d);
                  return (
                    <Pressable key={d.toISOString()} onPress={() => { lightTap(); set('startDate', on ? '' : isoDate(d)); }} accessibilityRole="radio" accessibilityState={{ selected: on }} style={{ width: 54, paddingVertical: 8, alignItems: 'center', borderRadius: 16, backgroundColor: on ? t.colors.header : t.colors.surface, borderWidth: 1, borderColor: on ? t.colors.header : t.colors.border }}>
                      <Text variant="caption" weight="bold" style={{ color: on ? t.colors.gradientStart : t.colors.textMuted }}>{d.toLocaleDateString(locale, { weekday: 'short' })}</Text>
                      <Text variant="heading" weight="bold" style={{ color: on ? 'white' : t.colors.text }}>{d.getDate()}</Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null}
            {f.startDate ? <ChoiceChips<string> label={tr('listing.privateTrip.howLong')} value={f.nights ? String(f.nights) : null} onPick={(v) => set('nights', Number(v))} options={TRIP_NIGHTS.map((n) => [String(n), tr('travel.nights', { count: n })] as [string, string])} /> : null}
          </Block>

          <Block title={tr('listing.privateTrip.who')}>
            <View style={{ borderRadius: 18, padding: t.space[4], backgroundColor: t.colors.surfaceRaised }}>
              <Stepper label={tr('listing.privateTrip.travellers')} value={f.travellers} min={1} max={60} onChange={(n) => set('travellers', n)} />
            </View>
            <TextField label={tr('listing.privateTrip.budget')} value={f.budget} onChangeText={(v) => set('budget', v)} keyboardType="numbers-and-punctuation" maxLength={60} placeholder="1,500,000" hint={tr('listing.privateTrip.budgetHint')} />
          </Block>

          <Block title={tr('listing.privateTrip.how')}>
            {TRIP_STYLES.map((s) => (
              <OptionCard key={s} icon={s === 'BUDGET' ? '🎒' : s === 'COMFORT' ? '🛏️' : '✨'} title={tr(`listing.privateTrip.style.${s}`)} body={tr(`listing.privateTrip.styleBody.${s}`)} selected={f.style === s} onPress={() => set('style', s)} />
            ))}
            <ChoiceChips<string> label={tr('listing.privateTrip.stay')} value={f.accommodation || 'none'} onPick={(v) => set('accommodation', v === 'none' ? '' : v)} options={[['none', tr('listing.privateTrip.noPreference')], ...TRIP_STAYS.map((s, i) => [s, tr(`listing.privateTrip.stays.${i}`)] as [string, string])]} />
            <Text variant="label" weight="semibold" tone="muted">{tr('listing.privateTrip.doWhat')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {TRIP_ACTIVITIES.map((a, i) => {
                const on = f.activities.includes(a);
                return <Chip key={a} on={on} dark label={tr(`listing.privateTrip.activities.${i}`)} onPress={() => set('activities', on ? f.activities.filter((x) => x !== a) : [...f.activities, a])} />;
              })}
            </View>
            <TextField label={tr('listing.privateTrip.notes')} value={f.notes} onChangeText={(v) => set('notes', v)} maxLength={4000} multiline style={{ minHeight: 96, textAlignVertical: 'top' }} placeholder={tr('listing.privateTrip.notesPlaceholder')} />
          </Block>

          <Block title={tr('listing.privateTrip.reach')}>
            <TextField label={tr('listing.register.name')} value={f.name} onChangeText={(v) => set('name', v)} maxLength={100} autoComplete="name" />
            <TextField label={tr('listing.privateTrip.email')} value={f.email} onChangeText={(v) => set('email', v)} keyboardType="email-address" autoCapitalize="none" autoComplete="email" maxLength={160} />
            <TextField label={tr('listing.register.phone')} value={f.phone} onChangeText={(v) => set('phone', v)} keyboardType="phone-pad" autoComplete="tel" maxLength={30} hint={tr('listing.privateTrip.phoneHint')} />
          </Block>

          {problem ? <Note tone="danger">{problem}</Note> : null}
          <Button label={busy ? tr('listing.privateTrip.sending') : tr('listing.privateTrip.send')} onPress={() => void submit()} loading={busy} testID="private-trip-send" />
          <Text variant="caption" tone="muted" center>{tr('listing.privateTrip.noCommitment')}</Text>
          {wa ? <Button label={tr('travel.planOnWhatsApp')} variant="ghost" onPress={() => void openLink(wa, router)} /> : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space[3], padding: t.space[4], borderRadius: 24, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}>
      <Text variant="heading" weight="bold" accessibilityRole="header">{title}</Text>
      {children}
    </View>
  );
}

function Chip({ on, label, onPress, dark }: { on: boolean; label: string; onPress: () => void; dark?: boolean }) {
  const t = useTheme();
  const bg = on ? (dark ? t.colors.header : t.colors.highlight) : t.colors.surface;
  const fg = on ? (dark ? t.colors.gradientStart : t.colors.onHighlight) : t.colors.text;
  return (
    <Pressable onPress={() => { lightTap(); onPress(); }} accessibilityRole={dark ? 'checkbox' : 'radio'} accessibilityState={dark ? { checked: on } : { selected: on }} style={{ minHeight: 40, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 999, backgroundColor: bg, borderWidth: 1, borderColor: on ? bg : t.colors.border }}>
      <Text variant="label" weight="semibold" style={{ color: fg }}>{label}</Text>
    </Pressable>
  );
}
