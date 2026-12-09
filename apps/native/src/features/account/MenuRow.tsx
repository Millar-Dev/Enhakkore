import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import { Pressable, View } from 'react-native';
import { Text, useTheme } from '@/ui';

type IconName = ComponentProps<typeof Ionicons>['name'];

/** One line of the Account Centre: icon, name, short note, and a count or an "opens the website" mark. */
export function MenuRow({ icon, label, body, count, external, danger, onPress, last }: { icon: string; label: string; body?: string; count?: number; external?: boolean; danger?: boolean; onPress: () => void; last?: boolean }) {
  const t = useTheme();
  const color = danger ? t.colors.danger : t.colors.text;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={external ? 'link' : 'button'}
      accessibilityLabel={[label, count ? String(count) : null].filter(Boolean).join(', ')}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: t.space[3],
        minHeight: 56,
        paddingVertical: t.space[2],
        paddingHorizontal: t.space[4],
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: t.colors.border,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Ionicons name={icon as IconName} size={20} color={color} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="label" style={{ color }}>
          {label}
        </Text>
        {body ? (
          <Text variant="caption" tone="muted" numberOfLines={2}>
            {body}
          </Text>
        ) : null}
      </View>
      {count ? (
        <View style={{ minWidth: 22, height: 22, paddingHorizontal: 6, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.primary }}>
          <Text variant="caption" tone="onPrimary">
            {count > 99 ? '99+' : count}
          </Text>
        </View>
      ) : null}
      <Ionicons name={external ? 'open-outline' : 'chevron-forward'} size={16} color={t.colors.textMuted} />
    </Pressable>
  );
}
