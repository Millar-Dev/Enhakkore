import { resolveImage, sizedUrl } from '@/core/images';

describe('sizedUrl', () => {
  it('asks our API for the nearest offered width', () => {
    expect(sizedUrl('https://enhakkore.onrender.com/uploads/enhakkore/trips/a1.webp', 252)).toBe('https://enhakkore.onrender.com/uploads/enhakkore/trips/a1.webp?w=320');
    expect(sizedUrl('https://x.test/uploads/p.jpg', 5000)).toBe('https://x.test/uploads/p.jpg?w=1280');
  });

  it('leaves every other address alone', () => {
    for (const u of ['https://res.cloudinary.com/demo/image/upload/v1/trips/a.jpg', 'https://images.unsplash.com/photo-1?w=800', 'https://x.test/uploads/doc.pdf', 'https://x.test/uploads/p.webp?w=320', 'https://www.theenhakkore.com/media/hero.webp']) {
      expect(sizedUrl(u, 300)).toBe(u);
    }
  });
});

describe('resolveImage', () => {
  it('fetches website paths (seed data, media library, settings) from the website', () => {
    expect(resolveImage('/packages/arusha/napuru-waterfalls.webp')).toBe('https://www.theenhakkore.com/packages/arusha/napuru-waterfalls.webp');
    expect(sizedUrl('/packages/arusha/napuru-waterfalls.webp', 1290)).toBe('https://www.theenhakkore.com/packages/arusha/napuru-waterfalls.webp');
    expect(resolveImage('//cdn.example/x.webp')).toBe('https://cdn.example/x.webp');
  });

  it('leaves full addresses alone and drops empty values', () => {
    for (const u of ['https://enhakkore.onrender.com/uploads/a.webp', 'file:///data/a.jpg', 'content://media/1', 'data:image/png;base64,AAAA']) {
      expect(resolveImage(u)).toBe(u);
    }
    expect(resolveImage('  ')).toBeNull();
    expect(resolveImage(null)).toBeNull();
  });
});
