'use client';

import { useTheme, type ThemePreference } from '@/lib/theme';
import { SegmentedTabs } from './Chip';
import { DsIcon } from './icons';

const OPTIONS: { value: ThemePreference; label: string; icon: React.ReactNode }[] = [
  { value: 'light', label: 'Light', icon: <DsIcon.sun size={16} /> },
  { value: 'dark', label: 'Dark', icon: <DsIcon.moon size={16} /> },
  { value: 'system', label: 'System', icon: <DsIcon.monitor size={16} /> },
];

/** Light / Dark / System. Applies at once and is remembered on this device. */
export function ThemeToggle({ className }: { className?: string }) {
  const { preference, setPreference } = useTheme();
  return <SegmentedTabs kind="radio" label="Appearance" options={OPTIONS} value={preference} onChange={setPreference} className={className} />;
}
