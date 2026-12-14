import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Pressable, ScrollView, View } from 'react-native';
import { client } from '@/core/api';
import { errorMessage } from '@/core/errors';
import { sized } from '@/core/images';
import { Button, Text, useTheme } from '@/ui';
import { Input, Sheet, tap } from '../host/parts';
import { absolute } from '../impact/data';
import { appPathFor, inList, inTab, savedKey, savedTabs, useSaved, useWishlists, wishlistTiles, wishlistsKey, withoutItem, type ListChoice, type SavedItem, type SavedTab } from './records';
import { AccountPage, ChipTabs, Empty, Loading } from './ui';

/**
 * Wishlist: the member's named lists as picture tiles, then picture cards of
 * what is saved in the chosen list. A card opens the listing in the app; the
 * heart removes it. Lists can be renamed or deleted, as on the website.
 */
export function SavedScreen() {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const qc = useQueryClient();
  const saved = useSaved();
  const lists = useWishlists();
  const [list, setList] = useState<ListChoice>('');
  const [tab, setTab] = useState<SavedTab>('ALL');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const items = saved.data ?? [];
  const named = lists.data ?? [];
  const current = named.find((l) => l.id === list) ?? null;
  const here = inList(items, list);
  const shown = inTab(here, tab);
  const refresh = () => Promise.all([saved.refetch(), lists.refetch()]);
  const tiles = wishlistTiles(items, named);

  const unsave = (item: SavedItem) => {
    tap();
    qc.setQueryData<SavedItem[]>(savedKey, (rows) => withoutItem(rows, item));
    client.post('/community/saved', { itemType: item.itemType, itemId: item.itemId }).then(
      () => void qc.invalidateQueries({ queryKey: wishlistsKey }),
      (error) => {
        Alert.alert(tr('me.items.saved.label'), errorMessage(error));
        void refresh();
      },
    );
  };

  const rename = async () => {
    const name = renaming?.trim();
    if (!current || !name) return;
    setBusy(true);
    try {
      await client.patch(`/community/wishlists/${encodeURIComponent(current.id)}`, { name });
      setRenaming(null);
      await lists.refetch();
    } catch (error) {
      Alert.alert(tr('acct.saved.rename'), errorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const remove = () => {
    if (!current) return;
    Alert.alert(tr('acct.saved.deleteTitle'), tr('acct.saved.deleteBody', { name: current.name, count: current.count }), [
      { text: tr('common.cancel'), style: 'cancel' },
      {
        text: tr('acct.saved.delete'),
        style: 'destructive',
        onPress: () => {
          client.delete(`/community/wishlists/${encodeURIComponent(current.id)}`).then(
            () => {
              setList('');
              void refresh();
            },
            (error) => Alert.alert(tr('acct.saved.delete'), errorMessage(error)),
          );
        },
      },
    ]);
  };

  return (
    <AccountPage title={tr('me.items.saved.label')} testID="saved-screen" refresh={refresh}>
      {!saved.data ? (
        <Loading query={saved} />
      ) : items.length === 0 ? (
        <Empty icon="heart-outline" text={tr('acct.saved.empty')} action={tr('acct.saved.discover')} onAction={() => router.push('/experiences')} />
      ) : (
        <>
          {named.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12 }} style={{ marginHorizontal: -t.space[4] }}>
              <View style={{ width: t.space[4] - 12 }} />
              {tiles.map((tile) => {
                const on = tile.id === list;
                const uri = absolute(tile.cover);
                const name = tile.name ?? tr(tile.id === 'NONE' ? 'acct.saved.unsorted' : 'acct.saved.everything');
                return (
                  <Pressable
                    key={tile.id || 'all'}
                    onPress={() => {
                      tap();
                      setList(tile.id);
                      setTab('ALL');
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={`${name}, ${tr('acct.saved.count', { count: tile.count })}`}
                    testID={`wishlist-${tile.id || 'all'}`}
                    style={{ width: 112 }}
                  >
                    <View style={{ width: 112, height: 112, borderRadius: 18, overflow: 'hidden', backgroundColor: t.colors.surfaceInverse, borderWidth: on ? 3 : 1, borderColor: on ? t.colors.highlight : t.colors.border, alignItems: 'center', justifyContent: 'center' }}>
                      {uri ? <Image source={{ uri: sized(uri, 112) }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} contentFit="cover" /> : <Ionicons name="heart" size={28} color={t.colors.highlight} />}
                    </View>
                    <Text variant="label" weight="bold" numberOfLines={1} style={{ marginTop: 6 }}>{name}</Text>
                    <Text variant="caption" tone="muted">{tr('acct.saved.count', { count: tile.count })}</Text>
                  </Pressable>
                );
              })}
              <View style={{ width: t.space[4] - 12 }} />
            </ScrollView>
          ) : null}

          {current ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text variant="heading" style={{ flex: 1 }} numberOfLines={1}>{current.name}</Text>
              <Pressable onPress={() => setRenaming(current.name)} accessibilityRole="button" accessibilityLabel={tr('acct.saved.rename')} testID="wishlist-rename" style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.surfaceRaised }}>
                <Ionicons name="pencil" size={18} color={t.colors.text} />
              </Pressable>
              <Pressable onPress={remove} accessibilityRole="button" accessibilityLabel={tr('acct.saved.delete')} testID="wishlist-delete" style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: t.colors.dangerSurface }}>
                <Ionicons name="trash-outline" size={18} color={t.colors.danger} />
              </Pressable>
            </View>
          ) : null}

          {here.length > 0 ? (
            <View style={{ marginHorizontal: -t.space[4] }}>
              <ChipTabs testID="saved-tab" value={tab} onChange={setTab} items={savedTabs(here).map((x) => ({ key: x.key, label: tr(`acct.saved.tab.${x.key}`), count: x.count }))} />
            </View>
          ) : null}

          {shown.length === 0 ? (
            <Empty icon="albums-outline" text={tr('acct.saved.emptyList')} />
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
              {shown.map((item) => (
                <SavedCard key={`${item.itemType}-${item.itemId}`} item={item} onUnsave={() => unsave(item)} />
              ))}
            </View>
          )}
        </>
      )}

      <Sheet visible={renaming !== null} title={tr('acct.saved.rename')} onClose={() => setRenaming(null)} footer={<Button label={tr('common.save')} onPress={() => void rename()} loading={busy} disabled={!renaming?.trim() || busy} />} testID="wishlist-rename-sheet">
        <Input value={renaming ?? ''} onChangeText={setRenaming} maxLength={50} autoFocus accessibilityLabel={tr('acct.saved.rename')} testID="wishlist-name" />
      </Sheet>
    </AccountPage>
  );
}

function SavedCard({ item, onUnsave }: { item: SavedItem; onUnsave: () => void }) {
  const t = useTheme();
  const { t: tr } = useTranslation();
  const route = appPathFor(item.href);
  const uri = absolute(item.image);
  const kind = tr(`acct.saved.kind.${item.itemType}`, { defaultValue: item.itemType });
  return (
    <View style={{ width: '47.5%', flexGrow: 1, aspectRatio: 4 / 3.6, borderRadius: 18, overflow: 'hidden', backgroundColor: t.colors.surfaceInverse }}>
      <Pressable
        disabled={!route}
        onPress={() => route && router.push(route as never)}
        accessibilityRole={route ? 'link' : undefined}
        accessibilityLabel={`${item.title} (${kind})`}
        testID={`saved-${item.itemType}-${item.itemId}`}
        style={{ flex: 1 }}
      >
        {uri ? <Image source={{ uri: sized(uri, 220) }} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} contentFit="cover" /> : null}
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, top: '35%', backgroundColor: 'rgba(7,9,15,0.55)' }} />
        <View style={{ position: 'absolute', left: 10, right: 10, bottom: 10, gap: 4 }}>
          <Text weight="bold" numberOfLines={2} style={{ color: '#fff' }}>{item.title}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ borderRadius: 999, paddingHorizontal: 8, paddingVertical: 1, backgroundColor: t.colors.highlight }}>
              <Text variant="caption" weight="bold" style={{ color: t.colors.onHighlight, fontSize: 11 }}>{kind}</Text>
            </View>
            {!route ? <Text variant="caption" style={{ color: 'rgba(255,255,255,0.75)', fontSize: 11 }} numberOfLines={1}>{tr('acct.saved.notInApp')}</Text> : null}
          </View>
        </View>
      </Pressable>
      <Pressable onPress={onUnsave} accessibilityRole="button" accessibilityLabel={tr('acct.saved.remove', { title: item.title })} testID={`unsave-${item.itemId}`} hitSlop={6} style={{ position: 'absolute', top: 8, right: 8, width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.92)' }}>
        <Ionicons name="heart" size={20} color="#b42318" />
      </Pressable>
    </View>
  );
}
