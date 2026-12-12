import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { Text, useTheme } from '@/ui';
import { tap } from './parts';

/** A slim Create & Host strip on Explore: visible, never in the way. */
export function HostBanner({ kind }: { kind: 'activity' | 'event' }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  return (
    <Pressable
      onPress={() => {
        tap();
        router.push('/host' as never);
      }}
      accessibilityRole="button"
      accessibilityLabel={tr('host.banner.title')}
      accessibilityHint={tr(`host.banner.${kind}`)}
      testID="explore-host-banner"
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: t.space[3], paddingVertical: t.space[2], borderRadius: 18, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, opacity: pressed ? 0.85 : 1 })}
    >
      <View style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.primary }}>
        <Ionicons name="add" size={22} color={t.colors.onPrimary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text weight="bold">{tr('host.banner.title')}</Text>
        <Text variant="caption" tone="muted" numberOfLines={1}>{tr(`host.banner.${kind}`)}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={t.colors.textFaint} />
    </Pressable>
  );
}
