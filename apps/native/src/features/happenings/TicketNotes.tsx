import { holderTicketLines, type HolderTicket } from '@enhakkore/shared';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Card, Text } from '@/ui';

/** What the holder reads about a ticket, in the language of the app where that wording is approved. */
export const ticketText = (ticket: HolderTicket | null | undefined, language: string): string[] => (ticket ? holderTicketLines(ticket, language.startsWith('sw') ? 'sw' : 'en') : []);

/** What happened to this member's tickets: cancelled, opened again, fewer of them, or money coming back. */
export function TicketNotes({ tickets }: { tickets?: HolderTicket[] }) {
  const { t, i18n } = useTranslation();
  const told = (tickets ?? []).map((ticket) => ({ ticket, lines: ticketText(ticket, i18n.language) })).filter(({ lines }) => lines.length > 0);
  if (told.length === 0) return null;
  return (
    <Card testID="ticket-note">
      {told.map(({ ticket, lines }) => (
        <View key={ticket.reference} style={{ gap: 4 }}>
          {told.length > 1 ? <Text variant="caption" tone="muted">{t('bookings.reference', { ref: ticket.reference })}</Text> : null}
          {lines.map((line, i) => <Text key={line} weight={i === 0 ? 'semibold' : 'regular'}>{line}</Text>)}
        </View>
      ))}
    </Card>
  );
}
