import { useTranslation } from 'react-i18next';
import type { StyleProp, ViewStyle } from 'react-native';
import { EmptyState, type StateAction } from './EmptyState';

export interface ErrorStateProps {
  /** Default states.error.title ("Something went wrong"), or states.offline.title when offline. */
  title?: string;
  /** Default: a short explanation (states.error.body / states.offline.body); null shows none. */
  body?: string | null;
  /** Adds a "Try again" button (common.retry). */
  onRetry?: () => void;
  /** True while the retry is running: the button shows as busy. */
  retrying?: boolean;
  /** No connection and nothing saved: a wifi-off icon and offline wording. */
  offline?: boolean;
  compact?: boolean;
  /** A second, quieter way out ("Go back"). */
  secondaryAction?: StateAction;
  /** Default 'error-state'; the retry button gets `${testID}-retry`. */
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Loading failed and there is nothing saved to show. Screen readers read it out.
 * When saved content is on screen, keep showing it (with the offline banner) instead.
 */
export function ErrorState({ title, body, onRetry, retrying, offline = false, compact, secondaryAction, testID = 'error-state', style }: ErrorStateProps) {
  const { t: tr } = useTranslation();
  const kind = offline ? 'offline' : 'error';
  return (
    <EmptyState
      icon={offline ? 'wifi-off' : 'circle-alert'}
      tone={offline ? 'warning' : 'danger'}
      title={title ?? tr(`states.${kind}.title`)}
      body={body === null ? null : (body ?? tr(`states.${kind}.body`))}
      action={onRetry ? { label: tr('common.retry'), onPress: onRetry, variant: 'secondary', loading: retrying, testID: `${testID}-retry` } : undefined}
      secondaryAction={secondaryAction}
      compact={compact}
      alert
      testID={testID}
      style={style}
    />
  );
}
