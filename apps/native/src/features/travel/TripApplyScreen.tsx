import { ApiError } from '@enhakkore/api-client';
import { formatMoney } from '@enhakkore/shared';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { useSession } from '@/core/session/SessionProvider';
import { Button, Card, OfflineBanner, Switch, Text, TextField, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { applyProblem, existingReference, maxTravellers, openDepartures, tierOptions, totals, unitPrice } from './apply';
import { tripDates, useTrip } from './data';

/**
 * Join Trip: choose a date and price, name the travellers, leave a phone
 * number, accept the terms. The places are held at once and the member goes
 * straight to the booking page to pay and send the receipt, as on the website.
 */
export function TripApplyScreen({ slug }: { slug: string }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const qc = useQueryClient();
  const { user } = useSession();
  const query = useTrip(slug);
  const trip = query.data;
  const locale = i18n.language === 'sw' ? 'sw-TZ' : 'en-GB';
  const open = trip ? openDepartures(trip.departures) : [];

  const [departureId, setDepartureId] = useState<string | null>(null);
  const [tier, setTier] = useState<string | null>(null);
  const [names, setNames] = useState<string[]>([user?.name ?? '']);
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [notes, setNotes] = useState('');
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [existing, setExisting] = useState<string | null>(null);

  const chosenId = departureId ?? open[0]?.id ?? '';
  const departure = open.find((d) => d.id === chosenId);
  const cap = maxTravellers(departure);

  const send = async () => {
    if (!trip || !departure) return;
    const problem = applyProblem({ departureId: chosenId, names, phone, acceptedTerms: terms }, departure.seatsLeft);
    if (problem) return setError(tr(problem));
    setBusy(true);
    setError(null);
    setExisting(null);
    try {
      const { reference } = await api.travel.apply({
        departureId: chosenId,
        priceTier: tier,
        contactPhone: phone.trim(),
        notes: notes.trim(),
        travellers: names.map((name) => ({ fullName: name.trim() })),
      });
      await Promise.all([qc.invalidateQueries({ queryKey: ['bookings'] }), qc.invalidateQueries({ queryKey: ['travel'] })]);
      router.replace(`/account/applications/${encodeURIComponent(reference)}` as never);
    } catch (caught) {
      const field = caught instanceof ApiError && caught.fields ? Object.values(caught.fields)[0] : null;
      setError(field ?? errorMessage(caught));
      if (caught instanceof ApiError && caught.code === 'already_applied') setExisting(existingReference(caught.message));
      // Seats or dates may have changed while the form was open.
      if (caught instanceof ApiError && ['not_enough_seats', 'departure_closed', 'deadline_passed', 'departure_past'].includes(caught.code)) void query.refetch();
      setBusy(false);
    }
  };

  const choice = (key: string, label: string, on: boolean, onPress: () => void) => (
    <Pressable key={key} onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected: on }} style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: t.space[3], paddingVertical: t.space[2], borderRadius: 12, borderWidth: on ? 2 : 1, borderColor: on ? t.colors.primary : t.colors.border, backgroundColor: t.colors.surface }}>
      <Text weight={on ? 'bold' : 'regular'}>{label}</Text>
    </Pressable>
  );

  const unit = trip ? unitPrice(trip, departure, tier) : { amount: 0, currency: 'TZS' };
  const sum = totals(unit, names.length, trip ?? { currency: unit.currency });
  const money = (amount: number) => formatMoney({ amount, currency: unit.currency });

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: t.colors.background }} testID="trip-apply-screen">
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2] }}>
        <BackButton />
        <View style={{ flex: 1 }}>
          <Text variant="title" accessibilityRole="header">{tr('travel.apply.title')}</Text>
          {trip ? <Text variant="caption" tone="muted" numberOfLines={1}>{trip.title}</Text> : null}
        </View>
      </View>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: t.space[4], gap: t.space[4], paddingBottom: t.space[8] }}>
          {!trip ? (
            query.isError ? (
              <Card>
                <Text>{errorMessage(query.error)}</Text>
                <Button label={tr('common.retry')} variant="secondary" onPress={() => void query.refetch()} />
              </Card>
            ) : (
              <ActivityIndicator style={{ marginTop: t.space[6] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
            )
          ) : !open.length ? (
            <Card>
              <Text>{tr('travel.apply.notOpen')}</Text>
            </Card>
          ) : (
            <>
              <View style={{ gap: t.space[2] }}>
                <Text variant="label" tone="muted">{tr('travel.apply.date')}</Text>
                {open.map((d) =>
                  choice(d.id, `${tripDates(d.startDate, d.endDate, locale)} · ${tr('travel.apply.placesLeft', { count: d.seatsLeft })}`, d.id === chosenId, () => {
                    setDepartureId(d.id);
                    setNames((list) => list.slice(0, Math.max(1, maxTravellers(d))));
                  }),
                )}
              </View>

              {trip.priceTiers.length ? (
                <View style={{ gap: t.space[2] }}>
                  <Text variant="label" tone="muted">{tr('travel.apply.price')}</Text>
                  {choice('standard', tr('travel.apply.standard', { amount: formatMoney({ amount: departure?.price ?? 0, currency: trip.currency }) }), tier === null, () => setTier(null))}
                  {tierOptions(trip, departure).map((item) => choice(item.label, `${item.label} · ${formatMoney({ amount: item.amount, currency: item.currency })}`, tier === item.label, () => setTier(item.label)))}
                </View>
              ) : null}

              <View style={{ gap: t.space[2] }}>
                <Text variant="label" tone="muted">{tr('travel.apply.travellers')}</Text>
                {names.map((name, i) => (
                  <View key={i} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: t.space[2] }}>
                    <View style={{ flex: 1 }}>
                      <TextField label={tr('travel.apply.travellerName', { n: i + 1 })} value={name} onChangeText={(v) => setNames((list) => list.map((x, j) => (j === i ? v : x)))} autoCapitalize="words" maxLength={120} testID={`apply-name-${i}`} />
                    </View>
                    {names.length > 1 ? (
                      <Pressable onPress={() => setNames((list) => list.filter((_, j) => j !== i))} accessibilityRole="button" accessibilityLabel={tr('travel.apply.removeTraveller', { n: i + 1 })} hitSlop={8} style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: t.space[2] }}>
                        <Text tone="muted">✕</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ))}
                {names.length < cap ? <Button label={tr('travel.apply.addTraveller')} variant="ghost" full={false} onPress={() => setNames((list) => [...list, ''])} /> : null}
              </View>

              <TextField label={tr('travel.apply.phone')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" maxLength={30} testID="apply-phone" />
              <TextField label={tr('travel.apply.notes')} value={notes} onChangeText={setNotes} multiline maxLength={2000} style={{ minHeight: 88, textAlignVertical: 'top' }} />

              <Card style={{ gap: 4 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.space[2] }}>
                  <Text tone="muted">{`${names.length} × ${money(unit.amount)}`}</Text>
                  <Text weight="bold">{money(sum.total)}</Text>
                </View>
                {sum.deposit !== null ? (
                  <>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.space[2] }}>
                      <Text tone="muted" style={{ flex: 1 }}>{tr('travel.apply.deposit', { count: names.length })}</Text>
                      <Text weight="semibold">{money(sum.deposit)}</Text>
                    </View>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.space[2] }}>
                      <Text tone="muted" style={{ flex: 1 }}>{tr('travel.apply.balance')}</Text>
                      <Text weight="semibold">{money(sum.balance ?? 0)}</Text>
                    </View>
                    <Text variant="caption" tone="muted">{tr('travel.apply.depositNote')}</Text>
                  </>
                ) : null}
                {sum.fullPayment ? <Text variant="caption" tone="muted">{tr('bookings.pay.fullPaymentNote')}</Text> : null}
              </Card>

              <Pressable onPress={() => setTerms((v) => !v)} accessibilityRole="checkbox" accessibilityState={{ checked: terms }} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
                <Switch value={terms} onValueChange={setTerms} accessibilityLabel={tr('travel.apply.terms')} />
                <Text style={{ flex: 1 }}>{tr('travel.apply.terms')}</Text>
              </Pressable>

              {error ? <Text accessibilityLiveRegion="polite" style={{ color: t.colors.danger }}>{error}</Text> : null}
              {existing ? <Button label={tr('travel.apply.openExisting')} variant="secondary" onPress={() => router.replace(`/account/applications/${encodeURIComponent(existing)}` as never)} /> : null}
              <Button label={tr('travel.apply.send')} loading={busy} onPress={() => void send()} testID="apply-send" />
              <Text variant="caption" tone="muted">{tr('travel.apply.next')}</Text>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
