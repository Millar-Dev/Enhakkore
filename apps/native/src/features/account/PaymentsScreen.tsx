import { formatMoney, moneyBackOpen } from '@enhakkore/shared';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Button, Text, useTheme } from '@/ui';
import { moneyBackText } from '../bookings/data';
import { PAYMENT_TABS, appPathFor, bookingRoute, paymentStateKey, usePayments, type PaymentTab } from './records';
import { AccountPage, ChipTabs, Empty, Loading, RowCard, StatusPill } from './ui';

/**
 * My trip payments: what is still to pay and what Enhakkore has verified, as
 * on the website. Tapping a row opens the booking in the app, where the
 * payment details are and receipts are sent. A receipt alone never marks a
 * payment as paid: the team verifies the money first.
 */
export function PaymentsScreen() {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const query = usePayments();
  const [tab, setTab] = useState<PaymentTab>('due');
  const data = query.data;
  const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(i18n.language, { day: 'numeric', month: 'short', year: 'numeric' }) : null);
  const state = (status: string) => tr(`acct.payments.state.${paymentStateKey(status)}`, { defaultValue: status });
  const open = (reference: string) => router.push(bookingRoute(reference) as never);

  return (
    <AccountPage
      title={tr('me.items.payments.label')}
      testID="payments-screen"
      refresh={query.refetch}
      top={<ChipTabs testID="payments-tab" value={tab} onChange={setTab} items={PAYMENT_TABS.filter((key) => key !== 'returns' || !!data?.returns?.length).map((key) => ({ key, label: tr(`acct.payments.tab.${key}`), count: data ? (data[key] ?? []).length : null }))} />}
    >
      <View style={{ padding: t.space[3], borderRadius: 14, backgroundColor: t.colors.accent }}>
        <Text variant="caption" style={{ color: t.colors.onAccent }}>{tr('acct.payments.note')}</Text>
      </View>
      {!data ? (
        <Loading query={query} />
      ) : tab === 'due' ? (
        data.due.length === 0 ? (
          <Empty icon="checkmark-done-outline" text={tr(data.paid.length ? 'acct.payments.nothingDue' : 'acct.payments.none')} action={tr('acct.payments.myTrips')} onAction={() => router.push('/account/trips')} />
        ) : (
          data.due.map((row) => (
            <RowCard
              key={row.bookingReference}
              image={row.image}
              title={row.title}
              testID={`payment-due-${row.bookingReference}`}
              onPress={() => open(row.bookingReference)}
              lines={[
                tr(`acct.payments.kind.${row.kind.startsWith('Deposit') ? 'depositDue' : 'balanceDue'}`, { defaultValue: row.kind }),
                row.dueDate ? tr('acct.payments.due', { date: day(row.dueDate) }) : null,
                row.totalOutstanding !== row.amount ? tr('acct.payments.totalOutstanding', { amount: formatMoney({ amount: row.totalOutstanding, currency: row.currency }) }) : null,
                tr('bookings.reference', { ref: row.bookingReference }),
              ]}
              right={
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Text weight="bold">{formatMoney({ amount: row.amount, currency: row.currency })}</Text>
                  <StatusPill label={state(row.status)} tone="default" />
                </View>
              }
            >
              <Button label={tr(paymentStateKey(row.status) === 'underVerification' ? 'acct.payments.seeReceipts' : 'acct.payments.payOrReceipt')} variant={paymentStateKey(row.status) === 'underVerification' ? 'secondary' : 'primary'} onPress={() => open(row.bookingReference)} />
            </RowCard>
          ))
        )
      ) : tab === 'returns' ? (
        (data.returns ?? []).map((row) => (
          <RowCard
            key={row.bookingReference}
            image={row.image}
            title={row.title}
            testID={`payment-return-${row.bookingReference}`}
            onPress={() => (row.href?.startsWith('/events/') ? router.push((appPathFor(row.href) ?? '/account/experiences') as never) : open(row.bookingReference))}
            lines={[moneyBackText(row, i18n.language).join(' '), tr('bookings.reference', { ref: row.bookingReference })]}
            right={<Text weight="bold">{formatMoney({ amount: moneyBackOpen(row) ? row.owed + row.checking : row.returned, currency: row.currency })}</Text>}
          />
        ))
      ) : data.paid.length === 0 ? (
        <Empty icon="card-outline" text={tr('acct.payments.none')} />
      ) : (
        data.paid.map((row) => (
          <RowCard
            key={row.id}
            image={row.image}
            title={row.title}
            testID={`payment-paid-${row.id}`}
            onPress={() => open(row.bookingReference)}
            lines={[tr(`acct.payments.paidKind.${row.kind.replace(/\s+/g, '')}`, { defaultValue: row.kind }), day(row.date), row.transactionRef ? tr('acct.payments.ref', { ref: row.transactionRef }) : null]}
            right={
              <View style={{ alignItems: 'flex-end', gap: 4 }}>
                <Text weight="bold">{formatMoney({ amount: row.amount, currency: row.currency })}</Text>
                <StatusPill label={state(row.status)} tone={paymentStateKey(row.status) === 'refunded' ? 'danger' : 'success'} />
              </View>
            }
          />
        ))
      )}
    </AccountPage>
  );
}
