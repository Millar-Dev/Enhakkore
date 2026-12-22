import { requireOptionalNativeModule } from 'expo';

type SystemBars = { setDarkSigns(dark: boolean): Promise<void> };

/** Android only: iPhones and the web follow <StatusBar>. */
const native = requireOptionalNativeModule<SystemBars>('EnhakkoreSystemBars');

/** Dark clock, signs and navigation buttons (for light pages), or light ones (for dark pages). */
export function setDarkSigns(dark: boolean): void {
  native?.setDarkSigns(dark).catch(() => undefined);
}
