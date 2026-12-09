import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/ui';

type IconName = keyof typeof Ionicons.glyphMap;

const TABS: { name: string; label: string; icon: IconName }[] = [
  { name: 'index', label: 'tabs.explore', icon: 'compass-outline' },
  { name: 'experiences', label: 'tabs.experiences', icon: 'sparkles-outline' },
  { name: 'chats', label: 'tabs.chats', icon: 'chatbubbles-outline' },
  { name: 'nearby', label: 'tabs.nearby', icon: 'location-outline' },
  { name: 'me', label: 'tabs.me', icon: 'person-circle-outline' },
];

export default function TabsLayout() {
  const { t } = useTranslation();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.colors.tabActive,
        tabBarInactiveTintColor: theme.colors.tabInactive,
        // Room for the icon and a full line of label text, plus the phone's home-indicator area.
        tabBarStyle: { backgroundColor: theme.colors.tabBar, borderTopColor: theme.colors.border, height: 60 + insets.bottom, paddingBottom: insets.bottom },
        tabBarLabelStyle: { fontFamily: theme.fonts.bodyMedium, fontSize: 11, lineHeight: 15 },
        tabBarAllowFontScaling: false,
      }}
    >
      {TABS.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: t(tab.label),
            tabBarIcon: ({ color }) => <Ionicons name={tab.icon} color={color as string} size={22} />,
          }}
        />
      ))}
    </Tabs>
  );
}
