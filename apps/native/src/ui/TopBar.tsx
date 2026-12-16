import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { AccountButton } from './AccountButton';
import { useGutter } from './layout';
import { BrandMark } from './Logo';
import { timing, useReducedMotion } from './motion';
import { PressableScale } from './PressableScale';
import { Text } from './Text';
import { useTheme } from './theme';

export interface TopBarSearch {
  /** The field the bar shows: usually a SearchField with autoFocus. */
  field: ReactNode;
  /** Leaves search mode: the bar shows its usual content again. */
  onCancel: () => void;
  /** The Cancel button's words. Default common.cancel. */
  cancelLabel?: string;
  /** On the Cancel button. */
  cancelTestID?: string;
}

export interface TopBarProps {
  /**
   * The screen's name. Nothing large shows it (the tab bar already does): it is a
   * header that only screen readers hear, at the start of the screen.
   */
  title: string;
  /** The gold brand mark at the start, decorative (hidden from screen readers). Default true. */
  brand?: boolean;
  /** After the mark: a selector (CountryPill) or a short label. It gets the width the actions leave. */
  leading?: ReactNode;
  /** The screen's own IconButtons (40 points, 48 to the finger), on the right before the account button. */
  actions?: ReactNode;
  /** The account button at the far right. Default true. */
  account?: boolean;
  /** Search mode: while set, the bar shows this field and a Cancel button instead, at the same height. */
  search?: TopBarSearch | null;
  /** On the bar; the hidden title gets `${testID}-title`. */
  testID?: string;
  /** The outer box (margins, or a side padding to change: it pads itself with the screen's gutter). */
  style?: StyleProp<ViewStyle>;
}

/** The bar's height: one touch target, so a search field fits it exactly and nothing under it moves. */
const BAR = 48;
/** The brand mark. */
const MARK = 28;

/**
 * A compact top bar for a tab's own screen, where content comes first: a small
 * brand mark, a selector, the screen's actions and the account button in one
 * 48-point row, with the screen's name as a header only screen readers hear.
 * Buttons sit 8 points apart, so their 48-point touch areas never overlap.
 * In search mode the same row holds a search field and Cancel, so pressing
 * Search moves nothing below the bar.
 */
export function TopBar({ title, brand = true, leading, actions, account = true, search, testID, style }: TopBarProps) {
  const t = useTheme();
  const gutter = useGutter();
  // Nobody sees it, screen readers say it: clipped to one point, in the background's colour.
  const hidden: TextStyle = { position: 'absolute', left: 0, top: 0, width: 1, height: 1, overflow: 'hidden', color: t.colors.background };

  return (
    <View testID={testID} style={[{ minHeight: BAR, paddingHorizontal: gutter, justifyContent: 'center' }, style]}>
      <Text variant="label" accessibilityRole="header" testID={testID ? `${testID}-title` : undefined} style={hidden}>
        {title}
      </Text>
      {search ? (
        <SearchRow search={search} />
      ) : (
        <View style={{ minHeight: BAR, flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
          {brand ? (
            <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: MARK, height: MARK }}>
              <BrandMark size={MARK} id={testID ? `${testID}-mark` : 'top-bar-mark'} />
            </View>
          ) : null}
          <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center' }}>{leading}</View>
          {actions || account ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2], flexShrink: 0 }}>
              {actions}
              {account ? <AccountButton /> : null}
            </View>
          ) : null}
        </View>
      )}
    </View>
  );
}

/** Search mode: the field takes the row, Cancel at the end. It fades in (at once with reduced motion). */
function SearchRow({ search }: { search: TopBarSearch }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const reduce = useReducedMotion();
  const shown = useSharedValue(reduce ? 1 : 0);
  useEffect(() => {
    shown.value = reduce ? 1 : withTiming(1, timing.micro);
  }, [reduce, shown]);
  const fade = useAnimatedStyle(() => ({ opacity: shown.value }));
  const cancel = search.cancelLabel ?? tr('common.cancel');
  return (
    <Animated.View style={[{ minHeight: BAR, flexDirection: 'row', alignItems: 'center', gap: t.space[2] }, fade]}>
      <View style={{ flex: 1, minWidth: 0 }}>{search.field}</View>
      <PressableScale
        onPress={() => {
          Keyboard.dismiss();
          search.onCancel();
        }}
        accessibilityRole="button"
        accessibilityLabel={cancel}
        testID={search.cancelTestID}
        scaleTo={t.motion.scale.tab}
        containerStyle={{ flexShrink: 0 }}
        style={{ minHeight: BAR, minWidth: BAR, paddingHorizontal: t.space[2], alignItems: 'center', justifyContent: 'center' }}
      >
        <Text variant="label" weight="semibold">
          {cancel}
        </Text>
      </PressableScale>
    </Animated.View>
  );
}
