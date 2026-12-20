import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { useStore } from "jotai";
import type React from "react";
import { memo, useCallback, useMemo } from "react";
import { Platform, TouchableOpacity, View, type ViewProps } from "react-native";
import { Text } from "@/components/common/Text";
import Poster from "@/components/posters/Poster";
import useRouter from "@/hooks/useAppRouter";
import {
  jellyseerrApiAtom,
  SEERR_IMAGE_SIZES,
  useJellyseerrImageProxy,
} from "@/hooks/useJellyseerr";
import { useItemNavigationOrigin } from "@/providers/ItemNavigationProvider";
import { markNavTap } from "@/utils/navTiming";
import { prefetchJellyseerrPerson } from "@/utils/prefetchItemRoute";
import { holdTappedSeerrPerson } from "@/utils/tappedSeerrCard";

interface Props {
  id: string;
  posterPath?: string;
  name: string;
  subName?: string;
}

const VALID_ORIGINS = new Set([
  "(home)",
  "(search)",
  "(libraries)",
  "(requests)",
  "(favorites)",
  "(watchlists)",
]);

const PersonPoster: React.FC<Props & ViewProps> = memo(function PersonPoster({
  id,
  posterPath,
  name,
  subName,
  ...props
}) {
  const imageProxy = useJellyseerrImageProxy();
  const router = useRouter();
  const from = useItemNavigationOrigin();
  const queryClient = useQueryClient();
  const store = useStore();

  const url = useMemo(
    () =>
      imageProxy?.(
        posterPath,
        SEERR_IMAGE_SIZES.portrait.filter,
        SEERR_IMAGE_SIZES.portrait.width,
      ),
    [imageProxy, posterPath],
  );

  const handlePressIn = useCallback(() => {
    if (Platform.isTV || !onlineManager.isOnline()) return;
    void prefetchJellyseerrPerson(
      queryClient,
      store.get(jellyseerrApiAtom),
      id,
    );
  }, [id, queryClient, store]);

  const handlePress = useCallback(() => {
    if (!Platform.isTV && onlineManager.isOnline()) {
      void prefetchJellyseerrPerson(
        queryClient,
        store.get(jellyseerrApiAtom),
        id,
      );
    }
    const card =
      !Platform.isTV && onlineManager.isOnline()
        ? holdTappedSeerrPerson({
            id: Number(id),
            name,
            profilePath: posterPath,
            posterSrc: url,
          })
        : undefined;
    markNavTap({
      pathname: "/jellyseerr/person/[personId]",
      params: { personId: String(id) },
    });
    router.push({
      pathname: `/(auth)/(tabs)/${from}/jellyseerr/person/[personId]` as never,
      params: {
        personId: id,
        ...(card ? { card } : {}),
      } as never,
    });
  }, [from, id, name, posterPath, queryClient, router, store, url]);

  if (!VALID_ORIGINS.has(from)) return null;

  return (
    <TouchableOpacity
      delayPressIn={80}
      onPressIn={handlePressIn}
      onPress={handlePress}
    >
      <View className='flex flex-col w-28' {...props}>
        <Poster id={id} url={url} />
        <Text className='mt-2'>{name}</Text>
        {subName && <Text className='text-xs opacity-50'>{subName}</Text>}
      </View>
    </TouchableOpacity>
  );
});

export default PersonPoster;
