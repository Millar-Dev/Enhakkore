import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, FlatList, Linking, Pressable, RefreshControl, ScrollView, Share, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WEBSITE_URL } from '@/core/config/env';
import { openLink } from '@/core/links';
import { Button, Card, OfflineBanner, Text, useTheme } from '@/ui';
import { usePullRefresh } from '@/ui/usePullRefresh';
import { Badge } from '../experiences/ExperiencesScreen';
import { useSite } from '../travel/data';
import { absolute, donateUrl, fundingOf, isWsc, longDate, monthYear, useProject } from './data';

/**
 * One Impact project, as on the website's project page: photographs, the
 * summary and story, the facts the team recorded, updates, verified donations
 * (only when switched on) and the partner. Donate opens the website's donate
 * page for this project in the phone's browser.
 */
export function ProjectScreen({ slug }: { slug: string }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const { width } = useWindowDimensions();
  const [photoIndex, setPhotoIndex] = useState(0);
  const query = useProject(slug);
  const site = useSite();
  const pull = usePullRefresh(query.refetch);
  const locale = i18n.language === 'sw' ? 'sw-TZ' : 'en-GB';
  const webUrl = `${WEBSITE_URL}/impact/${encodeURIComponent(slug)}`;

  const circle = (icon: 'chevron-back' | 'share-outline', label: string, onPress: () => void) => (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={8} style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.92)' }}>
      <Ionicons name={icon} size={icon === 'chevron-back' ? 22 : 20} color="#17212b" />
    </Pressable>
  );
  const back = circle('chevron-back', tr('common.back'), () => (router.canGoBack() ? router.back() : router.replace('/impact')));

  const project = query.data;
  if (!project) {
    return (
      <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: t.colors.background }}>
        <OfflineBanner />
        <View style={{ padding: t.space[4] }}>{back}</View>
        {query.isError ? (
          <Card style={{ margin: t.space[4] }}>
            <Text>{tr('impact.projectError')}</Text>
            <Button label={tr('common.retry')} variant="secondary" onPress={() => void query.refetch()} />
          </Card>
        ) : (
          <ActivityIndicator style={{ marginTop: t.space[8] }} color={t.colors.primary} accessibilityLabel={tr('common.loading')} />
        )}
      </SafeAreaView>
    );
  }

  const done = project.status === 'COMPLETED';
  const photos = [project.heroImage, ...project.gallery].map(absolute).filter((src, i, all): src is string => !!src && all.indexOf(src) === i);
  const funding = fundingOf(project);
  const wscLogo = absolute(site.data?.settings.brand?.wscLogoUrl);
  const share = () => void Share.share({ message: `${project.title}\n${webUrl}`, url: webUrl, title: project.title });
  const donate = () => void Linking.openURL(donateUrl(project.slug));
  const facts = ([
    [tr('impact.fact.for'), project.beneficiaryGroup],
    [tr('impact.fact.where'), project.location],
    [tr('impact.fact.reach'), project.beneficiaries ? tr('impact.reach', { count: project.beneficiaries }) : null],
    [tr('impact.fact.completed'), project.completedAt ? monthYear(project.completedAt, locale) : null],
  ] as [string, string | null][]).filter((f): f is [string, string] => !!f[1]);
  const description = project.description.startsWith(project.summary) ? project.description.slice(project.summary.length).trim() : project.description;

  return (
    <View style={{ flex: 1, backgroundColor: t.colors.background }} testID="impact-page">
      <ScrollView refreshControl={<RefreshControl {...pull} tintColor={t.colors.primary} />} contentContainerStyle={{ paddingBottom: 96 }}>
        <View style={{ width, height: width * 0.66, backgroundColor: t.colors.surfaceRaised }}>
          {photos.length ? (
            <FlatList
              data={photos}
              keyExtractor={(src, i) => `${i}:${src}`}
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              onMomentumScrollEnd={(e) => setPhotoIndex(Math.round(e.nativeEvent.contentOffset.x / width))}
              renderItem={({ item }) => <Image source={{ uri: item }} style={{ width, height: width * 0.66 }} contentFit="cover" transition={150} accessibilityLabel={project.title} />}
            />
          ) : null}
          <SafeAreaView edges={['top']} style={{ position: 'absolute', left: 0, right: 0, top: 0, flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: t.space[4], paddingTop: t.space[2] }}>
            {back}
            {circle('share-outline', tr('xp.share'), share)}
          </SafeAreaView>
          {photos.length > 1 ? (
            <View style={{ position: 'absolute', right: 12, bottom: 28, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, backgroundColor: 'rgba(0,0,0,0.6)' }}>
              <Text variant="caption" weight="semibold" style={{ color: 'white' }}>{`${photoIndex + 1} / ${photos.length}`}</Text>
            </View>
          ) : null}
        </View>

        <View style={{ marginTop: -16, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: t.colors.background, padding: t.space[4], paddingTop: t.space[5], gap: t.space[4] }}>
          <OfflineBanner />
          <View style={{ gap: t.space[2] }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
              <Badge label={done ? tr('impact.completedProject') : tr('impact.project')} gold={done} />
              <Badge label={tr(`impact.category.${project.category}`, { defaultValue: tr('impact.category.COMMUNITY') })} />
            </View>
            <Text variant="title" accessibilityRole="header">{project.title}</Text>
            <Text tone="muted">{`📍 ${project.location}`}</Text>
          </View>

          <Text variant="heading">{project.summary}</Text>
          {description ? <Text style={{ lineHeight: 22 }}>{description}</Text> : null}

          {facts.length ? (
            <View style={{ borderRadius: 14, borderWidth: 1, borderColor: t.colors.border }}>
              {facts.map(([label, value], i) => (
                <View key={label} style={{ flexDirection: 'row', gap: t.space[3], padding: t.space[3], borderTopWidth: i ? 1 : 0, borderTopColor: t.colors.border }}>
                  <Text tone="muted" style={{ width: 110 }}>{label}</Text>
                  <Text weight="semibold" style={{ flex: 1 }}>{value}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {project.videoUrl ? <Button label={tr('impact.watchVideo')} variant="secondary" onPress={() => void openLink(project.videoUrl!, router)} /> : null}

          {funding ? (
            <Card>
              <Text tone="muted">{tr('impact.verified')}</Text>
              <Text variant="title">{funding.raised}</Text>
              {funding.goal && funding.percent !== null ? (
                <>
                  <View style={{ height: 8, borderRadius: 999, overflow: 'hidden', backgroundColor: t.colors.surfaceRaised }}>
                    <View style={{ width: `${funding.percent}%`, height: '100%', borderRadius: 999, backgroundColor: '#b8862b' }} />
                  </View>
                  <Text tone="muted">{tr('impact.ofGoal', { goal: funding.goal })}</Text>
                </>
              ) : null}
              <Text variant="caption" tone="muted">{tr('impact.verifiedNote')}</Text>
            </Card>
          ) : null}

          {project.partnerName ? (
            <Card>
              {isWsc(project.partnerName) && wscLogo ? <Image source={{ uri: wscLogo }} style={{ width: 120, height: 48 }} contentFit="contain" accessibilityLabel="WSC — We Save Children" /> : null}
              <Text weight="bold">{tr('impact.with', { name: project.partnerName })}</Text>
              {project.partnerNote ? <Text tone="muted">{project.partnerNote}</Text> : null}
            </Card>
          ) : null}

          {project.updates.length ? (
            <View style={{ gap: t.space[3] }}>
              <Text variant="heading" weight="bold" accessibilityRole="header">{tr('impact.updates')}</Text>
              {project.updates.map((u) => (
                <Card key={u.id}>
                  <Text variant="caption" tone="muted">{longDate(u.publishedAt, locale)}</Text>
                  <Text weight="bold">{u.title}</Text>
                  <Text>{u.body}</Text>
                </Card>
              ))}
            </View>
          ) : null}

          {photos.length ? <Text variant="caption" tone="muted">{tr('impact.consent')}</Text> : null}
        </View>
      </ScrollView>

      <SafeAreaView edges={['bottom']} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: t.space[4], paddingTop: t.space[3], backgroundColor: t.colors.background, borderTopWidth: 1, borderTopColor: t.colors.border }}>
        <View style={{ paddingBottom: t.space[3] }}>
          <Button label={tr('impact.donate')} onPress={donate} testID="project-donate" />
        </View>
      </SafeAreaView>
    </View>
  );
}
