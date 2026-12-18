import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { getItemsApi } from "@jellyfin/sdk/lib/utils/api";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { memo } from "react";
import { useTranslation } from "react-i18next";
import { View, type ViewProps } from "react-native";
import { HeroBand } from "@/components/home/HeroBand";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useSetting } from "@/utils/atoms/settings";

interface Props extends ViewProps {}

const CAROUSEL_STALE_MS = 10 * 60 * 1000;

/**
 * The Home hero band fed by the Streamyfin "popular" plugin (`sf_carousel`
 * tag). Falls back to nothing when the plugin is off; Home then shows the
 * continue-watching hero instead.
 */
export const LargeMovieCarousel = memo<Props>(function LargeMovieCarousel({
  ...props
}) {
  const usePopularPlugin = useSetting("usePopularPlugin");
  const mediaListCollectionIds = useSetting("mediaListCollectionIds");
  const { t } = useTranslation();

  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);

  const { data: sf_carousel } = useQuery({
    queryKey: ["sf_carousel", user?.Id, mediaListCollectionIds],
    queryFn: async ({ signal }) => {
      if (!api || !user?.Id) return null;

      const response = await getItemsApi(api).getItems(
        {
          userId: user.Id,
          tags: ["sf_carousel"],
          recursive: true,
          fields: ["Tags"],
          includeItemTypes: ["BoxSet"],
          enableTotalRecordCount: false,
        },
        { signal },
      );

      return response.data.Items?.[0]?.Id ?? null;
    },
    enabled: !!api && !!user?.Id && usePopularPlugin === true,
    staleTime: CAROUSEL_STALE_MS,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  const { data: popularItems } = useQuery<BaseItemDto[]>({
    queryKey: ["popular", user?.Id, sf_carousel],
    queryFn: async ({ signal }) => {
      if (!api || !user?.Id || !sf_carousel) return [];

      const response = await getItemsApi(api).getItems(
        {
          userId: user.Id,
          parentId: sf_carousel,
          limit: 10,
          fields: ["MediaStreams"],
          enableTotalRecordCount: false,
          imageTypeLimit: 1,
          enableImageTypes: ["Primary", "Backdrop"],
        },
        { signal },
      );

      return response.data.Items || [];
    },
    enabled: !!api && !!user?.Id && !!sf_carousel,
    staleTime: CAROUSEL_STALE_MS,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  if (!usePopularPlugin) return null;
  if (!popularItems || popularItems.length === 0) return null;

  return (
    <View {...props}>
      <HeroBand items={popularItems} eyebrow={t("home.featured")} />
    </View>
  );
});
