import { onlineManager } from "@tanstack/react-query";
import type React from "react";
import { memo, useCallback, useMemo } from "react";
import { Platform, TouchableOpacity, View, type ViewProps } from "react-native";
import { Text } from "@/components/common/Text";
import Poster from "@/components/posters/Poster";
import useRouter from "@/hooks/useAppRouter";
import {
  SEERR_IMAGE_SIZES,
  useJellyseerrImageProxy,
} from "@/hooks/useJellyseerr";
import { useItemNavigationOrigin } from "@/providers/ItemNavigationProvider";
import { markNavTap } from "@/utils/navTiming";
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

  const url = useMemo(
    () =>
      imageProxy?.(
        posterPath,
        SEERR_IMAGE_SIZES.portrait.filter,
        SEERR_IMAGE_SIZES.portrait.width,
      ),
    [imageProxy, posterPath],
  );

  const handlePress = useCallback(() => {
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
  }, [from, id, name, posterPath, router, url]);

  if (!VALID_ORIGINS.has(from)) return null;

  return (
    <TouchableOpacity onPress={handlePress}>
      <View className='flex flex-col w-28' {...props}>
        <Poster id={id} url={url} />
        <Text className='mt-2'>{name}</Text>
        {subName && <Text className='text-xs opacity-50'>{subName}</Text>}
      </View>
    </TouchableOpacity>
  );
});

export default PersonPoster;
