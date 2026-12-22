import { View, type StyleProp, type ViewStyle } from 'react-native';
import { Button } from './Button';
import type { IconName } from './icons/names';
import { Icon } from './Icon';
import { Text } from './Text';
import { useTheme } from './theme';

export interface StateAction {
  label: string;
  onPress: () => void;
  /** Main action: default 'primary'. The secondary action is always quiet ('ghost'). */
  variant?: 'primary' | 'secondary';
  /** Shows the button as busy (for example while retrying). */
  loading?: boolean;
  testID?: string;
}

/** The icon circle's colours: soft gold by default, red for errors, amber for warnings such as offline. */
export type StateTone = 'gold' | 'danger' | 'warning';

export interface EmptyStateProps {
  /** A Lucide name, drawn in a soft circle. */
  icon?: IconName;
  title: string;
  body?: string | null;
  action?: StateAction;
  secondaryAction?: StateAction;
  /** Smaller, for a section inside a screen rather than the whole screen. */
  compact?: boolean;
  /** Default 'gold'. */
  tone?: StateTone;
  /** Screen readers read it out as soon as it appears (errors). */
  alert?: boolean;
  /** On the outer box; the icon circle gets `${testID}-icon`. */
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/** Widest the body text runs, so it stays easy to read on tablets. */
const BODY_WIDTH = 420;
/** Widest the main button grows. */
const BUTTON_WIDTH = 320;

/**
 * Nothing to show yet: an icon in a soft circle, a title, an optional line of
 * explanation and up to two actions. Text and actions always come from the caller.
 */
export function EmptyState({ icon, title, body, action, secondaryAction, compact = false, tone = 'gold', alert = false, testID, style }: EmptyStateProps) {
  const t = useTheme();
  const look = {
    gold: { fill: t.colors.goldSoft, ink: t.colors.highlightText },
    danger: { fill: t.colors.dangerSurface, ink: t.colors.danger },
    warning: { fill: t.colors.warningSurface, ink: t.colors.warning },
  }[tone];
  const circle = compact ? 48 : 72;
  return (
    <View
      testID={testID}
      accessibilityRole={alert ? 'alert' : undefined}
      accessibilityLiveRegion={alert ? 'polite' : undefined}
      style={[
        {
          alignItems: 'center',
          justifyContent: 'center',
          gap: compact ? t.space[2] : t.space[3],
          paddingHorizontal: compact ? t.space[4] : t.space[6],
          paddingVertical: compact ? t.space[6] : t.space[10],
        },
        style,
      ]}
    >
      {icon ? (
        <View
          testID={testID ? `${testID}-icon` : undefined}
          style={{
            width: circle,
            height: circle,
            borderRadius: circle / 2,
            marginBottom: compact ? 0 : t.space[1],
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: look.fill,
          }}
        >
          <Icon name={icon} size={compact ? t.layout.icon.lg : t.layout.icon.xl} color={look.ink} />
        </View>
      ) : null}
      <Text variant={compact ? 'label' : 'heading'} weight={compact ? 'semibold' : undefined} center accessibilityRole={compact ? undefined : 'header'}>
        {title}
      </Text>
      {body ? (
        <Text variant={compact ? 'caption' : 'body'} tone="muted" center style={{ maxWidth: BODY_WIDTH }}>
          {body}
        </Text>
      ) : null}
      {action || secondaryAction ? (
        <View style={{ alignSelf: 'stretch', alignItems: 'center', gap: t.space[1], marginTop: compact ? t.space[2] : t.space[4] }}>
          {action ? (
            // Full width up to 320 points; compact: just as wide as its label.
            <View style={compact ? null : { width: '100%', maxWidth: BUTTON_WIDTH }}>
              <Button
                label={action.label}
                variant={action.variant ?? 'primary'}
                loading={action.loading}
                onPress={action.onPress}
                full={!compact}
                testID={action.testID}
              />
            </View>
          ) : null}
          {secondaryAction ? (
            <View style={compact ? null : { width: '100%', maxWidth: BUTTON_WIDTH }}>
              <Button
                label={secondaryAction.label}
                variant="ghost"
                loading={secondaryAction.loading}
                onPress={secondaryAction.onPress}
                full={!compact}
                testID={secondaryAction.testID}
              />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
