import { Feather } from "@expo/vector-icons";
import { onlineManager, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import type React from "react";
import { memo, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { InteractionManager, Platform, View } from "react-native";
import { Button } from "@/components/Button";
import { SectionHeader } from "@/components/common/SectionHeader";
import { NeonBoard } from "@/constants/Colors";
import { glowRule, Sizes } from "@/constants/neon";
import { Freshness } from "@/constants/queryFreshness";
import { usePlayMedia } from "@/hooks/usePlayMedia";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { formatEpisodeNumber } from "@/utils/episodes";
import { fetchNextUpForSeries } from "@/utils/prefetchItemRoute";
import { phoneSignal } from "@/utils/query/phoneSignal";
import {
  DETAIL_ITEM_FIELDS,
  fetchItemDetail,
  itemDetailQueryKey,
} from "@/utils/query/reusableItemMetadata";
import { formatAirDate, runtimeTicksToMinutes } from "@/utils/time";
import ContinueWatchingPoster from "../ContinueWatchingPoster";
import { Text } from "../common/Text";
import { TouchableItemRouter } from "../common/TouchableItemRouter";

/**
 * The series page's next-up row: a 70 row with a yellow tally, 96×54 thumb
 * with progress, "S2:E4 · The Desk", air date · runtime · time left,
 * compact RESUME.
 */
export const NextUp: React.FC<{ seriesId: string }> = memo(function NextUp({
  seriesId,
}) {
  const user = useAtomValue(userAtom);
  const api = useAtomValue(apiAtom);
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const playMedia = usePlayMedia();

  const { data: items } = useQuery({
    queryKey: ["nextUp", seriesId],
    queryFn: async (context) => {
      if (!api || !user?.Id) return null;
      return fetchNextUpForSeries(
        api,
        user.Id,
        seriesId,
        phoneSignal(context, Platform.isTV),
        Platform.isTV,
      );
    },
    enabled: !!api && !!seriesId && !!user?.Id,
    staleTime: Freshness.default,
  });

  const item = items?.[0];
  const nextUpId = item?.Id;
  const isKid = user?.Policy?.MaxParentalRating != null;

  // Idle-prefetch the Next Up episode's detail DTO so tapping it from a Show
  // page hits cache immediately (~20-30ms) with zero RTT.
  useEffect(() => {
    if (
      Platform.isTV ||
      isKid ||
      !api ||
      !user?.Id ||
      !nextUpId ||
      !onlineManager.isOnline()
    ) {
      return;
    }
    const key = itemDetailQueryKey(nextUpId, DETAIL_ITEM_FIELDS);
    if (queryClient.getQueryData(key) !== undefined) return;
    let cancelled = false;
    const task = InteractionManager.runAfterInteractions(() => {
      if (cancelled || !onlineManager.isOnline()) return;
      void queryClient.prefetchQuery({
        queryKey: key,
        queryFn: ({ signal }) =>
          fetchItemDetail(
            api,
            user.Id!,
            nextUpId,
            signal,
            DETAIL_ITEM_FIELDS,
            false,
          ),
        staleTime: Freshness.detail,
      });
    });
    return () => {
      cancelled = true;
      task.cancel();
    };
  }, [api, user?.Id, nextUpId, isKid, queryClient]);

  if (!item) return null;

  const position = item.UserData?.PlaybackPositionTicks ?? 0;
  const runtime = item.RunTimeTicks ?? 0;
  const meta = [
    formatAirDate(item.PremiereDate),
    runtime ? runtimeTicksToMinutes(runtime) : null,
    position > 0 && runtime
      ? `${runtimeTicksToMinutes(runtime - position)} left`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <View>
      <SectionHeader title={t("item_card.next_up")} accent={NeonBoard.show} />
      <TouchableItemRouter
        item={item}
        style={{
          minHeight: 70,
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: Sizes.rowLead,
          paddingRight: Sizes.gutter,
          paddingVertical: 8,
          gap: 12,
          borderBottomWidth: 1,
          borderBottomColor: NeonBoard.line,
        }}
      >
        <View
          style={[
            {
              position: "absolute",
              left: 0,
              top: 0,
              bottom: 0,
              width: Sizes.tally,
              backgroundColor: NeonBoard.show,
            },
            glowRule(NeonBoard.show),
          ]}
        />
        <ContinueWatchingPoster item={item} useEpisodePoster size='tiny' />
        {/* minWidth: 0 lets this column actually shrink to fit beside the
            button; Yoga's default min-width of "auto" refused to, and the
            unconstrained button ate the row until only "S" and "2." showed. */}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text variant='rowTitle' numberOfLines={1} style={{ fontSize: 14 }}>
            {`${formatEpisodeNumber(item, { includeSeason: true })} · ${item.Name}`}
          </Text>
          <Text variant='meta' muted numberOfLines={1} style={{ marginTop: 2 }}>
            {meta}
          </Text>
        </View>
        <Button
          compact
          accent={NeonBoard.show}
          // Size to its label, never to the row: the shared Button lays its
          // content out at w-full, so without these it grows to fill whatever
          // the row will give it and pushes the title out of existence.
          style={{ flexGrow: 0, flexShrink: 0 }}
          onPress={() =>
            void playMedia(
              {
                itemId: item.Id!,
                offline: false,
                playbackPositionTicks: position,
              },
              { item },
            )
          }
          // A vector glyph, not "▶": that character is not in Barlow
          // Condensed, so it fell back to a symbol font whose taller ascent
          // was clipped by the button label's 20pt line height.
          iconLeft={
            <Feather name='play' size={16} color={NeonBoard.onAccent} />
          }
        >
          {position > 0 ? t("item.resume") : t("item.play")}
        </Button>
      </TouchableItemRouter>
    </View>
  );
});
