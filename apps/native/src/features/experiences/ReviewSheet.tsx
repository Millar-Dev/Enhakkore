import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, TextInput, View } from 'react-native';
import { client } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { Button, Text, useTheme } from '@/ui';
import { lightTap } from '@/ui/motion';
import { Note, Sheet } from '../happenings/kit';

export const REVIEW_MIN = 20;

/** The same checks as the server: 1–5 stars and at least 20 characters. */
export function reviewReady(rating: number, body: string): boolean {
  return rating >= 1 && rating <= 5 && body.trim().length >= REVIEW_MIN;
}

/** POST /community/places/:slug/reviews, as the website's review form. */
export const sendReview = (slug: string, rating: number, body: string) => client.post<{ ok: true; message: string }>(`/community/places/${encodeURIComponent(slug)}/reviews`, { rating, body: body.trim() });

/**
 * A member's review of a place, in a sheet: tap the stars, say what it was
 * like. Reviews are held for moderation before they show, as on the website.
 */
export function ReviewSheet({ visible, slug, name, onClose }: { visible: boolean; slug: string; name: string; onClose: () => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [rating, setRating] = useState(5);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    if (visible) setProblem(null);
  }, [visible]);

  const submit = async () => {
    if (!reviewReady(rating, body)) return setProblem(tr('listing.review.tooShort', { count: REVIEW_MIN }));
    setBusy(true);
    setProblem(null);
    try {
      const r = await sendReview(slug, rating, body);
      setDone(r.message || tr('listing.review.thanks'));
      setBody('');
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    setDone(null);
    onClose();
  };

  return (
    <Sheet
      visible={visible}
      title={tr('listing.review.title')}
      subtitle={name}
      onClose={close}
      testID="review-sheet"
      footer={done ? <Button label={tr('common.close')} variant="secondary" onPress={close} /> : <Button label={tr('listing.review.submit')} onPress={() => void submit()} loading={busy} disabled={!reviewReady(rating, body)} testID="review-submit" />}
    >
      {done ? (
        <Note tone="success">{done}</Note>
      ) : (
        <>
          <View style={{ flexDirection: 'row', justifyContent: 'center', gap: t.space[2], paddingVertical: t.space[2] }} accessibilityRole="radiogroup" accessibilityLabel={tr('listing.review.rating')}>
            {[1, 2, 3, 4, 5].map((n) => (
              <Pressable
                key={n}
                onPress={() => {
                  lightTap();
                  setRating(n);
                }}
                accessibilityRole="radio"
                accessibilityState={{ selected: n === rating }}
                accessibilityLabel={tr('xp.stars', { count: n })}
                hitSlop={4}
              >
                <Text style={{ fontSize: 40, lineHeight: 48, color: n <= rating ? t.colors.highlightText : t.colors.border }}>★</Text>
              </Pressable>
            ))}
          </View>
          <Text center weight="semibold" tone="muted">{tr(`listing.review.star${rating}`)}</Text>
          <TextInput
            value={body}
            onChangeText={setBody}
            multiline
            maxLength={3000}
            placeholder={tr('listing.review.placeholder', { count: REVIEW_MIN })}
            placeholderTextColor={t.colors.textFaint}
            accessibilityLabel={tr('listing.review.placeholder', { count: REVIEW_MIN })}
            style={{ minHeight: 120, borderRadius: 18, borderWidth: 1, borderColor: t.colors.border, backgroundColor: t.colors.surface, padding: t.space[4], color: t.colors.text, textAlignVertical: 'top', fontSize: 16 }}
          />
          <Text variant="caption" tone="muted">{`${body.trim().length}/${REVIEW_MIN}+ · ${tr('listing.review.moderated')}`}</Text>
          {problem ? <Note tone="danger">{problem}</Note> : null}
        </>
      )}
    </Sheet>
  );
}
