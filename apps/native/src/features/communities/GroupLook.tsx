import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { errorMessage } from '@/core/errors';
import { uploadFile } from '@/core/upload';
import { Text, useTheme } from '@/ui';
import { saveLook } from './data';

/** One photo from the library as a small JPEG (2048 px on the long side), uploaded; null if cancelled. */
export async function pickPhoto(onProgress?: (p: number) => void): Promise<string | null> {
  const ImagePicker = await import('expo-image-picker');
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: false, quality: 1 });
  if (result.canceled || !result.assets?.length) return null;
  const asset = result.assets[0]!;
  const { manipulateAsync, SaveFormat } = await import('expo-image-manipulator');
  const long = Math.max(asset.width ?? 0, asset.height ?? 0);
  const resize = long > 2048 ? ((asset.width ?? 0) >= (asset.height ?? 0) ? { width: 2048 } : { height: 2048 }) : null;
  const small = await manipulateAsync(asset.uri, resize ? [{ resize }] : [], { compress: 0.82, format: SaveFormat.JPEG });
  const done = await uploadFile('EXPERIENCE_PHOTO', { uri: small.uri, type: 'image/jpeg', name: 'photo.jpg', size: asset.fileSize ?? 0 }, onProgress);
  return done.url;
}

/**
 * A group's cover photo and logo, changed from the phone by its admins (the
 * website's "Cover & logo"). Tap a picture to replace it; it saves at once.
 */
export function GroupLook({ slug, cover, logo, onSaved }: { slug: string; cover: string | null; logo: string | null; onSaved: () => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const [busy, setBusy] = useState<'cover' | 'logo' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [shown, setShown] = useState<{ cover: string | null; logo: string | null }>({ cover, logo });

  const change = async (which: 'cover' | 'logo') => {
    setNote(null);
    setBusy(which);
    try {
      const url = await pickPhoto();
      if (!url) return;
      await saveLook(slug, which === 'cover' ? { coverImage: url } : { logoUrl: url });
      setShown((s) => ({ ...s, [which]: url }));
      setNote(tr('listing.look.saved'));
      onSaved();
    } catch (error) {
      setNote(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const tile = (which: 'cover' | 'logo', uri: string | null, style: object) => (
    <Pressable onPress={() => void change(which)} disabled={!!busy} accessibilityRole="button" accessibilityLabel={tr(which === 'cover' ? 'listing.look.cover' : 'listing.look.logo')} style={[{ overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.surfaceRaised, borderWidth: 1, borderColor: t.colors.border }, style]}>
      {uri ? <Image source={{ uri }} style={{ position: 'absolute', width: '100%', height: '100%' }} contentFit="cover" /> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5, backgroundColor: 'rgba(7,9,15,0.6)' }}>
        {busy === which ? <ActivityIndicator color="white" size="small" /> : <Ionicons name="camera-outline" size={16} color="white" />}
        <Text variant="caption" weight="bold" style={{ color: 'white' }}>{tr(which === 'cover' ? 'listing.look.cover' : 'listing.look.logo')}</Text>
      </View>
    </Pressable>
  );

  return (
    <View style={{ gap: t.space[2] }} testID="group-look">
      <Text variant="heading" accessibilityRole="header">{tr('listing.look.title')}</Text>
      <View style={{ flexDirection: 'row', gap: t.space[3] }}>
        {tile('logo', shown.logo, { width: 96, height: 96, borderRadius: 20 })}
        {tile('cover', shown.cover, { flex: 1, height: 96, borderRadius: 20 })}
      </View>
      <Text variant="caption" tone="muted">{note ?? tr('listing.look.help')}</Text>
    </View>
  );
}
