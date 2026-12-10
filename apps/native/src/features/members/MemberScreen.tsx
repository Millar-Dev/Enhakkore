import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Image } from "expo-image";
import { router } from "expo-router";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { api } from "@/core/api";
import { errorMessage } from "@/core/errors";
import { useSession } from "@/core/session/SessionProvider";
import { Avatar } from "@/features/chats/Avatar";
import { Button, Card, OfflineBanner, ReportSheet, Text, useTheme } from "@/ui";
import { BackButton } from "@/ui/AccountButton";
import { usePullRefresh } from "@/ui/usePullRefresh";
import { CHAT_REPORT_REASONS } from "../chats/safety";
import { absolute } from "../impact/data";
import { canOpenChat, followLabelKey, friendState } from "./data";

/**
 * A member's public card (only what they show to everyone; never phone or
 * email) with Follow, Add friend, Message, Block and Report, as on the
 * website's /u/:username page.
 */
export function MemberScreen({ username }: { username: string }) {
  const t = useTheme();
  const { t: tr, i18n } = useTranslation();
  const { width } = useWindowDimensions();
  const qc = useQueryClient();
  const { user } = useSession();
  const card = useQuery({
    queryKey: ["member", username],
    queryFn: () => api.members.card(username),
  });
  const id = card.data?.id ?? null;
  const rel = useQuery({
    queryKey: ["member", "rel", id],
    queryFn: () => api.members.relationship(id!),
    enabled: !!id && id !== user?.id,
  });
  const pull = usePullRefresh(async () => {
    await card.refetch();
    if (id) await rel.refetch();
  });
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reporting, setReporting] = useState(false);
  const reasons = useMemo(
    () =>
      CHAT_REPORT_REASONS.map((key) => ({
        key,
        label: tr(`report.reason.${key}`),
        sendAs: tr(`report.reason.${key}`, { lng: "en" }),
      })),
    [tr],
  );
  const locale = i18n.language === "sw" ? "sw-TZ" : "en-GB";

  const c = card.data;
  if (!c) {
    return (
      <SafeAreaView
        edges={["top"]}
        style={{ flex: 1, backgroundColor: t.colors.background }}
      >
        <OfflineBanner />
        <View style={{ padding: t.space[3] }}>
          <BackButton />
        </View>
        {card.isError ? (
          <Card style={{ margin: t.space[4] }}>
            <Text>{errorMessage(card.error)}</Text>
          </Card>
        ) : (
          <ActivityIndicator
            style={{ marginTop: t.space[8] }}
            color={t.colors.primary}
            accessibilityLabel={tr("common.loading")}
          />
        )}
      </SafeAreaView>
    );
  }

  const run = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await work();
      if (done) setNote(done);
      await qc.invalidateQueries({ queryKey: ["member", "rel", id] });
    } catch (error) {
      setNote(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  const openChat = async () => {
    setBusy(true);
    try {
      const r = await api.members.message(id!);
      router.push(`/chats/direct/${r.id}`);
    } catch (error) {
      setNote(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  const block = () =>
    Alert.alert(
      tr("report.blockTitle", { name: c.username ? `@${c.username}` : c.name }),
      tr("report.blockBody"),
      [
        { text: tr("common.cancel"), style: "cancel" },
        {
          text: tr("report.block"),
          style: "destructive",
          onPress: () =>
            void run(() => api.chats.block(id!), tr("member.blocked")).then(
              () => qc.invalidateQueries({ queryKey: ["settings", "blocked"] }),
            ),
        },
      ],
    );

  const place = [c.city, c.country].filter(Boolean).join(", ");
  const cover = absolute(c.coverImage);
  const handle = c.username ? `@${c.username}` : c.name;
  const r = rel.data;
  const isMe = !!id && id === user?.id;

  return (
    <View
      style={{ flex: 1, backgroundColor: t.colors.background }}
      testID="member-page"
    >
      <ScrollView
        refreshControl={
          <RefreshControl {...pull} tintColor={t.colors.primary} />
        }
        contentContainerStyle={{ paddingBottom: t.space[8] }}
      >
        <View
          style={{ width, height: width / 3, backgroundColor: t.colors.header }}
        >
          {cover ? (
            <Image
              source={{ uri: cover }}
              style={{ width, height: width / 3 }}
              contentFit="cover"
            />
          ) : null}
          <SafeAreaView
            edges={["top"]}
            style={{ position: "absolute", left: t.space[3], top: 0 }}
          >
            <View
              style={{
                borderRadius: 22,
                backgroundColor: "rgba(255,255,255,0.92)",
              }}
            >
              <BackButton />
            </View>
          </SafeAreaView>
        </View>
        <View style={{ paddingHorizontal: t.space[4], gap: t.space[3] }}>
          <OfflineBanner />
          <View
            style={{
              marginTop: -48,
              alignSelf: "flex-start",
              borderRadius: 52,
              borderWidth: 4,
              borderColor: t.colors.background,
            }}
          >
            <Avatar
              name={c.username ?? c.name}
              uri={absolute(c.avatarUrl)}
              size={96}
            />
          </View>
          <View style={{ gap: 2 }}>
            <Text variant="title" accessibilityRole="header">
              {handle}
            </Text>
            {c.headline ? <Text tone="muted">{c.headline}</Text> : null}
            {place ? (
              <Text variant="caption" tone="muted">
                {place}
              </Text>
            ) : null}
          </View>
          {c.bio ? <Text style={{ lineHeight: 22 }}>{c.bio}</Text> : null}
          {c.interests.length ? (
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                gap: t.space[2],
              }}
            >
              {c.interests.map((tag) => (
                <View
                  key={tag}
                  style={{
                    borderRadius: 999,
                    paddingHorizontal: 12,
                    paddingVertical: 6,
                    borderWidth: 1,
                    borderColor: t.colors.border,
                    backgroundColor: t.colors.surface,
                  }}
                >
                  <Text variant="caption">{tag}</Text>
                </View>
              ))}
            </View>
          ) : null}
          <Text variant="caption" tone="faint">
            {tr("member.since", {
              date: new Date(c.memberSince).toLocaleDateString(locale, {
                month: "long",
                year: "numeric",
              }),
            })}
          </Text>

          {note ? (
            <Text
              weight="semibold"
              style={{ color: t.colors.primary }}
              accessibilityLiveRegion="polite"
            >
              {note}
            </Text>
          ) : null}

          {isMe ? (
            <Button
              label={tr("member.editProfile")}
              variant="secondary"
              onPress={() => router.push("/account/profile")}
            />
          ) : !r ? (
            rel.isPending && id ? (
              <ActivityIndicator color={t.colors.primary} />
            ) : null
          ) : r.blocked ? (
            <Card>
              <Text tone="muted">{tr("member.youBlocked")}</Text>
              <Button
                label={tr("member.unblock")}
                variant="secondary"
                onPress={() =>
                  void run(
                    () => api.settings.unblock(id!),
                    tr("member.unblocked"),
                  )
                }
                loading={busy}
              />
            </Card>
          ) : (
            <View style={{ gap: t.space[2] }}>
              <View
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  gap: t.space[2],
                }}
              >
                <Button
                  label={tr(`member.${followLabelKey(r)}`)}
                  variant={r.following ? "secondary" : "primary"}
                  full={false}
                  disabled={busy}
                  onPress={() =>
                    void run(() =>
                      r.following
                        ? api.members.unfollow(id!)
                        : api.members.follow(id!),
                    )
                  }
                  testID="member-follow"
                />
                {friendState(r) === "friends" ? (
                  <Button
                    label={tr("member.friends")}
                    variant="secondary"
                    full={false}
                    disabled
                  />
                ) : friendState(r) === "accept" ? (
                  <Button
                    label={tr("member.acceptFriend")}
                    full={false}
                    disabled={busy}
                    onPress={() =>
                      void run(
                        () => api.members.acceptFriend(r.friendRequest!.id),
                        tr("member.nowFriends"),
                      )
                    }
                  />
                ) : friendState(r) === "sent" ? (
                  <Button
                    label={tr("member.requestSent")}
                    variant="secondary"
                    full={false}
                    disabled
                  />
                ) : (
                  <Button
                    label={tr("member.addFriend")}
                    variant="secondary"
                    full={false}
                    disabled={busy}
                    onPress={() =>
                      void run(
                        () => api.members.addFriend(id!),
                        tr("member.friendRequestSent"),
                      )
                    }
                  />
                )}
                {canOpenChat(r) ? (
                  <Button
                    label={tr("member.message")}
                    full={false}
                    disabled={busy}
                    onPress={() => void openChat()}
                    testID="member-message"
                  />
                ) : null}
              </View>
              {!canOpenChat(r) ? (
                <Text variant="caption" tone="muted">
                  {tr("member.messageRule")}
                </Text>
              ) : null}
              <View style={{ flexDirection: "row", gap: t.space[4] }}>
                <Pressable
                  onPress={block}
                  accessibilityRole="button"
                  hitSlop={8}
                >
                  <Text
                    style={{
                      color: t.colors.danger,
                      textDecorationLine: "underline",
                    }}
                  >
                    {tr("report.block")}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setReporting(true)}
                  accessibilityRole="button"
                  hitSlop={8}
                >
                  <Text
                    style={{
                      color: t.colors.danger,
                      textDecorationLine: "underline",
                    }}
                  >
                    {tr("happening.report")}
                  </Text>
                </Pressable>
              </View>
            </View>
          )}
        </View>
      </ScrollView>
      <ReportSheet
        visible={reporting}
        title={tr("report.reportName", { name: handle })}
        body={tr("report.body")}
        reasons={reasons}
        blockName={handle}
        onSubmit={async (reason, alsoBlock) => {
          await api.report("USER", id!, reason);
          if (alsoBlock) await api.chats.block(id!);
          await qc.invalidateQueries({ queryKey: ["member", "rel", id] });
          setNote(tr("member.reported"));
        }}
        onClose={() => setReporting(false)}
      />
    </View>
  );
}
