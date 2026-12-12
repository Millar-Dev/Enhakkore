import { Tabs } from 'expo-router';
import type { ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePrefetchPredictions } from '@/features/predictions/data';
import { usePrefetchTrips } from '@/features/travel/data';
import { useWarmTabs } from '@/features/warmup';
import { useTheme } from '@/ui';
import { ChatsIcon, CompassIcon, HeartIcon, PinIcon, PlaneIcon, TargetIcon } from '@/ui/TabIcons';

/**
 * The website's six-button bottom bar, in the same order with the same icons:
 * Explore · Experiences · Chats · Travel · Impact · Predictions.
 * My Account is the button at the top right of each screen, as on the website.
 */
const TABS: { name: string; label: string; Icon: ComponentType<{ color: string; size?: number }> }[] = [
  { name: 'index', label: 'tabs.explore', Icon: CompassIcon },
  { name: 'experiences', label: 'tabs.experiences', Icon: PinIcon },
  { name: 'chats', label: 'tabs.chats', Icon: ChatsIcon },
  { name: 'travel', label: 'tabs.travel', Icon: PlaneIcon },
  { name: 'impact', label: 'tabs.impact', Icon: HeartIcon },
  { name: 'predictions', label: 'tabs.predictions', Icon: TargetIcon },
];

export default function TabsLayout() {
  const { t } = useTranslation();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  usePrefetchTrips();
  usePrefetchPredictions();
  useWarmTabs();
  // As on the website: 10px labels, 9px and tighter on narrow phones, so all six names fit.
  const { width } = useWindowDimensions();
  const labelSize = width < 390 ? 9 : 10;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.colors.tabActive,
        tabBarInactiveTintColor: theme.colors.tabInactive,
        // Room for the icon and a full line of label text, plus the phone's home-indicator area.
        tabBarStyle: { backgroundColor: theme.colors.tabBar, borderTopColor: theme.colors.border, height: 60 + insets.bottom, paddingBottom: insets.bottom },
        // The bar pads each button by 5px on every side; six buttons need that width for their names.
        tabBarButton: ({ style, ref: _ref, ...props }) => <Pressable {...(props as object)} style={[style as object, { paddingLeft: 0, paddingRight: 0 }]} />,
        tabBarAllowFontScaling: false,
      }}
    >
      {TABS.map(({ name, label, Icon }) => (
        <Tabs.Screen key={name} name={name} options={{
            title: t(label),
            tabBarIcon: ({ color }) => <Icon color={color as string} size={22} />,
            tabBarLabel: ({ color }) => (
              <Text numberOfLines={1} allowFontScaling={false} style={{ color, fontFamily: theme.fonts.bodyMedium, fontSize: labelSize, lineHeight: labelSize + 4, letterSpacing: -0.3, marginTop: 2, textAlign: 'center' }}>
                {t(label)}
              </Text>
            ),
          }} />
      ))}
    </Tabs>
  );
}
