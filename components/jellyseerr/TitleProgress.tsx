import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Text } from "@/components/common/Text";
import { NeonBoard } from "@/constants/Colors";
import { glowChip } from "@/constants/neon";
import type { TitleStatus } from "@/utils/requestStatus/titleProgress";

/** A stage can include a release date, episode count and freshness. Allow it to wrap. */
export function TitleBadge({ label }: { label: string }) {
  return (
    <View
      pointerEvents='none'
      style={{
        position: "absolute",
        top: 6,
        left: 6,
        maxWidth: "90%",
        backgroundColor: NeonBoard.stage,
        borderWidth: 1,
        borderColor: NeonBoard.cyan,
        paddingHorizontal: 4,
        paddingVertical: 4,
        ...glowChip(NeonBoard.cyan),
      }}
    >
      <Text
        variant='badge'
        allowFontScaling={false}
        accent={NeonBoard.cyan}
        style={{ textAlign: "center", letterSpacing: 0.25 }}
      >
        {label}
      </Text>
    </View>
  );
}

/** A disabled request action with a readable reason. Partial shows keep their play/season actions. */
export function TitleNotice({ status }: { status: TitleStatus }) {
  const { t } = useTranslation();
  return (
    <View
      accessible
      accessibilityRole={status.blocked ? "button" : "text"}
      accessibilityState={status.blocked ? { disabled: true } : undefined}
      style={{
        marginTop: 16,
        padding: 14,
        gap: 4,
        backgroundColor: NeonBoard.card2,
        borderLeftWidth: 2,
        borderLeftColor: NeonBoard.cyan,
      }}
    >
      {status.blocked && (
        <Text variant='rowTitle' accent={NeonBoard.cyan}>
          {t("request_status.detail.already_on_the_way")}
        </Text>
      )}
      <Text variant='body'>{status.detail}</Text>
    </View>
  );
}
