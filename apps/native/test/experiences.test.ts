import type { PlaceDetail } from '@enhakkore/api-client';
import { hoursOf, mediaOf, offersOf, slugOf, socialsOf, toCard, whereOf, youTubeThumb } from '@/features/experiences/data';
import { resolveIncoming } from '@/core/links';

const detail = (place: Record<string, unknown>, photos?: string[]): PlaceDetail => ({
  place: { id: 'p1', slug: 'kili-lodge', name: 'Kili Lodge', ...place },
  photos,
  rating: null,
  reviews: [],
  deals: [],
});

describe('Experiences data', () => {
  test('a list row becomes a card with only what the record states', () => {
    const card = toCard({ id: 'p1', slug: 'kili-lodge', name: 'Kili Lodge', area: 'Njiro', city: { name: 'Arusha' }, country: { name: 'Tanzania' }, infoSource: 'BUSINESS_SUBMITTED', category: null });
    expect(card).toMatchObject({ href: '/experiences/places/kili-lodge', where: 'Njiro, Arusha, Tanzania', category: null, image: null, sponsored: false, submittedByBusiness: true, visitedAt: null });
  });

  test('YouTube thumbnails come from the video id; other addresses have none', () => {
    expect(youTubeThumb('https://www.youtube.com/watch?v=abcDEF12345')).toBe('https://i.ytimg.com/vi/abcDEF12345/hqdefault.jpg');
    expect(youTubeThumb('https://youtu.be/abcDEF12345')).toBe('https://i.ytimg.com/vi/abcDEF12345/hqdefault.jpg');
    expect(youTubeThumb('https://vimeo.com/123')).toBeNull();
  });

  test('a place slug is read from a website path', () => {
    expect(slugOf('/experiences/places/kili-lodge?tab=media')).toBe('kili-lodge');
    expect(slugOf('/explore/something')).toBeNull();
  });

  test('photos: the server list first, else cover then gallery', () => {
    expect(mediaOf(detail({ coverImage: 'c.jpg', gallery: ['g1.jpg', '', 'g2.jpg'] })).photos).toEqual(['c.jpg', 'g1.jpg', 'g2.jpg']);
    expect(mediaOf(detail({ coverImage: 'c.jpg' }, ['google0'])).photos).toEqual(['google0']);
  });

  test('videos: newest first, the single video address added once', () => {
    const { videos } = mediaOf(detail({ videos: [{ url: 'a', addedAt: '2026-01-01' }, { url: 'b', addedAt: '2026-06-01' }, { url: '' }], videoUrl: 'c' }));
    expect(videos.map((v) => v.url)).toEqual(['b', 'a', 'c']);
    expect(mediaOf(detail({ videos: [{ url: 'a' }], videoUrl: 'a' })).videos).toHaveLength(1);
  });

  test('offers, hours, socials and where ignore malformed entries', () => {
    const place = detail({ facilities: ['Wi-Fi', 'Parking'], amenities: ['Wi-Fi', 3], openingHours: [{ days: 'Mon–Fri', hours: '08:00–22:00' }, { days: 1 }], socials: [{ label: 'Instagram', url: 'https://instagram.com/x' }, { label: 'Bad', url: 'javascript:alert(1)' }], area: null, city: { name: 'Arusha' } }).place;
    expect(offersOf(place)).toEqual(['Wi-Fi', 'Parking']);
    expect(hoursOf(place)).toEqual([{ days: 'Mon–Fri', hours: '08:00–22:00' }]);
    expect(socialsOf(place)).toEqual([{ label: 'Instagram', url: 'https://instagram.com/x' }]);
    expect(whereOf(place)).toBe('Arusha');
  });

  test('website place links open the app screen', () => {
    expect(resolveIncoming('https://theenhakkore.com/experiences/places/kili-lodge')).toBe('/experiences/places/kili-lodge');
  });
});
