import { memo, useMemo } from "react";
import { Platform, View } from "react-native";
import { Image } from "@/components/common/ServerImage";
import { Text } from "@/components/common/Text";
import { NeonBoard } from "@/constants/Colors";
import { imageWidthFor } from "@/utils/imageSizes";
import { getUserImageUrl } from "@/utils/jellyfin/image/getUserImageUrl";
import type { PhoneProfile } from "@/utils/profiles/phoneProfiles";

const DEFAULT_TRANSITION = Platform.isTV ? undefined : 0;

export const ProfileAvatar = memo(function ProfileAvatar({
  profile,
  size = 68,
}: {
  profile: Pick<
    PhoneProfile,
    "serverUrl" | "userId" | "username" | "primaryImageTag"
  >;
  size?: number;
}) {
  const image = useMemo(
    () =>
      getUserImageUrl({
        serverAddress: profile.serverUrl,
        userId: profile.userId,
        primaryImageTag: profile.primaryImageTag,
        width: imageWidthFor(size),
      }),
    [profile.serverUrl, profile.userId, profile.primaryImageTag, size],
  );

  const containerStyle = useMemo(
    () => ({
      width: size,
      height: size,
      borderRadius: size / 2,
      overflow: "hidden" as const,
      alignItems: "center" as const,
      justifyContent: "center" as const,
      backgroundColor: NeonBoard.line,
    }),
    [size],
  );

  const imageStyle = useMemo(
    () => ({ position: "absolute" as const, width: size, height: size }),
    [size],
  );

  return (
    <View style={containerStyle}>
      <Text variant='section'>
        {profile.username.slice(0, 1).toUpperCase()}
      </Text>
      {image ? (
        <Image
          source={image}
          cachePolicy='memory-disk'
          transition={DEFAULT_TRANSITION}
          style={imageStyle}
        />
      ) : null}
    </View>
  );
});
