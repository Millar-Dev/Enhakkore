import type { ImpactProject } from '@enhakkore/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View, useWindowDimensions } from 'react-native';
import { api } from '@/core/api';
import { WEBSITE_URL } from '@/core/config/env';
import { openLink } from '@/core/links';
import { useOnline } from '@/core/net/useOnline';
import {
  Button,
  EmptyState,
  ErrorState,
  MediaCard,
  MediaMeta,
  Screen,
  ScreenHeader,
  SectionHeader,
  SkeletonRow,
  StatusPill,
  Text,
  useGutter,
  usePullRefresh,
  useTheme,
} from '@/ui';
import { tripWhatsApp, useSite } from '../travel/data';
import { absolute, monthYear, openDonate, splitProjects, useProjects } from './data';
import { PROJECTS_SHOWN, categoryKey, galleryProject, heroProject, impactSocials, projectStatus } from './display';
import { ImpactHero } from './ImpactHero';
import { ProjectGallery } from './ProjectGallery';
import { WaysToHelp, type WayToHelp } from './WaysToHelp';

/** How long a project page loaded ahead of a tap stays fresh. */
const PROJECT_WARM_MS = 5 * 60_000;

/**
 * Impact, as on the website: WSC — We Save Children — and the Enhakkore
 * Impact projects, current and completed, with real photographs only.
 * Donate shows the donation details in the app on Android and opens the
 * website on iPhone (see openDonate); Volunteer is a form in the app.
 * Every photograph, place and date comes from a project record; nothing is
 * shown in place of a missing one, and no figure is added.
 */
export function ImpactScreen() {
  const { t: tr } = useTranslation();
  const projects = useProjects();
  const site = useSite();
  // Pull to refresh reloads the projects and the WSC introduction; the list stays on screen meanwhile.
  const pull = usePullRefresh(() => Promise.all([projects.refetch(), site.refetch()]));
  return (
    <Screen
      tabRoot
      testID="impact-list"
      refresh={pull}
      header={<ScreenHeader variant="large" title={tr('tabs.impact')} subtitle={tr('impact.tagline')} testID="impact-header" />}
    >
      <ImpactContent projects={projects} site={site} />
    </Screen>
  );
}

function ImpactContent({ projects, site }: { projects: ReturnType<typeof useProjects>; site: ReturnType<typeof useSite> }) {
  const t = useTheme();
  const gutter = useGutter();
  const { t: tr, i18n } = useTranslation();
  const screen = useWindowDimensions();
  const online = useOnline();
  const queryClient = useQueryClient();
  const locale = i18n.language === 'sw' ? 'sw-TZ' : 'en-GB';
  // The column's width edge to edge, and the content's width inside the gutters.
  const columnWidth = Math.min(screen.width, t.layout.maxContent + gutter * 2);
  const listWidth = columnWidth - gutter * 2;

  const list: ImpactProject[] = Array.isArray(projects.data) ? projects.data : [];
  const { current, completed } = splitProjects(list);
  const settings = site.data?.settings;
  const logo = absolute(settings?.brand?.wscLogoUrl) ?? `${WEBSITE_URL}/brand/refined/wsc-logo.png`;
  const hero = heroProject(list);
  const gallery = galleryProject(list);
  const wa = tripWhatsApp(site.data, null, 'general');
  const socials = impactSocials(site.data);

  const open = (project: ImpactProject) => router.push(`/impact/${encodeURIComponent(project.slug)}`);
  const donate = () => openDonate();
  const volunteer = () => router.push('/impact/volunteer');

  // The project pages on screen load quietly ahead of a tap, so they open at once.
  const shownSlugs = [...current, ...completed.slice(0, PROJECTS_SHOWN)].map((p) => p.slug).join('|');
  useEffect(() => {
    if (!shownSlugs) return;
    for (const slug of shownSlugs.split('|')) {
      void queryClient.prefetchQuery({ queryKey: ['impact', 'project', slug], queryFn: () => api.impact.project(slug), staleTime: PROJECT_WARM_MS });
    }
  }, [queryClient, shownSlugs]);

  const card = (project: ImpactProject, index: number) => {
    const status = projectStatus(project.status);
    const statusLabel = tr(status.labelKey);
    const category = categoryKey(project.category);
    return (
      <MediaCard
        key={project.slug}
        layout="row"
        image={project.heroImage || null}
        title={project.title}
        titleLines={3}
        badges={<StatusPill status={status.pill} label={statusLabel} />}
        meta={
          <>
            {project.location ? (
              <MediaMeta icon="map-pin" numberOfLines={2}>
                {project.location}
              </MediaMeta>
            ) : null}
            {project.completedAt ? <MediaMeta icon="calendar">{monthYear(project.completedAt, locale)}</MediaMeta> : null}
          </>
        }
        onPress={() => open(project)}
        accessibilityLabel={[statusLabel, project.title, category ? tr(category) : null, project.location].filter(Boolean).join('. ')}
        width={listWidth}
        imagePriority={index === 0 ? 'high' : 'normal'}
        recyclingKey={project.id}
        testID="impact-card"
      />
    );
  };

  // A skeleton only while nothing is saved; a refetch keeps the cards on screen.
  const loading = !projects.data && projects.isPending;
  const failed = !projects.data && projects.isError;

  let done: ReactNode;
  if (loading) done = <SkeletonRow leading="thumbnail" count={2} testID="impact-skeleton" />;
  else if (failed)
    done = (
      <ErrorState
        compact
        body={online ? tr('impact.error') : undefined}
        offline={!online}
        onRetry={() => void projects.refetch()}
        retrying={projects.isFetching}
        testID="impact-error"
      />
    );
  else if (!completed.length)
    done = (
      <EmptyState
        compact
        icon="hand-heart"
        title={tr('impact.emptyTitle')}
        body={tr('impact.emptyBody')}
        action={{ label: tr('impact.getInvolved'), onPress: volunteer, variant: 'secondary', testID: 'impact-empty-action' }}
        testID="impact-empty"
      />
    );
  else done = <ProjectList projects={completed} render={card} testID="impact-done" title={tr('impact.done')} />;

  const ways: WayToHelp[] = [
    { key: 'donate', icon: 'hand-heart', title: tr('impact.donate'), body: tr('impact.donateBody'), action: tr('impact.donate'), onPress: donate },
    { key: 'volunteer', icon: 'users', title: tr('impact.volunteer'), body: tr('impact.volunteerBody'), action: tr('impact.volunteerForm'), onPress: volunteer },
    ...(wa
      ? [{ key: 'partner', icon: 'building-2', title: tr('impact.partner'), body: tr('impact.partnerBody'), action: tr('impact.talkToUs'), whatsapp: true, onPress: () => void openLink(wa, router) } as WayToHelp]
      : []),
  ];

  const section = { marginTop: t.space[4], gap: t.space[3] };

  return (
    <>
      <ImpactHero
        logo={logo}
        intro={settings?.impact?.wscIntro}
        photo={hero?.heroImage ?? null}
        photoLabel={hero ? tr('impact.heroPhoto', { title: hero.title }) : undefined}
        width={columnWidth}
        onDonate={donate}
        onGetInvolved={volunteer}
      />

      {current.length ? (
        <View style={section}>
          <ProjectList projects={current} render={card} testID="impact-current" title={tr('impact.current')} />
        </View>
      ) : null}

      <View style={section}>
        {/* With projects to list, the list brings its own heading (and its See all). */}
        {completed.length ? null : <SectionHeader title={tr('impact.done')} testID="impact-done" />}
        {done}
      </View>

      {gallery ? (
        <View style={section} testID="impact-photos">
          <View style={{ gap: t.space[1] }}>
            <SectionHeader title={tr('impact.gallery')} meta={tr('impact.photoCount', { count: gallery.total })} />
            <Text variant="caption" tone="muted">
              {gallery.project.title}
            </Text>
          </View>
          <ProjectGallery title={gallery.project.title} photos={gallery.photos} total={gallery.total} onOpen={() => open(gallery.project)} />
        </View>
      ) : null}

      {list.length ? (
        <View style={{ gap: t.space[2], paddingVertical: t.space[1] }} testID="impact-trust">
          <MediaMeta icon="badge-check" numberOfLines={3}>
            {tr('impact.honest')}
          </MediaMeta>
          {hero || gallery ? (
            <MediaMeta icon="shield-check" numberOfLines={3}>
              {tr('impact.consent')}
            </MediaMeta>
          ) : null}
        </View>
      ) : null}

      <View style={section}>
        <SectionHeader title={tr('impact.ways')} testID="impact-ways" />
        <WaysToHelp ways={ways} />
      </View>

      <View style={section}>
        <SectionHeader title={tr('impact.follow')} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space[2] }}>
          {socials.map((s, i) => (
            <Button
              key={s.url}
              label={s.handle}
              variant="secondary"
              size="sm"
              shape="pill"
              icon="camera"
              full={false}
              onPress={() => void openLink(s.url, router)}
              accessibilityRole="link"
              accessibilityLabel={i === 0 ? tr('impact.instagram') : tr('impact.instagramOf', { name: s.name, handle: s.handle })}
              testID={i === 0 ? 'impact-instagram' : undefined}
            />
          ))}
        </View>
      </View>

      <Text variant="caption" tone="muted" center style={{ marginTop: t.space[4], marginBottom: t.space[4] }}>
        {tr('impact.notEveryTrip')}
      </Text>
    </>
  );
}

/** A heading and its projects: the first few, then all of them after "See all". */
function ProjectList({ projects, render, title, testID }: { projects: ImpactProject[]; render: (p: ImpactProject, i: number) => ReactNode; title: string; testID: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [all, setAll] = useState(false);
  const more = !all && projects.length > PROJECTS_SHOWN;
  return (
    <View style={{ gap: t.space[3] }}>
      <SectionHeader title={title} action={more ? { label: tr('common.seeAll'), onPress: () => setAll(true) } : undefined} testID={testID} />
      {(more ? projects.slice(0, PROJECTS_SHOWN) : projects).map(render)}
    </View>
  );
}
