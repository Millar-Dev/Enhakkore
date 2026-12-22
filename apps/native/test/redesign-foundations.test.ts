import fs from 'fs';
import path from 'path';
import { appFonts, icons } from '../../../packages/design-tokens/src/redesign';
import { ICON_NAMES } from '../src/ui/icons/names';
import { REDESIGN_FONT_FILES } from '../src/redesign/fonts';

const file = (p: string) => path.resolve(__dirname, '..', p);

describe('redesign foundations', () => {
  it('has a font file for every family the tokens name, and no others', () => {
    expect(Object.keys(REDESIGN_FONT_FILES).sort()).toEqual(Object.values(appFonts).sort());
  });

  it('ships real TrueType files with their licence', () => {
    const files = ['400Regular', '500Medium', '600SemiBold', '700Bold'].map((w) => file(`node_modules/@expo-google-fonts/mona-sans/${w}/MonaSans_${w}.ttf`));
    for (const f of [...files, file('assets/fonts/EnhakkoreTab-SemiBold.ttf')]) {
      expect(fs.readFileSync(f).readUInt32BE(0)).toBe(0x00010000);
    }
    expect(fs.readFileSync(file('assets/fonts/OFL.txt'), 'utf8')).toContain('SIL OPEN FONT LICENSE');
  });

  it('draws every icon the app uses today', () => {
    expect(ICON_NAMES.filter((n) => !(n in icons))).toEqual([]);
  });
});
