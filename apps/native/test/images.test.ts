import { sizedUrl } from '@/core/images';

describe('sizedUrl', () => {
  it('asks our API for the nearest offered width', () => {
    expect(sizedUrl('https://enhakkore.onrender.com/uploads/enhakkore/trips/a1.webp', 252)).toBe('https://enhakkore.onrender.com/uploads/enhakkore/trips/a1.webp?w=320');
    expect(sizedUrl('https://x.test/uploads/p.jpg', 5000)).toBe('https://x.test/uploads/p.jpg?w=1280');
  });

  it('resizes Cloudinary photos with its own step, once', () => {
    expect(sizedUrl('https://res.cloudinary.com/demo/image/upload/v1/trips/a.jpg', 600)).toBe('https://res.cloudinary.com/demo/image/upload/w_640,c_limit,f_auto,q_auto/v1/trips/a.jpg');
    const done = 'https://res.cloudinary.com/demo/image/upload/w_320,c_fill/v1/a.jpg';
    expect(sizedUrl(done, 600)).toBe(done);
  });

  it('leaves every other address alone', () => {
    for (const u of ['https://images.unsplash.com/photo-1?w=800', 'https://x.test/uploads/doc.pdf', 'https://x.test/uploads/p.webp?w=320', 'https://www.theenhakkore.com/media/hero.webp']) {
      expect(sizedUrl(u, 300)).toBe(u);
    }
  });
});
