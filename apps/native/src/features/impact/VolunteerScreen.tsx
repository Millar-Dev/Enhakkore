import { ApiError } from '@enhakkore/api-client';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { api } from '@/core/api';
import { openLink } from '@/core/links';
import { useSession } from '@/core/session/SessionProvider';
import { Button, Card, Screen, Text, TextField, useTheme } from '@/ui';
import { tripWhatsApp, useSite } from '../travel/data';

/**
 * Volunteer with WSC: the same form as the website's Impact page. It sends a
 * VOLUNTEER enquiry to POST /community/enquiries, so the team sees it in the
 * control centre exactly as one sent from the website.
 */
export function VolunteerScreen() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { user } = useSession();
  const site = useSite();
  const wa = tripWhatsApp(site.data, null, 'general');
  const [name, setName] = useState(user?.name ?? '');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState(user?.email ?? '');
  const [skills, setSkills] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [sent, setSent] = useState<{ reference: string; message?: string } | null>(null);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/impact'));

  const send = async () => {
    const local: Record<string, string> = {};
    if (name.trim().length < 2) local.name = tr('volunteer.needName');
    if (!phone.trim() && !email.trim()) local.phone = tr('volunteer.needContact');
    if (message.trim().length < 5) local.message = tr('volunteer.needMessage');
    setFields(local);
    setError(null);
    if (Object.keys(local).length) return;
    setSending(true);
    try {
      const result = await api.enquiry({
        type: 'VOLUNTEER',
        subjectType: 'IMPACT',
        subjectTitle: 'Volunteering with WSC',
        name: name.trim(),
        phone: phone.trim(),
        email: email.trim(),
        message: message.trim(),
        details: skills.trim() ? { 'Skills (optional)': skills.trim() } : {},
      });
      setSent(result);
    } catch (caught) {
      if (caught instanceof ApiError && !caught.isNetwork) {
        setError(caught.message);
        setFields(caught.fields ?? {});
      } else setError(tr('volunteer.offline'));
    } finally {
      setSending(false);
    }
  };

  const header = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
      <Pressable onPress={back} accessibilityRole="button" accessibilityLabel={tr('common.back')} hitSlop={10}>
        <Ionicons name="chevron-back" size={26} color={t.colors.text} />
      </Pressable>
      <Text variant="title" accessibilityRole="header" style={{ flex: 1 }}>{tr('volunteer.title')}</Text>
    </View>
  );

  if (sent) {
    return (
      <Screen>
        {header}
        <Card>
          <Text variant="heading" weight="bold">{tr('volunteer.sentTitle')}</Text>
          <Text>{sent.message ?? tr('volunteer.sentBody')}</Text>
          <Text tone="muted">{tr('volunteer.reference', { reference: sent.reference })}</Text>
          {wa ? <Button label={tr('volunteer.continueWhatsApp')} variant="secondary" onPress={() => void openLink(wa, router)} /> : null}
          <Button label={tr('volunteer.done')} onPress={back} />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen keyboard>
      {header}
      <Text tone="muted">{tr('volunteer.intro')}</Text>
      <TextField label={tr('volunteer.name')} value={name} onChangeText={setName} error={fields.name} autoComplete="name" textContentType="name" />
      <TextField label={tr('volunteer.phone')} value={phone} onChangeText={setPhone} error={fields.phone} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" />
      <TextField label={tr('volunteer.email')} value={email} onChangeText={setEmail} error={fields.email} keyboardType="email-address" autoCapitalize="none" autoComplete="email" textContentType="emailAddress" />
      <TextField label={tr('volunteer.skills')} value={skills} onChangeText={setSkills} placeholder={tr('volunteer.skillsPlaceholder')} />
      <TextField label={tr('volunteer.message')} value={message} onChangeText={setMessage} error={fields.message} placeholder={tr('volunteer.messagePlaceholder')} multiline style={{ minHeight: 110, textAlignVertical: 'top' }} />
      {error ? <Text style={{ color: t.colors.danger }}>{error}</Text> : null}
      <Button label={tr('volunteer.send')} loading={sending} onPress={() => void send()} testID="volunteer-send" />
      {wa ? <Button label={tr('volunteer.orWhatsApp')} variant="ghost" onPress={() => void openLink(wa, router)} /> : null}
    </Screen>
  );
}
