import { MAX_BYTES, newClientKey, planSelection, resizeFor, videoType } from '../src/features/recaps/compose';

const photo = (name: string, extra = {}) => ({ uri: `file:///${name}`, type: 'image' as const, mimeType: 'image/heic', fileName: name, fileSize: 3_000_000, width: 4032, height: 3024, ...extra });
const video = (name: string, extra = {}) => ({ uri: `file:///${name}`, type: 'video' as const, mimeType: 'video/quicktime', fileName: name, fileSize: 20_000_000, width: 1920, height: 1080, ...extra });

describe('planSelection', () => {
  it('turns every photo into a JPEG upload, whatever its format', () => {
    const { add, problems } = planSelection([photo('IMG_1.HEIC')], 0, 0);
    expect(problems).toEqual([]);
    expect(add[0]).toMatchObject({ kind: 'IMAGE', mimeType: 'image/jpeg', name: 'IMG_1.jpg' });
  });
  it('keeps to 10 items in all', () => {
    const { add, problems } = planSelection([photo('a.jpg'), photo('b.jpg'), photo('c.jpg')], 8, 0);
    expect(add).toHaveLength(2);
    expect(problems).toEqual([{ key: 'tooMany', name: 'c.jpg' }]);
  });
  it('keeps to 3 videos, counting ones already added', () => {
    const { add, problems } = planSelection([video('a.mov'), video('b.mov')], 2, 2);
    expect(add.map((a) => a.name)).toEqual(['a.mov']);
    expect(problems).toEqual([{ key: 'tooManyVideos', name: 'b.mov' }]);
  });
  it('refuses videos over 50 MB or in a format the server does not take', () => {
    const { add, problems } = planSelection([video('big.mp4', { mimeType: 'video/mp4', fileSize: MAX_BYTES + 1 }), video('clip.3gp', { mimeType: 'video/3gpp' })], 0, 0);
    expect(add).toEqual([]);
    expect(problems.map((p) => p.key)).toEqual(['tooBig', 'badType']);
  });
  it('names files that come without a name', () => {
    const { add } = planSelection([photo('x', { fileName: null }), video('y', { fileName: null, mimeType: 'video/mp4', uri: 'file:///abc.mp4' })], 0, 0);
    expect(add.map((a) => a.name)).toEqual(['photo-1.jpg', 'video-2.mp4']);
  });
});

describe('videoType', () => {
  it('falls back to the file extension', () => {
    expect(videoType({ uri: 'file:///a.MOV' })).toBe('video/quicktime');
    expect(videoType({ uri: 'file:///a.avi' })).toBeNull();
  });
});

describe('resizeFor', () => {
  it('limits the long side to 2048 px and leaves small photos alone', () => {
    expect(resizeFor(4032, 3024)).toEqual({ width: 2048 });
    expect(resizeFor(3024, 4032)).toEqual({ height: 2048 });
    expect(resizeFor(1200, 900)).toBeNull();
  });
});

describe('newClientKey', () => {
  it('matches what the server accepts', () => {
    expect(newClientKey()).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(newClientKey()).not.toBe(newClientKey());
  });
});
