import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Pressable, ScrollView, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text, useTheme } from '@/ui';
import { lightTap } from '@/ui/motion';

/**
 * Small building blocks shared by the listing screens (activities, events,
 * places, communities, study groups, private trips): a bottom sheet, pill
 * tabs in navy and gold, and tap-to-pick chips. No plain form stacks.
 */

/** A bottom sheet with a grab handle, a title and a close button. */
export function Sheet({ visible, title, subtitle, onClose, children, footer, testID }: { visible: boolean; title: string; subtitle?: string | null; onClose: () => void; children: ReactNode; footer?: ReactNode; testID?: string }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: 'rgba(7,9,15,0.55)' }}>
        <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityRole="button" accessibilityLabel={tr('common.close')} />
        <KeyboardAvoidingView behavior="padding" style={{ maxHeight: '92%' }}>
          <SafeAreaView edges={['bottom']} style={{ backgroundColor: t.colors.background, borderTopLeftRadius: 28, borderTopRightRadius: 28, overflow: 'hidden' }} testID={testID}>
            <View style={{ alignItems: 'center', paddingTop: 10 }}>
              <View style={{ width: 44, height: 5, borderRadius: 3, backgroundColor: t.colors.borderStrong }} />
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: t.space[3], paddingHorizontal: t.space[4], paddingTop: t.space[3], paddingBottom: t.space[2] }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="heading" weight="bold" accessibilityRole="header">{title}</Text>
                {subtitle ? <Text variant="caption" tone="muted">{subtitle}</Text> : null}
              </View>
              <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={tr('common.close')} hitSlop={10} style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.surfaceRaised }}>
                <Ionicons name="close" size={20} color={t.colors.text} />
              </Pressable>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: t.space[4], paddingTop: t.space[2], gap: t.space[3] }}>
              {children}
            </ScrollView>
            {footer ? <View style={{ paddingHorizontal: t.space[4], paddingBottom: t.space[3], paddingTop: t.space[2], borderTopWidth: 1, borderTopColor: t.colors.border }}>{footer}</View> : null}
          </SafeAreaView>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

/** Section tabs as navy pills with gold text when selected (the website's ListingTabs look). */
export function PillTabs<K extends string>({ items, selected, onSelect, label }: { items: [K, string][]; selected: K; onSelect: (key: K) => void; label: string }) {
  const t = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" accessibilityLabel={label} contentContainerStyle={{ gap: 6, paddingVertical: 2 }}>
      {items.map(([key, text]) => {
        const on = key === selected;
        return (
          <Pressable
            key={key}
            onPress={() => {
              if (!on) lightTap();
              onSelect(key);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            testID={`tab-${key}`}
            style={{ minHeight: 40, justifyContent: 'center', paddingHorizontal: t.space[4], borderRadius: 999, backgroundColor: on ? t.colors.header : t.colors.surfaceRaised, borderWidth: 1, borderColor: on ? t.colors.header : t.colors.border }}
          >
            <Text weight="bold" variant="label" style={{ color: on ? t.colors.gradientStart : t.colors.text }}>{text}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** Tap-to-pick choices (one at a time), the selected one in champagne. */
export function ChoiceChips<K extends string>({ options, value, onPick, label, wrap = true }: { options: [K, string][]; value: K | null; onPick: (key: K) => void; label?: string; wrap?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space[2] }}>
      {label ? <Text variant="label" weight="semibold" tone="muted">{label}</Text> : null}
      <View style={{ flexDirection: 'row', flexWrap: wrap ? 'wrap' : 'nowrap', gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map(([key, text]) => {
          const on = key === value;
          return (
            <Pressable
              key={key}
              onPress={() => {
                if (!on) lightTap();
                onPick(key);
              }}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              style={{ minHeight: 40, justifyContent: 'center', paddingHorizontal: t.space[4], borderRadius: 999, borderWidth: 1, borderColor: on ? t.colors.highlight : t.colors.border, backgroundColor: on ? t.colors.highlight : t.colors.surface }}
            >
              <Text variant="label" weight="semibold" style={{ color: on ? t.colors.onHighlight : t.colors.text }}>{text}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** A big tappable option card (title, help line), for "who can join" style choices. */
export function OptionCard({ title, body, selected, onPress, icon }: { title: string; body?: string; selected: boolean; onPress: () => void; icon?: string }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={() => {
        if (!selected) lightTap();
        onPress();
      }}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      style={{ flexDirection: 'row', gap: t.space[3], padding: t.space[4], borderRadius: 18, borderWidth: selected ? 2 : 1, borderColor: selected ? t.colors.highlight : t.colors.border, backgroundColor: selected ? t.colors.accent : t.colors.surface }}
    >
      {icon ? <Text variant="heading">{icon}</Text> : null}
      <View style={{ flex: 1, gap: 2 }}>
        <Text weight="bold">{title}</Text>
        {body ? <Text variant="caption" tone="muted">{body}</Text> : null}
      </View>
      <Ionicons name={selected ? 'checkmark-circle' : 'ellipse-outline'} size={22} color={selected ? t.colors.highlightText : t.colors.borderStrong} />
    </Pressable>
  );
}

/** − 2 + : a quantity stepper. */
export function Stepper({ value, min = 1, max, onChange, label }: { value: number; min?: number; max: number; onChange: (n: number) => void; label: string }) {
  const t = useTheme();
  const btn = (icon: 'remove' | 'add', next: number, disabled: boolean, a11y: string) => (
    <Pressable
      onPress={() => {
        lightTap();
        onChange(next);
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: disabled ? t.colors.surfaceRaised : t.colors.header, opacity: disabled ? 0.5 : 1 }}
    >
      <Ionicons name={icon} size={20} color={disabled ? t.colors.textFaint : t.colors.gradientStart} />
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }} accessibilityLabel={label} accessibilityValue={{ now: value, min, max }}>
      <Text weight="semibold" style={{ flex: 1 }}>{label}</Text>
      {btn('remove', Math.max(min, value - 1), value <= min, `${label} −`)}
      <Text variant="heading" weight="bold" style={{ minWidth: 28, textAlign: 'center' }}>{value}</Text>
      {btn('add', Math.min(max, value + 1), value >= max, `${label} +`)}
    </View>
  );
}

/** A soft note box (beige), for status lines and empty states. */
export function Note({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'success' | 'danger' }) {
  const t = useTheme();
  const bg = tone === 'success' ? (t.name === 'dark' ? t.colors.surfaceRaised : '#e6f4ec') : tone === 'danger' ? t.colors.dangerSurface : t.colors.surfaceRaised;
  return (
    <View style={{ borderRadius: 16, padding: t.space[4], backgroundColor: bg }}>
      {typeof children === 'string' ? <Text tone={tone === 'muted' ? 'muted' : tone} accessibilityLiveRegion="polite">{children}</Text> : children}
    </View>
  );
}
