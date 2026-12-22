import { requireOptionalNativeModule } from 'expo';

jest.mock('expo', () => ({ requireOptionalNativeModule: jest.fn() }));
const lookup = requireOptionalNativeModule as jest.Mock;

function load(native: unknown) {
  lookup.mockReturnValue(native);
  let mod!: typeof import('../modules/system-bars');
  jest.isolateModules(() => { mod = require('../modules/system-bars'); });
  return mod;
}

describe("the colour of the phone's clock and signs (Android)", () => {
  it('asks Android for dark signs on light pages and light signs on dark pages', () => {
    const native = { setDarkSigns: jest.fn().mockResolvedValue(undefined) };
    const { setDarkSigns } = load(native);
    setDarkSigns(true);
    setDarkSigns(false);
    expect(lookup).toHaveBeenCalledWith('EnhakkoreSystemBars');
    expect(native.setDarkSigns.mock.calls).toEqual([[true], [false]]);
  });

  it('does nothing where the module is absent (iPhone, web, an older build)', () => {
    const { setDarkSigns } = load(null);
    expect(() => setDarkSigns(true)).not.toThrow();
  });

  it('never lets a refusal reach the member', async () => {
    const { setDarkSigns } = load({ setDarkSigns: jest.fn().mockRejectedValue(new Error('no window')) });
    expect(() => setDarkSigns(true)).not.toThrow();
    await Promise.resolve();
  });
});
