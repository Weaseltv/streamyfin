import { Feather } from "@expo/vector-icons";
import type {
  BaseItemDto,
  CollectionType,
} from "@jellyfin/sdk/lib/generated-client/models";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { memo, useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  Dimensions,
  type GestureResponderEvent,
  Platform,
  type TouchableOpacityProps,
  View,
} from "react-native";
import { Text } from "@/components/common/Text";
import { libraryAccent, NeonBoard } from "@/constants/Colors";
import { glyphGlow, Sizes } from "@/constants/neon";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useOfflineMode } from "@/providers/OfflineModeProvider";
import { useSetting } from "@/utils/atoms/settings";
import { storage } from "@/utils/mmkv";
import { prefetchItemRoute } from "@/utils/prefetchItemRoute";
import { isPhoneKid } from "@/utils/profiles/phoneProfiles";
import { libraryCountQueryOptions } from "@/utils/query/libraryCount";
import { TouchableItemRouter } from "../common/TouchableItemRouter";

interface Props extends TouchableOpacityProps {
  library: BaseItemDto;
  onCountLoaded?: (id: string) => void;
}

type IconName = React.ComponentProps<typeof Feather>["name"];

const icons: Record<CollectionType, IconName> = {
  movies: "film",
  tvshows: "tv",
  music: "music",
  books: "book",
  homevideos: "video",
  boxsets: "layers",
  playlists: "list",
  folders: "folder",
  livetv: "radio",
  musicvideos: "music",
  photos: "image",
  trailers: "video",
  unknown: "help-circle",
} as const;

const ROW_STYLE = {
  minHeight: 76,
  paddingLeft: Sizes.rowLead,
  paddingRight: Sizes.gutter,
  paddingVertical: 12,
  flexDirection: "row",
  alignItems: "center",
  borderBottomWidth: 1,
  borderBottomColor: NeonBoard.line,
} as const;

const ICON_BOX_BASE_STYLE = {
  width: 56,
  height: 40,
  backgroundColor: NeonBoard.inset,
  borderWidth: 1,
  alignItems: "center",
  justifyContent: "center",
  marginRight: 16,
} as const;

const TEXT_COL_STYLE = { flex: 1 } as const;
const META_STYLE = { marginTop: 2 } as const;

/**
 * A library row: 76 high on the stage with a 1pt `line` rule, a 56×40 `inset`
 * glyph box bordered in the library colour, name, count, coloured chevron.
 * Colours follow the Android TV rail: Movies orange, TV yellow, Stand Up
 * magenta, Boxing pink, UFC azure, Live TV green; the 4K
 * libraries match their regular counterparts.
 */
export const LibraryItemCard: React.FC<Props> = memo(function LibraryItemCard({
  library,
  onCountLoaded,
  onPressIn,
  delayPressIn = 40,
  ...props
}) {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const queryClient = useQueryClient();
  const isOffline = useOfflineMode();
  const libraryOptions = useSetting("libraryOptions");

  const { t } = useTranslation();
  const accent = libraryAccent(library.CollectionType, library.Name);

  const handlePressIn = useCallback(
    (event: GestureResponderEvent) => {
      if (
        !isOffline &&
        !Platform.isTV &&
        api &&
        user &&
        !isPhoneKid(user) &&
        user.Policy?.MaxParentalRating == null
      ) {
        void prefetchItemRoute(queryClient, api, user, library, {
          isOffline,
          isTV: Platform.isTV,
          screenWidth: Dimensions.get("window").width,
          storage,
        });
      }
      onPressIn?.(event);
    },
    [isOffline, api, user, queryClient, library, onPressIn],
  );

  const itemTypeName = useMemo(() => {
    if (library.CollectionType === "movies") {
      return t("library.item_types.movies");
    }
    if (library.CollectionType === "tvshows") {
      return t("library.item_types.series");
    }
    if (library.CollectionType === "boxsets") {
      return t("library.item_types.boxsets");
    }
    if (library.CollectionType === "livetv") {
      return t("library.item_types.channels");
    }
    return t("library.item_types.items");
  }, [library.CollectionType, t]);

  const showStats = libraryOptions?.showStats !== false;

  const { data: itemsCount } = useQuery(
    libraryCountQueryOptions(api, user?.Id, library, { enabled: showStats }),
  );

  useEffect(() => {
    if (itemsCount !== undefined && library.Id) {
      onCountLoaded?.(library.Id);
    }
  }, [itemsCount, library.Id, onCountLoaded]);

  const iconBoxStyle = useMemo(
    () => [ICON_BOX_BASE_STYLE, { borderColor: accent }],
    [accent],
  );
  // Omit filter dropShadow on Android (avoids 5-stage API 31+ RenderEffect blur per row).
  const chevronStyle = useMemo(
    () => (Platform.OS === "android" ? undefined : glyphGlow(accent)),
    [accent],
  );

  return (
    <TouchableItemRouter
      item={library}
      style={ROW_STYLE}
      delayPressIn={delayPressIn}
      onPressIn={handlePressIn}
      {...props}
    >
      <View style={iconBoxStyle}>
        <Feather
          name={icons[library.CollectionType!] || "folder"}
          size={22}
          color={accent}
        />
      </View>
      <View style={TEXT_COL_STYLE}>
        <Text variant='rowTitle' numberOfLines={1}>
          {library.Name}
        </Text>
        {showStats && itemsCount !== undefined ? (
          <Text variant='meta' muted numberOfLines={1} style={META_STYLE}>
            {itemsCount} {itemTypeName}
          </Text>
        ) : null}
      </View>
      <View style={chevronStyle}>
        <Feather name='chevron-right' size={26} color={accent} />
      </View>
    </TouchableItemRouter>
  );
});
