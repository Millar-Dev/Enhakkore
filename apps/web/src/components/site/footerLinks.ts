/**
 * The footer's four link groups. Two links in Explore go to the same page ("Experiences" and "Discover
 * places" both open /experiences), so an address alone is not a unique key: use footerLinkKey.
 */
export type FooterLink = { href: string; label: string };
export type FooterColumn = { title: string; links: FooterLink[] };

export const FOOTER_COLUMNS: FooterColumn[] = [
  {
    title: 'Explore',
    links: [
      { href: '/experiences', label: 'Experiences' },
      { href: '/travel', label: 'Travel & trips' },
      { href: '/experiences', label: 'Discover places' },
      { href: '/experiences?section=FOOD', label: 'Food & dining' },
      { href: '/destinations', label: 'Destinations' },
    ],
  },
  {
    title: 'Community',
    links: [
      { href: '/experiences/communities', label: 'Communities' },
      { href: '/experiences#upcoming', label: 'Events' },
      { href: '/experiences/c/sports', label: 'Sports' },
      { href: '/experiences/gaming', label: 'Gaming' },
      { href: '/experiences/host', label: 'Host & Organise' },
    ],
  },
  {
    title: 'Impact',
    links: [
      { href: '/impact', label: 'WSC — We Save Children' },
      { href: '/impact#projects', label: 'Our projects' },
      { href: '/impact#volunteer', label: 'Get involved' },
      { href: '/donate', label: 'Donate' },
    ],
  },
  {
    title: 'Support',
    links: [
      { href: '/contact', label: 'Contact us' },
      { href: '/faq', label: 'Help & FAQs' },
      { href: '/partner', label: 'Partner with us' },
      { href: '/about', label: 'About Enhakkore' },
      { href: '/legal', label: 'Privacy & terms' },
    ],
  },
];

/** A key that stays unique within a group even when two links share an address. */
export const footerLinkKey = (link: FooterLink) => `${link.href} ${link.label}`;
