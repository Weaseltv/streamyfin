import i18next from "i18next";
import { StyleSheet, View, type ViewProps } from "react-native";
import { Text } from "@/components/common/Text";
import { NeonBoard } from "@/constants/Colors";

const styles = StyleSheet.create({
  disabledWrapper: {
    opacity: 0.5,
  },
  adminText: {
    paddingHorizontal: 16,
    marginTop: 4,
    color: NeonBoard.red,
  },
});

const hasDefinedViewProps = (props: ViewProps): boolean => {
  for (const value of Object.values(props)) {
    if (value !== undefined) return true;
  }
  return false;
};

const DisabledSetting: React.FC<
  { disabled: boolean; showText?: boolean; text?: string } & ViewProps
> = ({ disabled = false, showText = true, text, children, ...props }) => {
  if (!disabled) {
    if (!hasDefinedViewProps(props)) {
      return <>{children}</>;
    }
    return <View {...props}>{children}</View>;
  }

  return (
    <View pointerEvents='none' style={styles.disabledWrapper}>
      <View {...props}>
        {children}
        {showText && (
          <Text variant='caption' style={styles.adminText}>
            {text ?? i18next.t("home.settings.disabled_by_admin")}
          </Text>
        )}
      </View>
    </View>
  );
};

export default DisabledSetting;
