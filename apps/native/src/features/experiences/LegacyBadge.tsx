import type { StyleProp, ViewStyle } from 'react-native';
import { Badge as UiBadge } from '@/ui';

/**
 * The small label that ten screens import from ExperiencesScreen (Place, Impact,
 * Project, Community, Gaming, Trip, Activity, Event…). Its props are frozen:
 * `gold` is the highlighted kind ("Paid promotion", "Completed project",
 * "Verified"), everything else is a quiet slate label. It now draws the design
 * system's Badge, so its text is 12 points (it was 10.5) and its colours come
 * from the theme.
 */
export function Badge({ label, gold, style }: { label: string; gold?: boolean; style?: object }) {
  return <UiBadge label={label} tone={gold ? 'gold' : 'neutral'} variant={gold ? 'solid' : 'soft'} size="sm" style={style as StyleProp<ViewStyle>} />;
}
