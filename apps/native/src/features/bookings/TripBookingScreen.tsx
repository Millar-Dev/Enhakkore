import { ApiError, type TripPaymentInfo } from '@enhakkore/api-client';
import { currencyDef, formatMoney, moneyInputValue } from '@enhakkore/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Alert, Platform, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { storeFile } from '@/core/upload';
import { Button, Card, OfflineBanner, Switch, Text, TextField, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { resizeFor } from '../recaps/compose';
import { dateRange, moneyBackText, onlyBeingChecked } from './data';
import { openPath } from './parts';
import { APPLICATION_STEPS, canSendReceipt, hasPendingReceipt, parseAmount, receiptProblem, stepReached, suggestedAmount } from './receipt';

const money = (amount: number, currency: string) => formatMoney({ amount, currency });
const OTHER = 'Other';

/**
 * One trip booking: where it stands, what is paid and owed, how to pay, and
 * sending a receipt for the team to verify. The same API as the website's
 * application page; the place is confirmed only after the team checks the money.
 */
export function TripBookingScreen({ reference }: { reference: string }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const qc = useQueryClient();
  const key = ['bookings', 'application', reference.toUpperCase()];
  const booking = useQuery({ queryKey: key, queryFn: () => api.bookings.application(reference) });
  const payment = useQuery({ queryKey: [...key, 'payment'], queryFn: () => api.bookings.payment(reference) });
  const pull = usePullRefresh(async () => {
    await Promise.all([booking.refetch(), payment.refetch()]);
  });
  const [withdrawing, setWithdrawing] = useState(false);

  const refreshAll = async () => {
    await Promise.all([booking.refetch(), payment.refetch(), qc.invalidateQueries({ queryKey: ['bookings', 'trips'] })]);
  };

  const withdraw = () =>
    Alert.alert(tr('bookings.trip.withdrawTitle'), tr('bookings.trip.withdrawBody'), [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('bookings.trip.withdraw'),
        style: 'destructive',
        onPress: async () => {
          setWithdrawing(true);
          try {
            await api.bookings.withdraw(reference);
            await refreshAll();
            await qc.invalidateQueries({ queryKey: ['bookings', 'requests'] });
          } catch (error) {
            Alert.alert(tr('bookings.trip.withdraw'), errorMessage(error));
          } finally {
            setWithdrawing(false);
          }
        },
      },
    ]);

  const b = booking.data;
  /** What is still due comes from the server; older answers carry only the two totals. */
  const due = b ? (b.outstanding ?? Math.max(0, b.totalAmount - b.amountPaid)) : 0;
  const backLines = moneyBackText(b?.moneyBack, i18n.language);
  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }} testID="trip-booking-screen">
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2] }}>
        <BackButton />
        <Text variant="title" accessibilityRole="header" numberOfLines={1} style={{ flex: 1 }}>{tr('bookings.trip.title')}</Text>
      </View>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />} contentContainerStyle={{ padding: t.space[4], gap: t.space[4], paddingBottom: t.space[8] }}>
          {!b ? (
            booking.isError ? (
              <Card>
                <Text>{errorMessage(booking.error)}</Text>
                <Button label={tr('common.retry')} variant="secondary" onPress={() => void booking.refetch()} />
              </Card>
            ) : (
              <ActivityIndicator style={{ marginTop: t.space[6] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
            )
          ) : (
            <>
              <View style={{ gap: t.space[1] }}>
                <Text variant="caption" tone="muted">{tr('bookings.reference', { ref: b.reference })}</Text>
                <Text variant="heading">{b.trip.title}</Text>
                <Text tone="muted">{dateRange(b.departure.startDate, b.departure.endDate, i18n.language)}</Text>
              </View>

              <View style={{ flexDirection: 'row', gap: t.space[2] }} accessibilityRole="progressbar">
                {APPLICATION_STEPS.map((step) => {
                  const on = stepReached(b.status, step);
                  return (
                    <View key={step} style={{ flex: 1, borderRadius: 999, paddingVertical: 6, paddingHorizontal: 4, backgroundColor: on ? t.colors.primary : t.colors.border }}>
                      <Text variant="caption" weight="bold" center numberOfLines={1} style={{ color: on ? t.colors.onPrimary : t.colors.textMuted }}>{tr(`bookings.trip.step.${step}`)}</Text>
                    </View>
                  );
                })}
              </View>

              <Card style={{ gap: t.space[2] }}>
                <Text weight="bold">{onlyBeingChecked(b) ? tr('bookings.refundPending') : tr(`bookings.trip.status.${b.status}`, { defaultValue: b.status })}</Text>
                <Text tone="muted">
                  {['DECLINED', 'CANCELLED', 'REFUNDED'].includes(b.status) ? (b.cancelReason ?? tr('bookings.trip.closed')) : tr(`bookings.trip.explain.${b.status}`, { defaultValue: '' })}
                </Text>
                {b.status === 'CONFIRMED' && due > 0 ? (
                  <Text weight="semibold">{tr('bookings.trip.remaining', { amount: money(due, b.currency) })}</Text>
                ) : null}
                {b.groupId ? <Button label={tr('bookings.trip.openGroup')} onPress={() => openPath(`/account/groups/${b.groupId}`)} /> : null}
              </Card>

              {backLines.length > 0 ? (
                <Card style={{ gap: t.space[1] }} testID="money-back">
                  <Text weight="bold">{tr('bookings.moneyBack')}</Text>
                  {backLines.map((line) => <Text key={line}>{line}</Text>)}
                </Card>
              ) : null}

              <Card style={{ gap: t.space[1] }}>
                <Text weight="bold">{tr('bookings.trip.travellers')}</Text>
                {b.travellers.map((p, i) => (
                  <Text key={`${p.fullName}-${i}`}>• {p.fullName}</Text>
                ))}
                {b.priceTier ? <Text tone="muted">{tr('bookings.trip.price', { tier: b.priceTier })}</Text> : null}
              </Card>

              {payment.data ? (
                <PaymentCard info={payment.data} reference={b.reference} onSent={refreshAll} />
              ) : payment.isError ? (
                <Card>
                  <Text>{errorMessage(payment.error)}</Text>
                  <Button label={tr('common.retry')} variant="secondary" onPress={() => void payment.refetch()} />
                </Card>
              ) : (
                <ActivityIndicator color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
              )}

              {b.trip.cancellationPolicy ? (
                <Card style={{ gap: t.space[1] }}>
                  <Text weight="bold">{tr('bookings.trip.cancellation')}</Text>
                  <Text tone="muted">{b.trip.cancellationPolicy}</Text>
                </Card>
              ) : null}

              {['APPLIED', 'PENDING_PAYMENT'].includes(b.status) ? (
                <Button label={tr('bookings.trip.withdraw')} variant="ghost" loading={withdrawing} onPress={withdraw} />
              ) : null}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.space[3] }}>
      <Text tone={strong ? 'default' : 'muted'} weight={strong ? 'semibold' : 'regular'} style={{ flex: 1 }}>{label}</Text>
      <Text weight={strong ? 'bold' : 'semibold'}>{value}</Text>
    </View>
  );
}

/** What is paid and owed, the team's payment details, the receipt form, and receipts already sent. */
function PaymentCard({ info, reference, onSent }: { info: TripPaymentInfo; reference: string; onSent: () => Promise<void> }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { summary } = info;
  const open = canSendReceipt(info.status, summary);
  return (
    <Card style={{ gap: t.space[3] }} testID="trip-payment">
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: t.space[2] }}>
        <Text weight="bold">{tr('bookings.pay.title')}</Text>
        <Text variant="caption" weight="bold">{onlyBeingChecked(info) ? tr('bookings.refundPending') : tr(`bookings.pay.status.${info.paymentStatus}`, { defaultValue: info.paymentStatusLabel })}</Text>
      </View>
      <View style={{ gap: 4 }}>
        <Row label={tr('bookings.pay.price')} value={money(summary.total, summary.currency)} />
        {summary.deposit !== null ? (
          <>
            <Row label={tr('bookings.pay.deposit')} value={money(summary.deposit, summary.currency)} />
            <Row label={tr('bookings.pay.afterDeposit')} value={money(summary.balanceAfterDeposit ?? 0, summary.currency)} />
          </>
        ) : null}
        <Row label={tr('bookings.pay.verified')} value={money(summary.paid, summary.currency)} />
        <Row label={tr('bookings.pay.remaining')} value={money(summary.outstanding, summary.currency)} strong />
      </View>
      {summary.deposit !== null ? <Text variant="caption" tone="muted">{tr('bookings.pay.depositNote')}</Text> : null}
      {summary.fullPaymentRequired && open ? <Text variant="caption" tone="muted">{tr('bookings.pay.fullPaymentNote')}</Text> : null}

      {open ? (
        info.methods.length ? (
          <View style={{ gap: t.space[2] }}>
            <Text variant="label" tone="muted">{tr('bookings.pay.howTo')}</Text>
            {info.methods.map((m) => (
              <View key={m.name} style={{ borderWidth: 1, borderColor: t.colors.border, borderRadius: 12, padding: t.space[3], gap: 2 }}>
                <Text variant="caption" weight="bold" tone="muted">{m.name.toUpperCase()}</Text>
                {m.accountNumber ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
                    <Text weight="bold" selectable style={{ fontSize: 18, flex: 1 }}>{m.accountNumber}</Text>
                    <CopyButton value={m.accountNumber} />
                  </View>
                ) : null}
                {m.accountName ? <Text tone="muted">{tr('bookings.pay.accountName', { name: m.accountName })}</Text> : null}
                {m.instructions ? <Text variant="caption" tone="muted">{m.instructions}</Text> : null}
              </View>
            ))}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
              <Text variant="caption" tone="muted" style={{ flex: 1 }}>{tr('bookings.pay.useReference', { ref: reference })}</Text>
              <CopyButton value={reference} />
            </View>
          </View>
        ) : (
          <Text tone="muted">{tr('bookings.pay.noMethods')}</Text>
        )
      ) : null}

      {open ? <ReceiptForm info={info} reference={reference} onSent={onSent} /> : null}

      {info.receipts.length ? (
        <View style={{ gap: t.space[2] }}>
          <Text variant="label" tone="muted">{tr('bookings.pay.yourReceipts')}</Text>
          {info.receipts.map((r) => (
            <View key={r.reference} style={{ gap: 2, borderTopWidth: 1, borderTopColor: t.colors.border, paddingTop: t.space[2] }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: t.space[2] }}>
                <Text variant="caption" style={{ flex: 1 }}>{`${r.reference} · ${money(r.amount, r.currency)} · ${r.methodName}`}</Text>
                <Text variant="caption" weight="bold" style={{ color: r.status === 'APPROVED' ? t.colors.success : r.status === 'REJECTED' ? t.colors.danger : t.colors.text }}>
                  {tr(`bookings.pay.receipt.${r.status}`, { defaultValue: r.status })}
                </Text>
              </View>
              {r.reviewNote ? <Text variant="caption" style={{ color: t.colors.danger }}>{r.reviewNote}</Text> : null}
            </View>
          ))}
        </View>
      ) : null}
    </Card>
  );
}

function CopyButton({ value }: { value: string }) {
  const { t: tr } = useTranslation();
  const t = useTheme();
  const [copied, setCopied] = useState(false);
  return (
    <Pressable
      onPress={async () => {
        await Clipboard.setStringAsync(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      accessibilityRole="button"
      accessibilityLabel={tr('bookings.pay.copyLabel', { value })}
      hitSlop={8}
      style={{ minHeight: 36, justifyContent: 'center', paddingHorizontal: t.space[2], borderRadius: 999, borderWidth: 1, borderColor: t.colors.border }}
    >
      <Text variant="caption" weight="bold">{copied ? tr('bookings.pay.copied') : tr('bookings.pay.copy')}</Text>
    </Pressable>
  );
}

/** Reporting a payment: amount, method, transaction ID and/or a photo of the receipt, and the terms. */
function ReceiptForm({ info, reference, onSent }: { info: TripPaymentInfo; reference: string; onSent: () => Promise<void> }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { currency } = info.summary;
  const [amount, setAmount] = useState(moneyInputValue(suggestedAmount(info.summary), currency));
  const [methodName, setMethodName] = useState(info.methods[0]?.name ?? OTHER);
  const [transactionRef, setTransactionRef] = useState('');
  const [payerPhone, setPayerPhone] = useState('');
  const [file, setFile] = useState<{ assetId: string; format: string; uri: string } | null>(null);
  const [uploading, setUploading] = useState<number | null>(null);
  const [terms, setTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const pick = async () => {
    setMessage(null);
    const ImagePicker = await import('expo-image-picker');
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: false, quality: 1 });
    const asset = result.canceled ? null : result.assets?.[0];
    if (!asset) return;
    setUploading(0);
    try {
      // Always JPEG (HEIC screenshots included), at most 2048 px: readable, and well under the 8 MB limit.
      const { manipulateAsync, SaveFormat } = await import('expo-image-manipulator');
      const resize = resizeFor(asset.width, asset.height);
      const out = await manipulateAsync(asset.uri, resize ? [{ resize }] : [], { compress: 0.85, format: SaveFormat.JPEG });
      const stored = await storeFile('PAYMENT_RECEIPT', { uri: out.uri, type: 'image/jpeg', name: `receipt-${reference}.jpg`, size: 0 }, setUploading);
      setFile({ assetId: stored.assetId, format: stored.format || 'jpg', uri: out.uri });
    } catch (error) {
      setMessage({ ok: false, text: errorMessage(error) });
    } finally {
      setUploading(null);
    }
  };

  const send = async () => {
    const problem = receiptProblem({ amount, methodName, transactionRef, fileAssetId: file?.assetId ?? null, acceptedTerms: terms }, currency);
    if (problem) return setMessage({ ok: false, text: tr(problem) });
    setBusy(true);
    setMessage(null);
    try {
      await api.bookings.sendReceipt(reference, {
        amount: parseAmount(amount, currency)!,
        currency,
        methodName,
        payerPhone: payerPhone.trim(),
        transactionRef: transactionRef.trim(),
        fileAssetId: file?.assetId ?? '',
        fileFormat: file?.format ?? '',
        acceptedTerms: true,
      });
      setMessage({ ok: true, text: tr('bookings.pay.sent') });
      setFile(null);
      setTransactionRef('');
      setTerms(false);
      await onSent();
    } catch (error) {
      const field = error instanceof ApiError && error.fields ? Object.values(error.fields)[0] : null;
      setMessage({ ok: false, text: field ?? errorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  const methods = [...info.methods.map((m) => m.name), OTHER];
  const read = parseAmount(amount, currency);
  return (
    <View style={{ gap: t.space[3] }} testID="receipt-form">
      <Text weight="bold">{tr('bookings.pay.formTitle')}</Text>
      <View style={{ gap: t.space[1] }}>
        <TextField
          label={tr('bookings.pay.amount', { currency })}
          value={amount}
          onChangeText={setAmount}
          // The iPhone's decimal pad has only the region's separator, which may be a comma.
          keyboardType={currencyDef(currency).decimals === 0 ? 'number-pad' : Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'decimal-pad'}
          testID="receipt-amount"
        />
        {/* The amount as it was understood, so a slip shows before it is sent. */}
        {read !== null ? <Text variant="caption" weight="bold" testID="receipt-amount-read">{money(read, currency)}</Text> : null}
      </View>
      <View style={{ gap: t.space[1] }}>
        <Text variant="label" tone="muted">{tr('bookings.pay.paidWith')}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
          {methods.map((name) => {
            const on = name === methodName;
            return (
              <Pressable key={name} onPress={() => setMethodName(name)} accessibilityRole="radio" accessibilityState={{ selected: on }} style={{ minHeight: 40, justifyContent: 'center', paddingHorizontal: t.space[3], borderRadius: 999, borderWidth: on ? 2 : 1, borderColor: on ? t.colors.primary : t.colors.border, backgroundColor: t.colors.surface }}>
                <Text weight={on ? 'bold' : 'regular'}>{name === OTHER ? tr('bookings.pay.other') : name}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <TextField label={tr('bookings.pay.transactionRef')} value={transactionRef} onChangeText={setTransactionRef} maxLength={120} autoCapitalize="characters" autoCorrect={false} testID="receipt-ref" />
      <TextField label={tr('bookings.pay.payerPhone')} value={payerPhone} onChangeText={setPayerPhone} maxLength={30} keyboardType="phone-pad" />
      <View style={{ gap: t.space[1] }}>
        <Button label={file ? tr('bookings.pay.changePhoto') : tr('bookings.pay.addPhoto')} variant="secondary" loading={uploading !== null} disabled={busy} onPress={() => void pick()} />
        <Text variant="caption" tone="muted">
          {uploading !== null ? tr('bookings.pay.uploading', { percent: Math.round(uploading * 100) }) : file ? tr('bookings.pay.attached') : tr('bookings.pay.private')}
        </Text>
      </View>
      <Pressable onPress={() => setTerms((v) => !v)} accessibilityRole="checkbox" accessibilityState={{ checked: terms }} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
        <Switch value={terms} onValueChange={setTerms} accessibilityLabel={tr('bookings.pay.terms')} />
        <Text style={{ flex: 1 }}>{tr('bookings.pay.terms')}</Text>
      </Pressable>
      {hasPendingReceipt(info.receipts) ? <Text variant="caption" tone="muted">{tr('bookings.pay.pendingNote')}</Text> : null}
      {message ? (
        <Text accessibilityLiveRegion="polite" style={{ color: message.ok ? t.colors.success : t.colors.danger }}>{message.text}</Text>
      ) : null}
      <Button label={tr('bookings.pay.send')} loading={busy} disabled={uploading !== null} onPress={() => void send()} testID="receipt-send" />
    </View>
  );
}
