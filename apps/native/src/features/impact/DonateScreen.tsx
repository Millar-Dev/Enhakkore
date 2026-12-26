import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { errorMessage } from '@/core/errors';
import { openLink } from '@/core/links';
import { Button, Card, Screen, Text, useTheme } from '@/ui';
import { tripWhatsApp, useSite } from '../travel/data';
import { donationAccounts, useProjects } from './data';

/**
 * Donate (Android): the same steps as the website's donate page. The app
 * takes no payment: it shows the donation accounts set in Payment settings
 * (bank transfer), then the giver sends their confirmation on WhatsApp and
 * the team checks it. On iPhone, Donate opens the website instead (Apple
 * only allows in-app giving for approved nonprofits).
 */
export function DonateScreen({ projectSlug }: { projectSlug?: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const site = useSite();
  const projects = useProjects();
  const settings = site.data?.settings;
  const accounts = donationAccounts(site.data);
  const project = projectSlug ? projects.data?.find((p) => p.slug === projectSlug) : undefined;
  const confirmWa = tripWhatsApp(site.data, null, 'donation');
  const askWa = tripWhatsApp(site.data, null, 'general');
  const back = () => (router.canGoBack() ? router.back() : router.replace('/impact'));

  return (
    <Screen>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
        <Pressable onPress={back} accessibilityRole="button" accessibilityLabel={tr('common.back')} hitSlop={10}>
          <Ionicons name="chevron-back" size={26} color={t.colors.text} />
        </Pressable>
        <Text variant="title" accessibilityRole="header" style={{ flex: 1 }}>{tr('donate.title')}</Text>
      </View>
      {settings?.impact?.donationIntro ? <Text tone="muted">{settings.impact.donationIntro}</Text> : null}
      {project ? <Text weight="semibold">{tr('donate.givingTo', { title: project.title })}</Text> : null}

      {settings && !settings.impact?.donationAccountConfirmed ? (
        <View style={{ borderRadius: 14, padding: t.space[4], gap: 4, backgroundColor: t.colors.goldSoft }}>
          <Text weight="bold">{tr('donate.beforeTitle')}</Text>
          <Text>{tr('donate.beforeBody')}</Text>
          {askWa ? <Button label={tr('donate.askFirst')} variant="secondary" onPress={() => void openLink(askWa, router)} /> : null}
        </View>
      ) : null}

      <Card>
        <Text variant="caption" weight="bold" tone="muted">{tr('donate.step1').toUpperCase()}</Text>
        {site.isPending ? (
          <ActivityIndicator color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
        ) : site.isError && !site.data ? (
          <View testID="donate-load-error" style={{ gap: t.space[2], paddingTop: t.space[2] }}>
            <Text>{errorMessage(site.error)}</Text>
            <Button label={tr('common.retry')} variant="secondary" onPress={() => void site.refetch()} />
          </View>
        ) : accounts.length === 0 ? (
          <Text>{tr('donate.noAccounts')}</Text>
        ) : (
          accounts.map((a) => (
            <View key={a.id} style={{ gap: t.space[2], paddingTop: t.space[2] }}>
              <Text variant="heading" weight="bold">{a.name}</Text>
              {a.accountName ? <Detail label={tr('donate.accountName')} value={a.accountName} /> : null}
              {a.accountNumber ? <Detail label={tr('donate.accountNumber')} value={a.accountNumber} mono /> : null}
              {a.provider ? <Text tone="muted">{tr('donate.provider', { provider: a.provider })}</Text> : null}
              {a.extraDetails ? <Text tone="muted">{a.extraDetails}</Text> : null}
              {a.instructions ? <Text>{a.instructions}</Text> : null}
              {a.referenceFormat ? <Text tone="muted">{tr('donate.reference', { format: a.referenceFormat })}</Text> : null}
            </View>
          ))
        )}
        <Text variant="caption" tone="muted">{tr('donate.noCards')}</Text>
      </Card>

      <Card>
        <Text variant="caption" weight="bold" tone="muted">{tr('donate.step2').toUpperCase()}</Text>
        <Text>{tr('donate.confirmBody')}</Text>
        {confirmWa ? <Button label={tr('donate.sendConfirmation')} onPress={() => void openLink(confirmWa, router)} testID="donate-confirm" /> : null}
      </Card>

      {settings?.impact?.donationUse ? (
        <Card>
          <Text weight="bold">{tr('donate.whereTitle')}</Text>
          <Text tone="muted">{settings.impact.donationUse}</Text>
        </Card>
      ) : null}
      <Card>
        <Text weight="bold">{tr('donate.whoTitle')}</Text>
        <Text tone="muted">{tr('donate.whoBody')}</Text>
      </Card>
    </Screen>
  );
}

/** One account detail; long-press the value to copy it. */
function Detail({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  return (
    <View style={{ borderRadius: 12, padding: t.space[3], backgroundColor: t.colors.surfaceRaised }}>
      <Text variant="caption" weight="bold" tone="muted">{label.toUpperCase()}</Text>
      <Text variant="heading" weight="bold" selectable style={mono ? { fontVariant: ['tabular-nums'], letterSpacing: 0.5 } : undefined}>{value}</Text>
      <Text variant="caption" tone="muted">{tr('donate.holdToCopy')}</Text>
    </View>
  );
}
