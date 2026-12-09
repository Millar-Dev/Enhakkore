import type { ImpactProject } from '@enhakkore/api-client';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Linking, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WEBSITE_URL } from '@/core/config/env';
import { openLink } from '@/core/links';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { AccountButton } from '@/ui/AccountButton';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { Badge } from '../experiences/ExperiencesScreen';
import { tripWhatsApp, useSite } from '../travel/data';
import { absolute, donateUrl, splitProjects, useProjects } from './data';

const WSC_INSTAGRAM = 'https://www.instagram.com/_wsc2022';

/**
 * Impact, as on the website: WSC — We Save Children — and the Enhakkore
 * Impact projects, current and completed, with real photographs only.
 * Donating opens the website's donate page in the phone's browser (app store
 * rules keep charity giving outside the app); volunteering uses the website
 * form or WhatsApp.
 */
export function ImpactScreen() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const projects = useProjects();
  const site = useSite();
  const pull = usePullRefresh(projects.refetch);
  const wa = tripWhatsApp(site.data, null, 'general');
  const settings = site.data?.settings;
  const intro = settings?.impact?.wscIntro;
  const logo = absolute(settings?.brand?.wscLogoUrl) ?? `${WEBSITE_URL}/brand/refined/wsc-logo.png`;
  const { current, completed } = splitProjects(projects.data ?? []);

  const donate = () => void Linking.openURL(donateUrl());
  const volunteer = () => void WebBrowser.openBrowserAsync(`${WEBSITE_URL}/impact#volunteer`);

  const section = (title: string, children: ReactNode) => (
    <View style={{ gap: t.space[3] }}>
      <Text variant="heading" weight="bold" accessibilityRole="header">{title}</Text>
      {children}
    </View>
  );

  let body: ReactNode;
  if (projects.isPending) body = <ActivityIndicator style={{ marginTop: t.space[6] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />;
  else if (projects.isError && !projects.data)
    body = (
      <Card>
        <Text>{tr('impact.error')}</Text>
        <Button label={tr('common.retry')} variant="secondary" onPress={() => void projects.refetch()} />
      </Card>
    );
  else
    body = (
      <>
        {current.length ? section(tr('impact.current'), current.map((p) => <ProjectCard key={p.slug} project={p} />)) : null}
        {section(
          tr('impact.done'),
          completed.length ? (
            completed.map((p) => <ProjectCard key={p.slug} project={p} />)
          ) : (
            <Card>
              <Text weight="semibold">{tr('impact.emptyTitle')}</Text>
              <Text tone="muted">{tr('impact.emptyBody')}</Text>
            </Card>
          ),
        )}
      </>
    );

  const ways: [string, string, string, () => void][] = [
    [tr('impact.donate'), tr('impact.donateBody'), tr('impact.donate'), donate],
    [tr('impact.volunteer'), tr('impact.volunteerBody'), tr('impact.volunteerForm'), volunteer],
    ...(wa ? ([[tr('impact.partner'), tr('impact.partnerBody'), tr('impact.talkToUs'), () => void openLink(wa, router)]] as [string, string, string, () => void][]) : []),
  ];

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <OfflineBanner />
      <ScrollView contentContainerStyle={{ padding: t.space[4], gap: t.space[5], paddingBottom: t.space[8] }} refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />} testID="impact-list">
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flex: 1 }}>
            <Text variant="title" accessibilityRole="header">{tr('tabs.impact')}</Text>
            <Text tone="muted">{tr('impact.subtitle')}</Text>
          </View>
          <AccountButton />
        </View>

        {/* WSC */}
        <View style={{ borderRadius: 22, padding: t.space[5], gap: t.space[3], backgroundColor: t.colors.header }}>
          <View style={{ alignSelf: 'flex-start', borderRadius: 14, padding: 8, backgroundColor: 'white' }}>
            <Image source={{ uri: logo }} style={{ width: 120, height: 48 }} contentFit="contain" accessibilityLabel="WSC — We Save Children" />
          </View>
          <Text variant="caption" weight="bold" style={{ color: '#f3d48a', letterSpacing: 1.2 }}>{tr('impact.kicker').toUpperCase()}</Text>
          <Text variant="heading" weight="bold" style={{ color: 'white' }}>{tr('impact.headline')}</Text>
          {intro ? <Text style={{ color: 'rgba(255,255,255,0.82)' }}>{intro}</Text> : null}
          <Text variant="caption" style={{ color: 'rgba(255,255,255,0.7)' }}>{tr('impact.honest')}</Text>
          <View style={{ flexDirection: 'row', gap: t.space[2] }}>
            <View style={{ flex: 1 }}><Button label={tr('impact.donate')} onPress={donate} testID="impact-donate" /></View>
            <View style={{ flex: 1 }}><Button label={tr('impact.getInvolved')} variant="secondary" onPress={volunteer} /></View>
          </View>
          <Pressable onPress={() => void openLink(WSC_INSTAGRAM, router)} accessibilityRole="link" hitSlop={6}>
            <Text weight="semibold" style={{ color: '#f3d48a' }}>{tr('impact.instagram')}</Text>
          </Pressable>
        </View>

        {body}

        {section(
          tr('impact.ways'),
          ways.map(([title, text, label, onPress]) => (
            <Card key={title}>
              <Text weight="bold">{title}</Text>
              <Text tone="muted">{text}</Text>
              <Button label={label} variant="secondary" onPress={onPress} />
            </Card>
          )),
        )}
        <Text variant="caption" tone="muted" style={{ textAlign: 'center' }}>{tr('impact.notEveryTrip')}</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

function ProjectCard({ project }: { project: ImpactProject }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const done = project.status === 'COMPLETED';
  const image = absolute(project.heroImage);
  return (
    <Pressable
      onPress={() => router.push(`/impact/${encodeURIComponent(project.slug)}`)}
      accessibilityRole="link"
      accessibilityLabel={[project.title, project.location].join('. ')}
      testID="impact-card"
      style={({ pressed }) => ({ borderRadius: 18, overflow: 'hidden', borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, opacity: pressed ? 0.9 : 1 })}
    >
      <View style={{ width: '100%', aspectRatio: 16 / 9, backgroundColor: t.colors.surfaceRaised }}>
        {image ? <Image source={{ uri: image }} style={{ width: '100%', height: '100%' }} contentFit="cover" transition={150} /> : null}
        <Badge label={done ? tr('impact.completed') : tr(`impact.category.${project.category}`, { defaultValue: tr('impact.category.COMMUNITY') })} style={{ position: 'absolute', left: 12, top: 12 }} />
      </View>
      <View style={{ padding: t.space[4], gap: 6 }}>
        <Text variant="heading" weight="bold">{project.title}</Text>
        <Text tone="muted">{`📍 ${project.location}`}</Text>
        <Text tone="muted" numberOfLines={3}>{project.summary}</Text>
      </View>
    </Pressable>
  );
}
