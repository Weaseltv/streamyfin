import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { Text } from "@/components/common/Text";
import { NeonBoard } from "@/constants/Colors";
import { glowChip } from "@/constants/neon";
import {
  type TitleStatus,
  titleNotice,
} from "@/utils/requestStatus/titleProgress";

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
export function TitleNotice({
  status,
  own,
}: {
  status: TitleStatus;
  /** The viewer's own request: its button below still works, so this only informs. */
  own: boolean;
}) {
  const { t } = useTranslation();
  const { blocked, heading, detail } = titleNotice(status, own, t);
  return (
    <View
      accessible
      accessibilityRole={blocked ? "button" : "text"}
      accessibilityState={blocked ? { disabled: true } : undefined}
      style={{
        marginTop: 16,
        padding: 14,
        gap: 4,
        backgroundColor: NeonBoard.card2,
        borderLeftWidth: 2,
        borderLeftColor: NeonBoard.cyan,
      }}
    >
      {heading && (
        <Text variant='rowTitle' accent={NeonBoard.cyan}>
          {heading}
        </Text>
      )}
      {detail && <Text variant='body'>{detail}</Text>}
    </View>
  );
}
