import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { FlashList } from "@shopify/flash-list";
import { useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { memo, useCallback, useMemo } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ItemImage } from "@/components/common/ItemImage";
import { LoadingLine } from "@/components/common/LoadingLine";
import { Text } from "@/components/common/Text";
import { NeonBoard } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { ImageWidths } from "@/utils/imageSizes";
import { useFocusNavTimingStage } from "@/utils/navTiming";
import { liveTvChannelsQuery } from "@/utils/query/liveTv";

const STAGE_STYLE = { flex: 1, backgroundColor: NeonBoard.stage } as const;
const ROW_STYLE = {
  minHeight: 56,
  flexDirection: "row",
  alignItems: "center",
  paddingLeft: Sizes.rowLead,
  paddingRight: Sizes.gutter,
  gap: 12,
  borderBottomWidth: 1,
  borderBottomColor: NeonBoard.line,
} as const;
const NUMBER_STYLE = { width: 32 } as const;
const LOGO_BOX_STYLE = {
  width: 44,
  height: 30,
  borderWidth: 1,
  borderColor: NeonBoard.green,
  backgroundColor: NeonBoard.inset,
  overflow: "hidden",
} as const;
const LOGO_IMAGE_STYLE = { width: "100%", height: "100%" } as const;
const NAME_STYLE = { flex: 1 } as const;

const keyExtractor = (item: BaseItemDto) => item.Id ?? "";

const ChannelRow = memo(function ChannelRow({ item }: { item: BaseItemDto }) {
  return (
    <View style={ROW_STYLE}>
      <Text variant='numeral' allowFontScaling={false} style={NUMBER_STYLE}>
        {item.ChannelNumber ?? ""}
      </Text>
      <View style={LOGO_BOX_STYLE}>
        <ItemImage
          style={LOGO_IMAGE_STYLE}
          contentFit='contain'
          item={item}
          width={ImageWidths.channelLogo}
          transition={0}
        />
      </View>
      <Text variant='rowTitle' numberOfLines={1} style={NAME_STYLE}>
        {item.Name}
      </Text>
    </View>
  );
});

export default function LiveTvChannelsPage() {
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const insets = useSafeAreaInsets();

  const { data: channels, isLoading } = useQuery(
    liveTvChannelsQuery(api, user?.Id),
  );

  const ready = channels !== undefined;
  useFocusNavTimingStage("livetv-channels", "channels", "content", ready);
  useFocusNavTimingStage("livetv-channels", "channels", "full", ready);

  const renderItem = useCallback(
    ({ item }: { item: BaseItemDto }) => <ChannelRow item={item} />,
    [],
  );

  const contentContainerStyle = useMemo(
    () => ({
      paddingLeft: insets.left,
      paddingRight: insets.right,
      paddingBottom: 16,
    }),
    [insets.left, insets.right],
  );

  return (
    <View style={STAGE_STYLE}>
      <LoadingLine accent={NeonBoard.cyan} active={isLoading} />
      <FlashList
        data={channels?.Items}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        contentContainerStyle={contentContainerStyle}
      />
    </View>
  );
}
