import { Feather } from "@expo/vector-icons";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { useAtomValue, useStore } from "jotai";
import { memo, type ReactNode, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Image, StyleSheet, View } from "react-native";
import { Pressable } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ChristmasLights, useChristmas } from "@/components/common/Christmas";
import { ProfileAvatar } from "@/components/profiles/ProfileAvatar";
import { NeonBoard } from "@/constants/Colors";
import { glowOverline, Sizes } from "@/constants/neon";
import useRouter from "@/hooks/useAppRouter";
import { useHaptic } from "@/hooks/useHaptic";
import { sessionsQueryOptions } from "@/hooks/useSessions";
import {
  apiAtom,
  getServerUrlFromStorage,
  useJellyfin,
  userAtom,
} from "@/providers/JellyfinProvider";
import { usePageAccent } from "@/utils/atoms/pageAccent";
import { markNavStart } from "@/utils/navTiming";
import {
  isPhoneKid,
  phoneProfilesEnabled,
} from "@/utils/profiles/phoneProfiles";
import { HeaderIcon, type HeaderIconName } from "./HeaderIcon";
import { Text } from "./Text";

const CHRISTMAS_MASCOT = require("@/assets/images/weaselplex-christmas-header-128.png");
const WHITE_MASCOT = require("@/assets/images/weaselplex-mascot-white.png");

const styles = StyleSheet.create({
  headerRoot: {
    backgroundColor: NeonBoard.stage,
  },
  // Positioned inside the 56dp brand row so total measured height is strictly
  // `Sizes.brandRow + insets.top` (matching NativeStackView's Android default
  // `56 + topInset` and avoiding a Frame-2 `setHeaderHeight` re-render).
  bottomRule: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: 1,
    backgroundColor: NeonBoard.line,
  },
  brandRow: {
    height: Sizes.brandRow,
    paddingRight: 6,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  brandRowRoot: {
    paddingLeft: Sizes.gutter,
  },
  brandRowWithBack: {
    paddingLeft: 4,
  },
  leftCluster: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  rightCluster: {
    flexDirection: "row",
    alignItems: "center",
  },
  dimmed: {
    opacity: 0.4,
  },
  lockup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  iconButton: {
    width: Sizes.iconButton,
    height: Sizes.iconButton,
    alignItems: "center",
    justifyContent: "center",
  },
  loadingBar: {
    height: 2,
    marginBottom: -2,
  },
});

interface Props {
  /** Show a back chevron before the brand (sub-pages that keep the brand row). */
  onBack?: () => void;
  /** Extra actions between the brand and the standard three. */
  right?: ReactNode;
  /** Hide the standard Downloads / Settings actions. */
  downloads?: boolean;
  settings?: boolean;
  /**
   * Show the Sessions action (what your other devices are playing, with
   * transport controls). Off by default; Home shows it.
   */
  sessions?: boolean;
  profile?: boolean;
  /** A 2pt accent loading line under the row (never a spinner over content). */
  loading?: boolean;
  /** Muted brand (used behind a sheet). */
  dim?: boolean;
}

/** The mascot beside the text wordmark: `WEASEL` in `text`, `PLEX` in volt. */
export const BrandLockup: React.FC<{ size?: number; dim?: boolean }> = memo(
  function BrandLockup({ size = 36, dim }) {
    const christmas = useChristmas();
    return (
      <View style={[styles.lockup, dim ? styles.dimmed : null]}>
        <Image
          source={christmas ? CHRISTMAS_MASCOT : WHITE_MASCOT}
          style={{
            width: size,
            height: size,
            borderRadius: christmas ? size * 0.22 : 0,
          }}
          resizeMode='contain'
          fadeDuration={0}
          accessibilityIgnoresInvertColors
        />
        <Text
          variant='section'
          allowFontScaling={false}
          // Audiowide is wide: at this size the wordmark and three header icons
          // fit a 360-wide phone.
          style={{
            fontSize: size * 0.4,
            lineHeight: size * 0.5,
            letterSpacing: 0.5,
          }}
        >
          WEASEL
          <Text
            variant='section'
            allowFontScaling={false}
            accent={NeonBoard.volt}
            style={{
              fontSize: size * 0.4,
              lineHeight: size * 0.5,
              letterSpacing: 0.5,
            }}
          >
            PLEX
          </Text>
        </Text>
      </View>
    );
  },
);

/** A 44 square icon button with a white glyph, for the brand row. */
export const HeaderIconButton: React.FC<{
  name: HeaderIconName;
  onPress: () => void;
  onPressIn?: () => void;
  tintColor?: string;
  accessibilityLabel?: string;
}> = ({
  name,
  onPress,
  onPressIn,
  tintColor = NeonBoard.text,
  accessibilityLabel,
}) => {
  const haptic = useHaptic("light");
  return (
    <Pressable
      onPressIn={onPressIn}
      onPress={() => {
        haptic();
        onPress();
      }}
      accessibilityRole='button'
      accessibilityLabel={accessibilityLabel}
      hitSlop={4}
      style={styles.iconButton}
    >
      <HeaderIcon name={name} tintColor={tintColor} size={Sizes.headerGlyph} />
    </Pressable>
  );
};

/**
 * Sessions action: the remote control for your other devices, with the cast
 * glyph. White like the other header icons (owner, 2026-10-16).
 */
const SessionsHeaderButton: React.FC = () => {
  const router = useRouter();
  const queryClient = useQueryClient();
  const store = useStore();

  const handlePressIn = useCallback(() => {
    if (!onlineManager.isOnline()) return;
    const api = store.get(apiAtom);
    const user = store.get(userAtom);
    if (!api || !user?.Id) return;
    void queryClient.prefetchQuery(sessionsQueryOptions(api, user));
  }, [queryClient, store]);

  return (
    <HeaderIconButton
      name='sessions'
      accessibilityLabel='Sessions'
      onPressIn={handlePressIn}
      onPress={() => {
        markNavStart("sessions", "page");
        router.push("/(auth)/(tabs)/(home)/sessions");
      }}
    />
  );
};

const ProfileHeaderButton: React.FC = memo(function ProfileHeaderButton() {
  const { t } = useTranslation();
  const user = useAtomValue(userAtom);
  const { openProfileChooser } = useJellyfin();
  const serverUrl = getServerUrlFromStorage();

  if (!user?.Id || !serverUrl) return null;

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={t("profiles.whos_watching")}
      onPress={() => {
        markNavStart("profile-chooser", "chooser");
        openProfileChooser();
      }}
      style={styles.iconButton}
    >
      <ProfileAvatar
        size={28}
        profile={{
          serverUrl,
          userId: user.Id,
          username: user.Name ?? "Profile",
          primaryImageTag: user.PrimaryImageTag ?? undefined,
        }}
      />
    </Pressable>
  );
});

const HeaderLoadingBar: React.FC = memo(function HeaderLoadingBar() {
  const accent = usePageAccent();
  return (
    <View
      style={[
        styles.loadingBar,
        { backgroundColor: accent },
        glowOverline(accent),
      ]}
    />
  );
});

/**
 * The brand row that heads every tab root: 56 high under the status inset,
 * 1pt `line` bottom rule, mascot + wordmark on the left, Sessions /
 * Downloads / Settings as 44 square icon buttons on the right.
 */
export const NeonHeader: React.FC<Props> = memo(function NeonHeader({
  onBack,
  right,
  downloads = true,
  settings = true,
  sessions = false,
  profile = false,
  loading = false,
  dim = false,
}) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const user = useAtomValue(userAtom);
  const kid = isPhoneKid(user);

  return (
    <View style={[styles.headerRoot, { paddingTop: insets.top }]}>
      <View
        style={[
          styles.brandRow,
          onBack ? styles.brandRowWithBack : styles.brandRowRoot,
        ]}
      >
        <ChristmasLights />
        <View style={styles.leftCluster}>
          {onBack ? (
            <HeaderIconButton
              name='back'
              onPress={onBack}
              tintColor={NeonBoard.text}
              accessibilityLabel='Back'
            />
          ) : null}
          <BrandLockup dim={dim} />
        </View>
        <View style={[styles.rightCluster, dim ? styles.dimmed : null]}>
          {right}
          {sessions && !kid ? <SessionsHeaderButton /> : null}
          {downloads && !kid ? (
            <HeaderIconButton
              name='downloads'
              accessibilityLabel='Downloads'
              onPress={() => {
                markNavStart("downloads", "page");
                router.push("/(auth)/(tabs)/(home)/downloads");
              }}
            />
          ) : null}
          {settings && !kid ? (
            <HeaderIconButton
              name='settings'
              accessibilityLabel='Settings'
              onPress={() => {
                markNavStart("settings", "hub");
                router.push("/(auth)/settings");
              }}
            />
          ) : null}
          {profile && phoneProfilesEnabled ? <ProfileHeaderButton /> : null}
        </View>
      </View>
      <View pointerEvents='none' style={styles.bottomRule} />
      {loading ? <HeaderLoadingBar /> : null}
    </View>
  );
});

/** Back glyph as a Feather stroke for places without HeaderIcon. */
export const BackGlyph = () => (
  <Feather
    name='chevron-left'
    size={Sizes.headerGlyph}
    color={NeonBoard.text}
  />
);
