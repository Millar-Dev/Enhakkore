import { Children, type ReactNode } from 'react';
import { View } from 'react-native';
import { Icon, Press, Text, type RedesignIcon } from './base';
import { useColors } from './theme';

/** A titled group of rows, with a hairline between them. */
export function RowList({ title, children }: { title?: string; children: ReactNode }) {
  const c = useColors();
  return (
    <View>
      {title && <Text role="section" accessibilityRole="header" style={{ paddingTop: 20, paddingBottom: 4 }}>{title}</Text>}
      {Children.toArray(children).map((row, i) => <View key={i} style={i ? { borderTopWidth: 1, borderTopColor: c.hairline } : undefined}>{row}</View>)}
    </View>
  );
}

export interface RowProps {
  title: string;
  detail?: string;
  icon?: RedesignIcon;
  /** An avatar or a small photo, instead of an icon. */
  lead?: ReactNode;
  /** A short answer on the right, such as "English". */
  value?: string;
  /** A button on the right. It works by itself, beside the row. */
  end?: ReactNode;
  onPress?: () => void;
  /** In a list of choices: a tick, and read out as chosen. */
  chosen?: boolean;
  danger?: boolean;
  testID?: string;
}

/** One line in a list: goes somewhere, does something, or just says something. */
export function Row({ title, detail, icon, lead, value, end, onPress, chosen, danger, testID }: RowProps) {
  const c = useColors();
  const label = [title, value, detail].filter(Boolean).join(', ');
  const inside = (
    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 60, paddingVertical: 8 }}>
      {lead ?? (icon && <Icon name={icon} color={danger ? c.error : c.text} />)}
      <View style={{ flex: 1 }}>
        <Text ink={danger ? 'error' : 'text'} style={{ fontFamily: 'MonaSans-Medium', lineHeight: 22 }}>{title}</Text>
        {detail ? <Text role="supporting" ink="textSecondary">{detail}</Text> : null}
      </View>
      {value ? <Text role="supporting" ink="textSecondary" style={{ maxWidth: '45%', textAlign: 'right' }}>{value}</Text> : null}
      {chosen !== undefined ? <View style={{ width: 20 }}>{chosen && <Icon name="check" size={20} color={c.accent} />}</View> : onPress && !danger ? <Icon name="chevron-right" size={18} color={c.textHelper} /> : null}
    </View>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      {onPress
        ? <Press testID={testID} shrink={1} accessibilityLabel={label} accessibilityState={chosen === undefined ? undefined : { selected: chosen }} onPress={onPress} style={{ flex: 1, borderRadius: 8 }}>{inside}</Press>
        : <View testID={testID} accessible accessibilityLabel={label} style={{ flex: 1 }}>{inside}</View>}
      {end && <View style={{ paddingLeft: 10 }}>{end}</View>}
    </View>
  );
}
