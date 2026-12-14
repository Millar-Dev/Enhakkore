import Ionicons from '@expo/vector-icons/Ionicons';
import { DEFAULT_SETTINGS, fillMessage, mergeSettings, whatsappLink, type SiteSettings } from '@enhakkore/shared';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, LayoutAnimation, Linking, Pressable, View } from 'react-native';
import { api, client } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { useSession } from '@/core/session/SessionProvider';
import { Banner, Button, Text, useTheme } from '@/ui';
import { Field, Input, Sheet, tap } from '../host/parts';
import { FAQ_KEYS, FAQ_LINKS, whatsappChat } from './records';
import { AccountPage, SectionTitle } from './ui';

/** The team's contact details as the owner set them in the control centre; the official defaults until loaded. */
function useSite() {
  return useQuery({
    queryKey: ['account', 'site'],
    queryFn: () => client.get<{ settings: Partial<SiteSettings> }>('/public/site', { token: null }).then((r) => mergeSettings(r.settings as never)),
    staleTime: 3_600_000,
  });
}

/** Opens WhatsApp itself; if it is not installed, the phone's own handler for wa.me. */
async function openWhatsApp(digits: string, message: string) {
  try {
    await Linking.openURL(whatsappChat(digits, message));
  } catch {
    await Linking.openURL(whatsappLink(digits, message)).catch(() => undefined);
  }
}

/**
 * Help & support: the website's FAQ (answers point to the right app screen),
 * WhatsApp and phone contact, and a message to the team, all inside the app.
 */
export function HelpScreen() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { user } = useSession();
  const site = useSite();
  const settings = site.data ?? DEFAULT_SETTINGS;
  const numbers = settings.contact.numbers.filter((n) => n.whatsapp || n.calls);
  const [open, setOpen] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const general = fillMessage(settings.whatsapp?.general ?? DEFAULT_SETTINGS.whatsapp.general, null);

  const send = async () => {
    if (text.trim().length < 10 || !user) return;
    setBusy(true);
    try {
      const result = await api.enquiry({ type: 'GENERAL', name: user.name, email: user.email, phone: user.phone && /^[+\d][\d\s()-]{6,}$/.test(user.phone) ? user.phone : undefined, message: text.trim() });
      setSent(tr('acct.help.sent', { ref: result.reference }));
      setText('');
      setWriting(false);
    } catch (error) {
      Alert.alert(tr('acct.help.message'), errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AccountPage title={tr('me.items.help.label')} testID="help-screen" refresh={site.refetch}>
      <View style={{ borderRadius: 24, padding: t.space[4], gap: t.space[3], backgroundColor: t.colors.surfaceInverse }}>
        <Text variant="heading" style={{ color: t.colors.textInverse }}>{tr('acct.help.hero')}</Text>
        <Text variant="caption" style={{ color: t.colors.textInverse, opacity: 0.8 }}>{tr('acct.help.heroBody')}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Button label={tr('acct.help.ask')} full={false} onPress={() => router.push('/nia')} />
          <Button label={tr('acct.help.message')} variant="secondary" full={false} onPress={() => setWriting(true)} />
        </View>
      </View>
      {sent ? <Banner message={sent} /> : null}

      <SectionTitle>{tr('acct.help.faq')}</SectionTitle>
      <View style={{ borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, overflow: 'hidden' }}>
        {FAQ_KEYS.map((key, i) => {
          const on = open === key;
          const link = FAQ_LINKS[key];
          return (
            <View key={key} style={{ borderTopWidth: i ? 1 : 0, borderTopColor: t.colors.border }}>
              <Pressable
                onPress={() => {
                  tap();
                  LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
                  setOpen(on ? null : key);
                }}
                accessibilityRole="button"
                accessibilityState={{ expanded: on }}
                testID={`faq-${key}`}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: t.space[4], minHeight: 56 }}
              >
                <Text weight="semibold" style={{ flex: 1 }}>{tr(`acct.help.q.${key}`)}</Text>
                <Ionicons name={on ? 'remove-circle-outline' : 'add-circle-outline'} size={22} color={t.colors.highlightText} />
              </Pressable>
              {on ? (
                <View style={{ paddingHorizontal: t.space[4], paddingBottom: t.space[4], gap: t.space[2] }}>
                  <Text tone="muted">{tr(`acct.help.a.${key}`)}</Text>
                  {link ? <Button label={tr(`acct.help.go.${key}`)} variant="secondary" full={false} onPress={() => router.push(link as never)} /> : null}
                </View>
              ) : null}
            </View>
          );
        })}
      </View>

      <SectionTitle>{tr('acct.help.contact')}</SectionTitle>
      {numbers.map((n) => (
        <View key={n.digits} style={{ padding: t.space[4], gap: t.space[2], borderRadius: t.radius.card, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface }}>
          <Text variant="caption" weight="bold" style={{ color: t.colors.highlightText, textTransform: 'uppercase', letterSpacing: 1 }}>{n.label}</Text>
          <Text variant="heading">{n.display}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {n.whatsapp ? <Button label="WhatsApp" full={false} onPress={() => void openWhatsApp(n.digits, general)} /> : null}
            {n.calls ? <Button label={tr('acct.help.call')} variant="secondary" full={false} onPress={() => void Linking.openURL(`tel:+${n.digits.replace(/\D/g, '')}`).catch(() => undefined)} /> : null}
          </View>
        </View>
      ))}
      {settings.contact.emails.map((e) => (
        <Button key={e.address} label={`${e.label}: ${e.address}`} variant="ghost" onPress={() => void Linking.openURL(`mailto:${e.address}`).catch(() => undefined)} />
      ))}
      {settings.contact.hours ? <Text variant="caption" tone="muted">{settings.contact.hours}</Text> : null}
      <Text variant="caption" tone="faint">{tr('acct.help.notBooking')}</Text>
      <Button label={tr('me.items.legal.label')} variant="ghost" onPress={() => router.push('/legal')} />

      <Sheet visible={writing} title={tr('acct.help.message')} onClose={() => setWriting(false)} footer={<Button label={tr('acct.manage.send')} onPress={() => void send()} loading={busy} disabled={busy || text.trim().length < 10} />} testID="help-message-sheet">
        <Text tone="muted">{tr('acct.help.messageHint')}</Text>
        <Field label={tr('acct.help.yourMessage')} hint={tr('acct.help.min')}>
          <Input value={text} onChangeText={setText} multiline maxLength={3000} testID="help-message" />
        </Field>
      </Sheet>
    </AccountPage>
  );
}
