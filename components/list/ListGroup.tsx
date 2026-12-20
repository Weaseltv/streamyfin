import {
  Children,
  cloneElement,
  isValidElement,
  type PropsWithChildren,
  type ReactElement,
} from "react";
import { StyleSheet, View, type ViewProps, type ViewStyle } from "react-native";
import { SectionHeader } from "@/components/common/SectionHeader";
import {
  SettingsCard,
  SettingsSectionLabel,
  settingsAwareAccent,
  useInSettingsPage,
} from "@/components/settings/SettingsLook";
import { isSettingsLook, NeonBoard } from "@/constants/Colors";
import { useAccent } from "@/utils/atoms/pageAccent";

interface Props extends ViewProps {
  title?: string | null | undefined;
  description?: ReactElement;
  /** Section accent for the head rule and the row glyphs. Defaults to volt. */
  accent?: string;
}

/**
 * A run of hairline rows on the stage under a section head. No card, no
 * radius: the rows carry a 1pt `line` bottom rule each.
 *
 * On a Settings page (`SettingsScrollPage`, Settings accent) it is the
 * WeaselTV app's section instead: a
 * yellow capitals label over a rounded panel with yellow lines between the
 * rows, and the description in grey under the panel.
 */
export const ListGroup: React.FC<PropsWithChildren<Props>> = ({
  title,
  children,
  description,
  accent: accentProp,
  ...props
}) => {
  const inSettingsPage = useInSettingsPage();
  const resolvedAccent = useAccent(
    inSettingsPage && !accentProp ? NeonBoard.settings : accentProp,
  );
  const accent = settingsAwareAccent(
    inSettingsPage,
    accentProp,
    resolvedAccent,
  );
  if (inSettingsPage && isSettingsLook(accent)) {
    let visibleIndex = 0;
    return (
      <View {...props}>
        {title ? <SettingsSectionLabel title={title} /> : null}
        <SettingsCard>
          {Children.map(children, (child) => {
            if (
              child === null ||
              child === undefined ||
              typeof child === "boolean"
            ) {
              return null;
            }
            const index = visibleIndex++;
            if (
              isValidElement<{ style?: ViewStyle; iconTint?: string }>(child)
            ) {
              const nextIconTint = child.props.iconTint ?? accent;
              const divider = index > 0 ? styles.settingsDivider : undefined;
              if (
                !divider &&
                (child.props.iconTint === nextIconTint ||
                  (!child.props.iconTint && accent === NeonBoard.settings))
              ) {
                return child;
              }
              return cloneElement(child as any, {
                iconTint: nextIconTint,
                style: divider
                  ? StyleSheet.compose(child.props.style, divider)
                  : child.props.style,
              });
            }
            return child;
          })}
        </SettingsCard>
        {description && (
          <View style={styles.settingsDescription}>{description}</View>
        )}
      </View>
    );
  }

  return (
    <View {...props}>
      {title ? <SectionHeader title={title} accent={accent} /> : null}
      <View style={styles.defaultList}>
        {Children.map(children, (child) => {
          if (isValidElement<{ style?: ViewStyle; iconTint?: string }>(child)) {
            return cloneElement(child as any, {
              iconTint: child.props.iconTint ?? accent,
              style: StyleSheet.compose(child.props.style, styles.borderBottom),
            });
          }
          return child;
        })}
      </View>
      {description && (
        <View style={styles.defaultDescription}>{description}</View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  settingsDivider: {
    borderTopWidth: 1,
    borderTopColor: NeonBoard.settingsDivider,
  },
  settingsDescription: {
    paddingHorizontal: 5,
    paddingTop: 12,
  },
  defaultList: {
    flexDirection: "column",
  },
  defaultDescription: {
    paddingHorizontal: 16,
    marginTop: 8,
  },
  borderBottom: {
    borderBottomWidth: 1,
    borderBottomColor: NeonBoard.line,
  },
});
