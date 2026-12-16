import type { StyleProp, ViewStyle } from 'react-native';
import { Badge, type BadgeTone } from './Badge';

export type PillStatus = 'open' | 'full' | 'closed' | 'pending' | 'confirmed' | 'cancelled' | 'won' | 'lost' | 'live' | 'draft' | 'completed' | 'upcoming';

/** The one colour for each state, so "Open" or "Lost" looks the same on every screen. */
export const STATUS_TONE: Record<PillStatus, Extract<BadgeTone, 'neutral' | 'success' | 'warning' | 'danger' | 'info'>> = {
  open: 'success',
  confirmed: 'success',
  won: 'success',
  completed: 'success',
  full: 'warning',
  pending: 'warning',
  cancelled: 'danger',
  lost: 'danger',
  live: 'danger',
  upcoming: 'info',
  closed: 'neutral',
  draft: 'neutral',
};

export interface StatusPillProps {
  status: PillStatus;
  /** The words shown, always from the caller and translated ("Open", "Imejaa"). */
  label: string;
  /** 'soft' (default) or 'solid' for a stronger mark, such as LIVE on a score card. */
  variant?: 'soft' | 'solid';
  size?: 'sm' | 'md';
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/** The state of an activity, booking, trip or prediction, in its status colour. "live" adds a still dot. */
export function StatusPill({ status, label, variant = 'soft', size = 'md', testID, style }: StatusPillProps) {
  return <Badge label={label} tone={STATUS_TONE[status]} variant={variant} dot={status === 'live'} size={size} testID={testID} style={style} />;
}
