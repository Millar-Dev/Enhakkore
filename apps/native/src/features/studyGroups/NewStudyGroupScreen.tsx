import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ApiError } from '@enhakkore/api-client';
import { errorMessage } from '@/core/errors';
import { useSession } from '@/core/session/SessionProvider';
import { Button, OfflineBanner, Text, TextField, useTheme } from '@/ui';
import { BackButton } from '@/ui/AccountButton';
import { pickPhoto } from '../communities/GroupLook';
import { ChoiceChips, Note, OptionCard } from '../happenings/kit';
import { NEW_STEPS, createStudyGroup, newGroupProblem, type NewStep, type NewStudyGroup, type StudyAccess, type StudyMode } from './data';

/**
 * Start a study group from the phone, with the website's endpoint
 * (POST /community/groups, kind STUDY_GROUP). Five short steps instead of one
 * long form: what you study, what it is about, how you meet, who can join,
 * and your contact for the Enhakkore team. It is published straight away and
 * the creator becomes its admin.
 */
export function NewStudyGroupScreen() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const qc = useQueryClient();
  const { user } = useSession();
  const [step, setStep] = useState<NewStep>('what');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [f, setF] = useState<NewStudyGroup>({
    name: '',
    subject: '',
    topic: '',
    course: '',
    institution: '',
    objectives: '',
    summary: '',
    description: '',
    tags: '',
    country: user?.country ?? '',
    city: user?.city ?? '',
    mode: 'ONLINE',
    schedule: '',
    access: 'open',
    password: '',
    rules: '',
    coverImage: '',
    contactName: user?.name ?? '',
    contactPhone: user?.phone ?? '',
  });
  const set = <K extends keyof NewStudyGroup>(key: K, value: NewStudyGroup[K]) => setF((x) => ({ ...x, [key]: value }));
  const index = NEW_STEPS.indexOf(step);
  const last = index === NEW_STEPS.length - 1;

  const next = () => {
    setProblem(null);
    const issue = newGroupProblem(f);
    // Only stop on problems in the steps already passed.
    if (issue && NEW_STEPS.indexOf(issue.step) <= index) {
      setStep(issue.step);
      return setProblem(tr(`listing.newGroup.problem.${issue.key}`));
    }
    if (!last) return setStep(NEW_STEPS[index + 1]!);
    void create();
  };
  const create = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const r = await createStudyGroup(f);
      await qc.invalidateQueries({ queryKey: ['studyGroups'] });
      await qc.invalidateQueries({ queryKey: ['chats'] });
      router.replace(`/study-groups/${encodeURIComponent(r.slug)}` as never);
    } catch (error) {
      setProblem(error instanceof ApiError ? Object.values(error.fields ?? {})[0] ?? error.message : errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  const cover = async () => {
    setUploading(true);
    try {
      const url = await pickPhoto();
      if (url) set('coverImage', url);
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setUploading(false);
    }
  };

  const multiline = { multiline: true, style: { minHeight: 96, textAlignVertical: 'top' as const } };

  return (
    <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1, backgroundColor: t.colors.background }} testID="new-study-group">
      <OfflineBanner />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], paddingHorizontal: t.space[3], paddingVertical: t.space[2] }}>
        <BackButton />
        <View style={{ flex: 1 }}>
          <Text variant="heading" accessibilityRole="header">{tr('studyGroups.start')}</Text>
          <Text variant="caption" tone="muted">{tr('listing.newGroup.stepOf', { n: index + 1, total: NEW_STEPS.length })}</Text>
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: t.space[4], paddingBottom: t.space[3] }} accessibilityElementsHidden importantForAccessibility="no">
        {NEW_STEPS.map((s, i) => (
          <View key={s} style={{ flex: 1, height: 5, borderRadius: 3, backgroundColor: i <= index ? t.colors.highlight : t.colors.border }} />
        ))}
      </View>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: t.space[4], gap: t.space[4], paddingBottom: t.space[8] }}>
          <View style={{ borderRadius: 24, padding: t.space[5], gap: t.space[2], backgroundColor: t.colors.header }}>
            <Text variant="caption" weight="bold" style={{ color: t.colors.gradientStart, letterSpacing: 1.2 }}>{tr(`listing.newGroup.kicker.${step}`).toUpperCase()}</Text>
            <Text variant="heading" weight="bold" style={{ color: 'white' }}>{tr(`listing.newGroup.title.${step}`)}</Text>
            <Text style={{ color: 'rgba(255,255,255,0.8)' }}>{tr(`listing.newGroup.body.${step}`)}</Text>
          </View>

          {step === 'what' ? (
            <>
              <TextField label={tr('listing.newGroup.name')} value={f.name} onChangeText={(v) => set('name', v)} maxLength={100} placeholder={tr('listing.newGroup.namePlaceholder')} />
              <TextField label={tr('listing.newGroup.subject')} value={f.subject} onChangeText={(v) => set('subject', v)} maxLength={120} placeholder={tr('listing.newGroup.subjectPlaceholder')} />
              <TextField label={tr('listing.newGroup.topic')} value={f.topic} onChangeText={(v) => set('topic', v)} maxLength={120} />
              <TextField label={tr('listing.newGroup.course')} value={f.course} onChangeText={(v) => set('course', v)} maxLength={160} />
              <TextField label={tr('listing.newGroup.institution')} value={f.institution} onChangeText={(v) => set('institution', v)} maxLength={160} />
            </>
          ) : null}

          {step === 'about' ? (
            <>
              <TextField label={tr('listing.newGroup.description')} value={f.description} onChangeText={(v) => set('description', v)} maxLength={4000} placeholder={tr('listing.newGroup.descriptionPlaceholder')} hint={`${f.description.trim().length}/20+`} {...multiline} />
              <TextField label={tr('listing.newGroup.summary')} value={f.summary} onChangeText={(v) => set('summary', v)} maxLength={300} />
              <TextField label={tr('listing.newGroup.objectives')} value={f.objectives} onChangeText={(v) => set('objectives', v)} maxLength={2000} {...multiline} />
              <TextField label={tr('listing.newGroup.tags')} value={f.tags} onChangeText={(v) => set('tags', v)} maxLength={500} autoCapitalize="none" placeholder={tr('listing.newGroup.tagsPlaceholder')} />
              <Pressable onPress={() => void cover()} disabled={uploading} accessibilityRole="button" accessibilityLabel={tr('listing.newGroup.cover')} style={{ height: 140, borderRadius: 20, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderStyle: 'dashed', borderColor: t.colors.highlight, backgroundColor: t.colors.surfaceRaised }}>
                {f.coverImage ? <Image source={{ uri: f.coverImage }} style={{ position: 'absolute', width: '100%', height: '100%' }} contentFit="cover" /> : null}
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, backgroundColor: 'rgba(7,9,15,0.6)' }}>
                  {uploading ? <ActivityIndicator color="white" size="small" /> : <Ionicons name="image-outline" size={18} color="white" />}
                  <Text variant="caption" weight="bold" style={{ color: 'white' }}>{tr(f.coverImage ? 'listing.newGroup.changeCover' : 'listing.newGroup.cover')}</Text>
                </View>
              </Pressable>
            </>
          ) : null}

          {step === 'meet' ? (
            <>
              <ChoiceChips<StudyMode> label={tr('listing.newGroup.meets')} value={f.mode} onPick={(v) => set('mode', v)} options={[['ONLINE', tr('studyGroups.mode.online')], ['IN_PERSON', tr('studyGroups.mode.inPerson')], ['BOTH', tr('studyGroups.mode.both')]]} />
              <TextField label={tr('listing.newGroup.schedule')} value={f.schedule} onChangeText={(v) => set('schedule', v)} maxLength={200} placeholder={tr('listing.newGroup.schedulePlaceholder')} />
              <TextField label={tr('listing.newGroup.city')} value={f.city} onChangeText={(v) => set('city', v)} maxLength={80} />
              <TextField label={tr('listing.newGroup.country')} value={f.country} onChangeText={(v) => set('country', v)} maxLength={80} />
            </>
          ) : null}

          {step === 'access' ? (
            <>
              {(['open', 'approval', 'private'] as StudyAccess[]).map((a) => (
                <OptionCard key={a} icon={a === 'open' ? '🌍' : a === 'approval' ? '✋' : '🔒'} title={tr(`listing.access.${a}`)} body={tr(`listing.access.${a}Body`)} selected={f.access === a} onPress={() => set('access', a)} />
              ))}
              {f.access === 'private' ? <TextField label={tr('listing.newGroup.password')} value={f.password} onChangeText={(v) => set('password', v)} secret maxLength={100} autoComplete="new-password" hint={tr('listing.newGroup.passwordHint')} showLabel={tr('listing.show')} hideLabel={tr('listing.hide')} /> : null}
              <TextField label={tr('listing.newGroup.rules')} value={f.rules} onChangeText={(v) => set('rules', v)} maxLength={3000} placeholder={tr('listing.newGroup.rulesPlaceholder')} {...multiline} />
            </>
          ) : null}

          {step === 'contact' ? (
            <>
              <TextField label={tr('listing.newGroup.contactName')} value={f.contactName} onChangeText={(v) => set('contactName', v)} maxLength={120} autoComplete="name" />
              <TextField label={tr('listing.newGroup.contactPhone')} value={f.contactPhone} onChangeText={(v) => set('contactPhone', v)} maxLength={40} keyboardType="phone-pad" autoComplete="tel" />
              <Note>{tr('listing.newGroup.adminNote')}</Note>
            </>
          ) : null}

          {problem ? <Note tone="danger">{problem}</Note> : null}
        </ScrollView>
        <View style={{ flexDirection: 'row', gap: t.space[2], paddingHorizontal: t.space[4], paddingVertical: t.space[3], borderTopWidth: 1, borderTopColor: t.colors.border }}>
          {index > 0 ? <Button label={tr('common.back')} variant="secondary" full={false} onPress={() => { setProblem(null); setStep(NEW_STEPS[index - 1]!); }} /> : null}
          <View style={{ flex: 1 }}>
            <Button label={last ? (busy ? tr('listing.newGroup.creating') : tr('listing.newGroup.create')) : tr('common.continue')} onPress={next} loading={busy} disabled={uploading} testID="new-group-next" />
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
