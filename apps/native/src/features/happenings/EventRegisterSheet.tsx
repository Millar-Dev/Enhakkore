import Ionicons from '@expo/vector-icons/Ionicons';
import type { EventDetail } from '@enhakkore/api-client';
import { PAYMENT_SAFETY_LINE, formatMoney, payByDeadline, payByLine, type Money } from '@enhakkore/shared';
import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Pressable, View } from 'react-native';
import { ApiError } from '@enhakkore/api-client';
import { errorMessage } from '@/core/errors';
import { useSession } from '@/core/session/SessionProvider';
import { Button, Text, TextField, useTheme, HeaderPanel, useDarkSide } from '@/ui';
import { lightTap } from '@/ui/motion';
import { priceLabel } from './data';
import { Note, Sheet, Stepper } from './kit';
import { availableTickets, maxQuantity, priceChange, registerForEvent, registerProblem, type EventViewer, type RegisterResult } from './listing';

type Ticket = NonNullable<EventDetail['tickets']>[number];

/**
 * Registering for an Enhakkore-hosted event, in the app, as the website's
 * form does: pick a ticket, how many, name, phone and (optionally) email.
 * Places are held at once; a paid ticket waits for the team to verify the
 * payment, so the sheet then shows the reference and how to pay. No payment
 * is taken in the app.
 *
 * With `existing`, it shows the member's own registration instead (reference
 * and what is still owed).
 */
export function EventRegisterSheet({
  visible,
  slug,
  title,
  tickets,
  existing,
  zone = 'Africa/Dar_es_Salaam',
  whatsapp,
  onClose,
  onRegistered,
}: {
  visible: boolean;
  slug: string;
  title: string;
  tickets: Ticket[];
  existing?: EventViewer['registration'];
  /** The event's time zone: the pay-by time is shown there. */
  zone?: string;
  whatsapp: string | null;
  onClose: () => void;
  onRegistered: (result: RegisterResult) => void;
}) {
  const t = useTheme();
  const dark = useDarkSide();
  const { t: tr, i18n } = useTranslation();
  // Owner decision (Repair 5, option C): Swahili screens show only the payment deadline; the English
  // sentence that follows it on English screens has no approved Swahili wording.
  const deadlineOnly = (i18n.language ?? '').toLowerCase().startsWith('sw');
  const { user } = useSession();
  // Prices the API reported as changed since the event was loaded (repair 4 B5): shown here, sent back once agreed.
  const [changed, setChanged] = useState<Record<string, { price: number; currency: string }>>({});
  const available = useMemo(() => availableTickets(tickets.map((x) => (changed[x.id] ? { ...x, ...changed[x.id] } : x))), [tickets, changed]);
  const [ticketId, setTicketId] = useState(available[0]?.id ?? '');
  const [quantity, setQuantity] = useState(1);
  const [name, setName] = useState(user?.name ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<RegisterResult | null>(null);

  useEffect(() => {
    if (!visible) return;
    setProblem(null);
    if (!available.find((x) => x.id === ticketId)) setTicketId(available[0]?.id ?? '');
  }, [visible, available, ticketId]);

  const ticket = available.find((x) => x.id === ticketId);
  const max = maxQuantity(ticket);
  const total = ticket && ticket.price > 0 ? formatMoney({ amount: ticket.price * quantity, currency: ticket.currency } as Money) : null;
  // Paid tickets need an account (the API answers 401 sign_in_required); free tickets stay open to guests.
  const [signInNeeded, setSignInNeeded] = useState(false);
  const mustSignIn = !user && ((!!ticket && ticket.price > 0) || signInNeeded);
  const goSignIn = () => {
    onClose();
    router.push('/(auth)' as never);
  };

  const submit = async () => {
    const issue = registerProblem({ ticketId, name, phone, email });
    if (issue) return setProblem(tr(`listing.register.problem.${issue}`));
    setBusy(true);
    setProblem(null);
    try {
      const r = await registerForEvent(slug, { ticketId, quantity: Math.min(quantity, max), name: name.trim(), phone: phone.trim(), email: email.trim(), shownPrice: ticket?.price, shownCurrency: ticket?.currency });
      setResult(r);
      onRegistered(r);
    } catch (error) {
      const now = priceChange(error);
      if (now) {
        // The price changed since the sheet opened: show the new one; the next tap agrees to it.
        setChanged((before) => ({ ...before, [now.ticketId]: { price: now.price, currency: now.currency } }));
        setProblem((error as ApiError).message);
        return;
      }
      if (error instanceof ApiError && error.status === 401) {
        setSignInNeeded(true);
        setProblem(tr('listing.register.signInPaidBody'));
        return;
      }
      setProblem(error instanceof ApiError ? Object.values(error.fields ?? {})[0] ?? error.message : errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    setResult(null);
    onClose();
  };

  const reference = result?.reference ?? existing?.reference ?? null;
  const owes = result ? result.status !== 'CONFIRMED' : !!existing && existing.status !== 'CONFIRMED';
  const amount = result ? { amount: result.amountDue, currency: result.currency } : existing ? { amount: existing.amountDue, currency: existing.currency ?? 'TZS' } : null;
  // Repair 5 (P-5): the deadline and the payment details come from the reply, or later from the event page.
  const payBy = result ? result.holdExpiresAt : existing?.holdExpiresAt;
  const instructions = result ? result.paymentInstructions : existing?.paymentInstructions ?? null;
  const methods = result ? result.paymentMethods : existing?.paymentMethods ?? [];
  const methodsKnown = !!result || !!existing?.paymentMethods;
  const confirmWa = whatsapp && reference ? `${whatsapp}${encodeURIComponent(` ${tr('listing.register.waReference', { reference })}`)}` : null;

  // After registering, or looking at one's own registration.
  if (result || existing) {
    const confirmed = !owes;
    return (
      <Sheet visible={visible} title={tr(confirmed ? 'listing.register.youAreIn' : result ? 'listing.register.held' : existing!.amountDue > 0 ? 'listing.register.paymentPending' : 'listing.register.awaiting')} subtitle={title} onClose={close} testID="event-register-done" footer={<Button label={tr('common.close')} variant="secondary" onPress={close} />}>
        <HeaderPanel style={{ borderRadius: 22, padding: t.space[5], gap: t.space[2], alignItems: 'center' }}>
          <Ionicons name={confirmed ? 'checkmark-circle' : 'time-outline'} size={44} color={confirmed ? dark.colors.success : t.colors.headerAccent} />
          <Text variant="caption" weight="bold" style={{ color: t.colors.headerAccent, letterSpacing: 1.2 }}>{tr('listing.register.reference').toUpperCase()}</Text>
          <Pressable onPress={() => reference && void Clipboard.setStringAsync(reference).then(lightTap)} accessibilityRole="button" accessibilityHint={tr('listing.register.copy')}>
            <Text variant="title" weight="bold" selectable style={{ color: 'white', letterSpacing: 2 }}>{reference}</Text>
          </Pressable>
          <Text center style={{ color: 'rgba(255,255,255,0.8)' }}>{tr('listing.register.showAtDoor')}</Text>
        </HeaderPanel>
        {owes && amount && amount.amount > 0 ? (
          <>
            <Note>{tr('listing.register.payNow', { amount: formatMoney(amount as Money) })}</Note>
            {payBy ? <Text weight="semibold" testID="pay-by">{(deadlineOnly ? payByDeadline : payByLine)(payBy, result?.timezone ?? zone)}</Text> : null}
            <Text variant="caption" weight="semibold" testID="payment-safety-after">{PAYMENT_SAFETY_LINE}</Text>
            {instructions ? <Text style={{ lineHeight: 22 }}>{instructions}</Text> : null}
            {methods.map((m) => (
              <View key={m.name} style={{ borderRadius: 18, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, padding: t.space[4], gap: 4 }}>
                <Text weight="bold">{m.name}</Text>
                {m.accountName ? <Text tone="muted">{tr('listing.register.accountName', { name: m.accountName })}</Text> : null}
                {m.accountNumber ? (
                  <Pressable onPress={() => void Clipboard.setStringAsync(m.accountNumber!).then(lightTap)} accessibilityRole="button" accessibilityLabel={tr('listing.register.copyNumber', { number: m.accountNumber })} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text weight="bold" selectable style={{ fontVariant: ['tabular-nums'], letterSpacing: 1 }}>{m.accountNumber}</Text>
                    <Ionicons name="copy-outline" size={16} color={t.colors.textMuted} />
                  </Pressable>
                ) : null}
                {m.instructions ? <Text variant="caption" tone="muted">{m.instructions}</Text> : null}
              </View>
            ))}
            {methodsKnown && !instructions && methods.length === 0 ? <Text tone="muted">{tr('listing.register.askWhatsApp')}</Text> : null}
            {confirmWa ? (
              <Pressable onPress={() => void Linking.openURL(confirmWa)} accessibilityRole="link" style={{ minHeight: 48, borderRadius: 999, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: '#1f9d55' }}>
                <Ionicons name="logo-whatsapp" size={20} color="white" />
                <Text weight="bold" style={{ color: 'white' }}>{tr('listing.register.sendConfirmation')}</Text>
              </Pressable>
            ) : null}
          </>
        ) : owes ? (
          <Note>{tr('listing.register.awaitingBody')}</Note>
        ) : result?.chatId ? (
          <Button label={tr('listing.chat.open')} onPress={() => { close(); router.push(`/chats/group/${result.chatId}`); }} />
        ) : null}
      </Sheet>
    );
  }

  return (
    <Sheet
      visible={visible}
      title={tr('listing.register.title')}
      subtitle={title}
      onClose={close}
      testID="event-register-sheet"
      footer={
        <View style={{ gap: t.space[2] }}>
          {total ? <Text weight="bold" center>{tr('listing.register.total', { total })}</Text> : null}
          {mustSignIn ? (
            <>
              <Text variant="caption" tone="muted" center>{tr('listing.register.signInPaidBody')}</Text>
              <Button label={tr('listing.register.signInPaid')} onPress={goSignIn} testID="event-register-sign-in" />
            </>
          ) : (
            <Button label={busy ? tr('listing.register.holding') : tr('listing.register.submit')} onPress={() => void submit()} loading={busy} disabled={!ticketId} testID="event-register-submit" />
          )}
          <Text variant="caption" tone="muted" center>{tr('listing.register.noPayment')}</Text>
          {/* English only until a Swahili line is approved (repair 4 B4). */}
          <Text variant="caption" weight="semibold" center testID="payment-safety">{PAYMENT_SAFETY_LINE}</Text>
        </View>
      }
    >
      {available.length === 0 ? (
        <Note>{tr('happening.soldOut')}</Note>
      ) : (
        <>
          <Text variant="label" weight="semibold" tone="muted">{tr('listing.register.chooseTicket')}</Text>
          {available.map((x) => {
            const on = x.id === ticketId;
            return (
              <Pressable
                key={x.id}
                onPress={() => {
                  if (!on) lightTap();
                  setTicketId(x.id);
                  setQuantity((n) => Math.min(n, maxQuantity(x)));
                }}
                accessibilityRole="radio"
                accessibilityState={{ selected: on }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3], padding: t.space[4], borderRadius: 18, borderWidth: on ? 2 : 1, borderColor: on ? t.colors.highlight : t.colors.border, backgroundColor: on ? t.colors.accent : t.colors.surface }}
              >
                <Text variant="heading">🎟️</Text>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text weight="bold">{x.name}</Text>
                  {x.description ? <Text variant="caption" tone="muted">{x.description}</Text> : null}
                  {typeof x.remaining === 'number' && x.remaining <= 10 ? <Text variant="caption" weight="semibold" style={{ color: t.colors.warning }}>{tr('listing.register.left', { count: x.remaining })}</Text> : null}
                </View>
                <Text weight="bold" style={{ color: t.colors.highlightText }}>{priceLabel(x.price, x.currency, tr('happening.free'))}</Text>
              </Pressable>
            );
          })}
          <View style={{ borderRadius: 18, padding: t.space[4], backgroundColor: t.colors.surfaceRaised }}>
            <Stepper label={tr('listing.register.quantity')} value={Math.min(quantity, max)} max={max} onChange={setQuantity} />
          </View>
          <TextField label={tr('listing.register.name')} value={name} onChangeText={setName} autoComplete="name" textContentType="name" maxLength={100} />
          <TextField label={tr('listing.register.phone')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" maxLength={40} />
          <TextField label={tr('listing.register.email')} value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" textContentType="emailAddress" maxLength={160} />
          {problem ? <Note tone="danger">{problem}</Note> : null}
        </>
      )}
    </Sheet>
  );
}
