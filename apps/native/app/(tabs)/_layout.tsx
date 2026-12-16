import { useIsFocused } from 'expo-router';
import { Tabs } from 'expo-router/tabs';
import { useTranslation } from 'react-i18next';
import { Easing } from 'react-native';
import { usePrefetchPredictions } from '@/features/predictions/data';
import { usePrefetchTrips } from '@/features/travel/data';
import { useWarmTabs } from '@/features/warmup';
import { useTheme } from '@/ui';
import type { IconName } from '@/ui/Icon';
import { useReducedMotion } from '@/ui/motion';
import { TabBar, tabIcon } from '@/ui/TabBar';
import { useToastInset } from '@/ui/Toast';

/**
 * The website's six-button bottom bar, in the same order:
 * Explore · Experiences · Chats · Travel · Impact · Predictions.
 * My Account is the button at the top right of each screen, as on the website.
 */
const TABS: { name: string; label: string; icon: IconName }[] = [
  { name: 'index', label: 'tabs.explore', icon: 'compass' },
  { name: 'experiences', label: 'tabs.experiences', icon: 'map-pin' },
  { name: 'chats', label: 'tabs.chats', icon: 'message-circle' },
  { name: 'travel', label: 'tabs.travel', icon: 'plane' },
  { name: 'impact', label: 'tabs.impact', icon: 'hand-heart' },
  { name: 'predictions', label: 'tabs.predictions', icon: 'target' },
];

export default function TabsLayout() {
  const { t } = useTranslation();
  const theme = useTheme();
  const reduce = useReducedMotion();
  usePrefetchTrips();
  usePrefetchPredictions();
  useWarmTabs();
  // Toasts float just above the bar while the tabs are on screen (not under a pushed page).
  useToastInset(theme.layout.tabBarHeight, useIsFocused());
  const [x1, y1, x2, y2] = theme.motion.easing.standard;
  return (
    <Tabs
      tabBar={(p) => <TabBar {...p} />}
      screenOptions={{
        headerShown: false,
        // Tabs cross-fade at the page pace; with reduced motion they simply switch.
        animation: reduce ? 'none' : 'fade',
        transitionSpec: { animation: 'timing', config: { duration: theme.motion.duration.page, easing: Easing.bezier(x1, y1, x2, y2) } },
        tabBarHideOnKeyboard: true,
      }}
    >
      {TABS.map(({ name, label, icon }) => (
        <Tabs.Screen key={name} name={name} options={{ title: t(label), tabBarIcon: tabIcon(icon) }} />
      ))}
    </Tabs>
  );
}
