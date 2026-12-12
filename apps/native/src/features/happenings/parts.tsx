import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReportTarget, SaveType } from '@enhakkore/api-client';
import { Image } from 'expo-image';
import { sized } from '@/core/images';
import { router } from 'expo-router';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, Share, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api } from '@/core/api';
import { useSession } from '@/core/session/SessionProvider';
import { ReportSheet, Text, useTheme } from '@/ui';
import { CHAT_REPORT_REASONS } from '../chats/safety';
import { useSavedIds, useToggleSaved } from '../explore/data';

/** The picture at the top, with back, share and (signed in) the heart. */
export function Hero({ image, title, shareUrl, save }: { image: string | null; title: string; shareUrl: string; save?: { type: SaveType; id: string } }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const { width } = useWindowDimensions();
  const { status } = useSession();
  const saved = useSavedIds();
  const toggle = useToggleSaved();
  const isSaved = !!save && (saved.data ?? []).includes(`${save.type}:${save.id}`);
  const circle = (icon: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void, color = '#17212b') => (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={8} style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.92)' }}>
      <Ionicons name={icon} size={20} color={color} />
    </Pressable>
  );
  return (
    <View style={{ width, height: width * 0.66, backgroundColor: t.colors.header }}>
      {image ? <Image source={{ uri: sized(image, width) }} style={{ width, height: width * 0.66 }} contentFit="cover" transition={150} accessibilityLabel={title} /> : null}
      <SafeAreaView edges={['top']} style={{ position: 'absolute', left: 0, right: 0, top: 0, flexDirection: 'row', gap: t.space[2], paddingHorizontal: t.space[4], paddingTop: t.space[2] }}>
        {circle('chevron-back', tr('common.back'), () => (router.canGoBack() ? router.back() : router.replace('/')))}
        <View style={{ flex: 1 }} />
        {save && status === 'signedIn'
          ? circle(isSaved ? 'heart' : 'heart-outline', tr(isSaved ? 'happening.unsave' : 'happening.save'), () => toggle.mutate({ type: save.type, id: save.id }), isSaved ? '#e31c5f' : '#17212b')
          : null}
        {circle('share-outline', tr('xp.share'), () => void Share.share({ message: `${title}\n${shareUrl}`, url: shareUrl, title }))}
      </SafeAreaView>
    </View>
  );
}

/** "📅  Saturday 14 March 2026": one line of the facts box. */
export function Fact({ icon, children }: { icon: string; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: t.space[3] }}>
      <Text accessibilityElementsHidden importantForAccessibility="no">{icon}</Text>
      <View style={{ flex: 1 }}>{typeof children === 'string' ? <Text>{children}</Text> : children}</View>
    </View>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space[1] }}>
      <Text variant="heading" weight="bold" accessibilityRole="header">{title}</Text>
      {children}
    </View>
  );
}

/** The website's Report button, for activities and events. */
export function ReportLink({ targetType, targetId, name }: { targetType: ReportTarget; targetId: string; name: string }) {
  const { t: tr } = useTranslation();
  const [open, setOpen] = useState(false);
  const reasons = useMemo(() => CHAT_REPORT_REASONS.map((key) => ({ key, label: tr(`report.reason.${key}`), sendAs: tr(`report.reason.${key}`, { lng: 'en' }) })), [tr]);
  return (
    <>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" style={{ alignSelf: 'flex-start', paddingVertical: 8 }}>
        <Text tone="muted" style={{ textDecorationLine: 'underline' }}>{tr('happening.report')}</Text>
      </Pressable>
      <ReportSheet
        visible={open}
        title={tr('report.reportName', { name })}
        body={tr('happening.reportBody')}
        reasons={reasons}
        onSubmit={async (reason) => {
          await api.report(targetType, targetId, reason);
          Alert.alert(tr('report.thanksTitle'), tr('report.thanksBody'));
        }}
        onClose={() => setOpen(false)}
      />
    </>
  );
}
