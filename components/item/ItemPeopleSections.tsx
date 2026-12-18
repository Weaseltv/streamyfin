import type {
  BaseItemDto,
  BaseItemPerson,
} from "@jellyfin/sdk/lib/generated-client/models";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { useFocusEffect, useIsFocused } from "expo-router";
import { useAtomValue } from "jotai";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { Platform, type ViewProps } from "react-native";
import Animated from "react-native-reanimated";
import { useNearScreen } from "@/components/common/NearScreen";
import { MoreMoviesWithActor } from "@/components/MoreMoviesWithActor";
import { CastAndCrew } from "@/components/series/CastAndCrew";
import { Freshness } from "@/constants/queryFreshness";
import { useItemPeopleQuery } from "@/hooks/useItemPeopleQuery";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useOfflineMode } from "@/providers/OfflineModeProvider";
import {
  fetchPersonFilmographyPage,
  prefetchBatchPersonDetails,
} from "@/utils/prefetchItemRoute";
import { isPhoneKid } from "@/utils/profiles/phoneProfiles";
import { cancelItemPeopleWork } from "@/utils/query/cancelItemPeopleWork";

const CAST_WARM_DELAY_MS = 100;

interface Props extends ViewProps {
  item: BaseItemDto;
  /**
   * Called once the people query has settled (data — including 0 people — or
   * error) and any actor rows above `SimilarItems` have laid out, so
   * `SimilarItems` measures its true post-layout position instead of firing
   * eagerly at y ≈ 716pt on Movie mount.
   */
  onSettled?: (itemId: string) => void;
}

/**
 * One "More with" row. Each row judges for itself whether it is near the
 * screen, so the third actor's request is not made for a viewer who stops at
 * the cast. Until then the row shows its title over the usual placeholder,
 * which keeps the rows below it where they will be.
 */
const ActorSection: React.FC<{
  item: BaseItemDto;
  actorId: string;
  actorName?: string | null;
  className?: string;
}> = ({ item, actorId, actorName, className }) => {
  const { ref, onLayout, near } = useNearScreen();
  return (
    <Animated.View ref={ref} onLayout={onLayout} collapsable={false}>
      <MoreMoviesWithActor
        currentItem={item}
        actorId={actorId}
        actorName={actorName}
        className={className}
        enabled={near}
      />
    </Animated.View>
  );
};

export const ItemPeopleSections: React.FC<Props> = ({
  item,
  onSettled,
  ...props
}) => {
  const isOffline = useOfflineMode();
  const queryClient = useQueryClient();
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  // Synchronous focus check avoids the 0px `return null` first-render frame
  // and keeps the section mounted across blur so SimilarItems never collapses
  // into the viewport.
  const isFocused = useIsFocused();

  // Cancel in-flight lower-section network work immediately on blur.
  useFocusEffect(
    useCallback(() => {
      if (isOffline) return;
      return () => {
        void cancelItemPeopleWork(queryClient, item.Id);
      };
    }, [isOffline, item.Id, queryClient]),
  );

  // Focus opens the gate above; being near the screen is the second
  // condition. The cast is asked for when the viewer has scrolled near it,
  // or at once on a page short enough that it already is. Only a focused
  // page is measured, and a page that has started stays started.
  const { ref, onLayout, near } = useNearScreen(isFocused && !isOffline);

  // Pending, not loading: a held request has nothing to show yet either
  const { data, isPending } = useItemPeopleQuery(
    item.Id,
    isFocused && near && !isOffline,
  );

  const people = useMemo(() => (Array.isArray(data) ? data : []), [data]);

  const itemWithPeople = useMemo(() => {
    return { ...item, People: people } as BaseItemDto;
  }, [item, people]);

  // Jellyfin can list the same person several times (e.g. an actor also
  // credited as writer). Dedupe by Id so the same actor section isn't rendered
  // twice and we still surface 3 distinct people.
  const topPeople = useMemo(() => {
    const seen = new Set<string>();
    const unique: BaseItemPerson[] = [];
    for (const person of people) {
      if (!person.Id || seen.has(person.Id)) continue;
      seen.add(person.Id);
      unique.push(person);
      if (unique.length >= 3) break;
    }
    return unique;
  }, [people]);

  // Adult mobile cast pre-warmer: 100ms after cast loads while focused, warm
  // the top 3 cast bios in one batched call plus lead cast filmography page 0.
  // Never aborts already-in-flight TanStack prefetches on blur so tapping a
  // cast avatar adopts the in-flight query immediately.
  const topPeopleIds = useMemo(
    () =>
      topPeople
        .slice(0, 3)
        .map((person) => person.Id)
        .filter((id): id is string => Boolean(id)),
    [topPeople],
  );
  const topPeopleKey = topPeopleIds.join(",");

  useEffect(() => {
    if (
      !isFocused ||
      isOffline ||
      Platform.isTV ||
      !api ||
      !user?.Id ||
      isPhoneKid(user) ||
      user.Policy?.MaxParentalRating != null ||
      topPeopleIds.length === 0 ||
      !onlineManager.isOnline()
    ) {
      return;
    }

    const userId = user.Id;
    const leadPersonId = topPeopleIds[0];

    const timer = setTimeout(() => {
      if (!onlineManager.isOnline()) return;
      void prefetchBatchPersonDetails(queryClient, api, userId, topPeopleIds);
      if (leadPersonId) {
        void queryClient.prefetchInfiniteQuery({
          queryKey: ["actor", "movies", leadPersonId, api.basePath, userId],
          queryFn: ({ pageParam, signal }) =>
            fetchPersonFilmographyPage(
              api,
              userId,
              leadPersonId,
              pageParam,
              signal,
            ),
          initialPageParam: 0,
          staleTime: Freshness.person,
        });
      }
    }, CAST_WARM_DELAY_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [isFocused, isOffline, api, user, queryClient, topPeopleKey]);

  const settledForIdRef = useRef<string | null>(null);
  const notifySettled = useCallback(() => {
    if (!item.Id || settledForIdRef.current === item.Id) return;
    settledForIdRef.current = item.Id;
    onSettled?.(item.Id);
  }, [item.Id, onSettled]);

  // Once the people query has settled (0+ people OR error), report settled
  // after actor rows have had a chance to lay out so SimilarItems measures its
  // real y position below them.
  useEffect(() => {
    if (isOffline || isPending || !item.Id) return;
    if (topPeople.length === 0) {
      notifySettled();
      return;
    }
    let raf2: number | undefined;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        notifySettled();
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2 !== undefined) cancelAnimationFrame(raf2);
    };
  }, [isOffline, isPending, item.Id, topPeople.length, notifySettled]);

  const handleLayout = useCallback(() => {
    onLayout();
    if (!isOffline && !isPending && topPeople.length > 0) {
      notifySettled();
    }
  }, [onLayout, isOffline, isPending, topPeople.length, notifySettled]);

  const renderActorSection = useCallback(
    (person: BaseItemPerson, idx: number, total: number) => {
      if (!person.Id) return null;

      const spacingClassName = idx === total - 1 ? undefined : "mb-2";

      return (
        <ActorSection
          key={person.Id}
          item={item}
          actorId={person.Id}
          actorName={person.Name}
          className={spacingClassName}
        />
      );
    },
    [item],
  );

  if (isOffline) return null;

  const shouldSpaceCastAndCrew = topPeople.length > 0;

  return (
    <Animated.View
      {...props}
      ref={ref}
      onLayout={handleLayout}
      collapsable={false}
    >
      <CastAndCrew
        item={itemWithPeople}
        loading={isPending}
        className={shouldSpaceCastAndCrew ? "mb-2" : undefined}
      />
      {topPeople.map((person, idx) =>
        renderActorSection(person, idx, topPeople.length),
      )}
    </Animated.View>
  );
};
