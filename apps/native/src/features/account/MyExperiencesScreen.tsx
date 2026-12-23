import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Button, Text, useTheme } from '@/ui';
import { ticketText } from '../happenings/TicketNotes';
import { statusTone } from './hosting';
import { EXPERIENCE_TABS, appPathFor, experienceCount, isPublicStatus, plainStatus, useMyExperiences, type ExperienceItem, type ExperienceTab } from './records';
import { AccountPage, ChipTabs, Empty, Loading, RowCard, SectionTitle, StatusPill } from './ui';

const KIND_ICON: Record<string, 'calendar-outline' | 'walk-outline' | 'game-controller-outline' | 'time-outline'> = { Event: 'calendar-outline', Activity: 'walk-outline', Session: 'time-outline', Gaming: 'game-controller-outline' };

/**
 * My experiences: everything the member signed up for, joined or published,
 * from the same list as the website. Each row opens its page in the app.
 */
export function MyExperiencesScreen() {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const query = useMyExperiences();
  const [tab, setTab] = useState<ExperienceTab>('upcoming');
  const data = query.data;
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(i18n.language, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : null);
  const status = (s: string) => tr(`acct.status.${s}`, { defaultValue: plainStatus(s) });
  const go = (href: string) => {
    const route = appPathFor(href);
    return route ? () => router.push(route as never) : undefined;
  };

  const list = (items: ExperienceItem[], empty: string, action?: [string, string]) =>
    items.length === 0 ? (
      <Empty icon="sparkles-outline" text={empty} action={action?.[0]} onAction={action ? () => router.push(action[1] as never) : undefined} />
    ) : (
      items.map((item, i) => (
        <RowCard
          key={`${item.href}-${i}`}
          icon={KIND_ICON[item.kind] ?? 'sparkles-outline'}
          title={item.title}
          lines={[tr(`acct.experiences.kind.${item.kind}`, { defaultValue: item.kind }), when(item.startsAt), item.reference ? tr('bookings.reference', { ref: item.reference }) : null, ticketText(item.ticket, i18n.language).join(' ') || null]}
          right={<StatusPill label={status(item.status)} tone={statusTone(item.status)} />}
          onPress={go(item.href)}
          testID={`experience-${i}`}
        />
      ))
    );

  return (
    <AccountPage
      title={tr('me.items.myExperiences.label')}
      testID="my-experiences-screen"
      refresh={query.refetch}
      top={<ChipTabs testID="experiences-tab" value={tab} onChange={setTab} items={EXPERIENCE_TABS.map((key) => ({ key, label: tr(`acct.experiences.tab.${key}`), count: experienceCount(data, key) }))} />}
    >
      {!data ? (
        <Loading query={query} />
      ) : tab === 'upcoming' ? (
        list(data.upcoming, tr('acct.experiences.noneUpcoming'), [tr('acct.experiences.find'), '/experiences'])
      ) : tab === 'past' ? (
        list(data.past, tr('acct.experiences.nonePast'))
      ) : tab === 'groups' ? (
        <>
          <SectionTitle count={data.teams.length}>{tr('acct.experiences.teams')}</SectionTitle>
          {data.teams.length === 0 ? (
            <Empty icon="game-controller-outline" text={tr('acct.experiences.noTeams')} action={tr('acct.experiences.gaming')} onAction={() => router.push('/gaming')} />
          ) : (
            data.teams.map((team, i) => (
              <RowCard
                key={`team-${i}`}
                icon="people-outline"
                title={`${team.teamName ?? tr('acct.experiences.team')} · ${team.tournament}`}
                lines={[team.captain ? tr('acct.experiences.captain') : tr('acct.experiences.member'), team.members.length ? team.members.join(', ') : null]}
                onPress={go(team.href)}
              >
                {team.inviteCode ? (
                  <View style={{ alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10, backgroundColor: t.colors.accent }}>
                    <Text variant="caption" selectable style={{ color: t.colors.onAccent }}>{tr('acct.experiences.teamCode', { code: team.inviteCode })}</Text>
                  </View>
                ) : null}
              </RowCard>
            ))
          )}
          <SectionTitle count={data.communities.length}>{tr('acct.experiences.communities')}</SectionTitle>
          {data.communities.length === 0 ? (
            <Empty icon="people-circle-outline" text={tr('acct.experiences.noCommunities')} action={tr('acct.experiences.findCommunity')} onAction={() => router.push('/experiences')} />
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {data.communities.map((c) => {
                const open = go(c.href);
                return <Button key={c.href} label={c.name} variant="secondary" full={false} onPress={open ?? (() => undefined)} disabled={!open} />;
              })}
            </View>
          )}
        </>
      ) : (
        <>
          <Button label={tr('acct.experiences.openHosting')} onPress={() => router.push('/account/hosting' as never)} />
          <SectionTitle count={data.published.length}>{tr('acct.experiences.published')}</SectionTitle>
          {data.published.length === 0 ? (
            <Empty icon="megaphone-outline" text={tr('acct.experiences.nonePublished')} action={tr('acct.experiences.publish')} onAction={() => router.push('/host')} />
          ) : (
            data.published.map((p, i) => (
              <RowCard key={`${p.href}-${i}`} icon="walk-outline" title={p.title} lines={[when(p.startsAt)]} right={<StatusPill label={status(p.status)} tone={statusTone(p.status)} />} onPress={isPublicStatus(p.status) ? go(p.href) : undefined} />
            ))
          )}
          <SectionTitle count={data.eventPlans.length}>{tr('acct.experiences.plans')}</SectionTitle>
          {data.eventPlans.length === 0 ? (
            <Empty icon="clipboard-outline" text={tr('acct.experiences.nonePlans')} />
          ) : (
            data.eventPlans.map((plan) => (
              <RowCard key={plan.reference} icon="clipboard-outline" title={plan.reference} lines={[new Date(plan.createdAt).toLocaleDateString(i18n.language), plan.message]} right={<StatusPill label={status(plan.status)} tone={statusTone(plan.status)} />} />
            ))
          )}
        </>
      )}
      {data ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: t.space[2] }}>
          <Button label={tr('acct.experiences.saved', { count: data.savedCount })} variant="ghost" full={false} onPress={() => router.push('/account/saved' as never)} />
          <Button label={tr('me.items.notifications.label')} variant="ghost" full={false} onPress={() => router.push('/account/notifications')} />
        </View>
      ) : null}
    </AccountPage>
  );
}
