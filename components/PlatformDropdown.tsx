import { Feather } from "@expo/vector-icons";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { Platform, StyleSheet, TouchableOpacity, View } from "react-native";
import {
  type MenuAnchor,
  type MenuIconName,
  useMenuPopover,
} from "@/components/common/MenuPopover";
import { NeonSheet, NeonSheetRow } from "@/components/common/NeonSheet";
import { SectionHeader } from "@/components/common/SectionHeader";
import { SettingSwitch } from "@/components/common/SettingSwitch";
import { Text } from "@/components/common/Text";
import { useRowFilled } from "@/components/list/ListItem";
import {
  settingsAwareAccent,
  useInSettingsPage,
} from "@/components/settings/SettingsLook";
import { isSettingsLook, NeonBoard } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import { useGlobalModal } from "@/providers/GlobalModalProvider";
import { useAccent } from "@/utils/atoms/pageAccent";
import { buildMenuRows } from "@/utils/menuLayout";

// Only iOS phone menus use SwiftUI. Android omits ExpoUI from autolinking,
// so evaluating its native import while loading routes would crash startup.
const useSwiftUI = Platform.OS === "ios" && !Platform.isTV;
const { Button, Host, Menu } = useSwiftUI
  ? require("@expo/ui/swift-ui")
  : ({} as typeof import("@expo/ui/swift-ui"));
const { disabled, menuOrder } = useSwiftUI
  ? require("@expo/ui/swift-ui/modifiers")
  : ({} as typeof import("@expo/ui/swift-ui/modifiers"));

// Android phones draw the iPhone's menu instead of a bottom sheet (owner,
// parity round 2, Q2). Android TV keeps the sheet.
const useAndroidMenu = Platform.OS === "android" && !Platform.isTV;

// UIMenu reorders items by proximity to the anchor, so a menu that opens
// upward shows them reversed. Keep the order they were provided in.
// Built once, only where the native menu is available.
const fixedOrder = useSwiftUI ? [menuOrder("fixed")] : [];

// Option types
export type RadioOption<T = any> = {
  type: "radio";
  label: string;
  value: T;
  selected: boolean;
  onPress: () => void;
  disabled?: boolean;
};

export type ToggleOption = {
  type: "toggle";
  label: string;
  value: boolean;
  onToggle: () => void;
  disabled?: boolean;
};

export type ActionOption = {
  type: "action";
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** Android phone menu only: a Material icon left of the label. */
  icon?: MenuIconName;
};

export type Option = RadioOption | ToggleOption | ActionOption;

// Option group structure
export type OptionGroup = {
  title?: string;
  options: Option[];
  /** Android phone menu only: a Material icon on a titled group's row. */
  icon?: MenuIconName;
  /**
   * Android phone menu only: `false` shows a titled radio group's row as just
   * "Title ›", like the iPhone player's menu, instead of "Title: Selected".
   */
  showSelection?: boolean;
};

interface PlatformDropdownProps {
  trigger?: React.ReactNode;
  title?: string;
  groups: OptionGroup[];
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onOptionSelect?: (value?: any) => void;
  /** Section accent for the Android sheet (tally, rule, checks). */
  accent?: string;
  expoUIConfig?: {
    hostStyle?: any;
  };
  bottomSheetConfig?: {
    enableDynamicSizing?: boolean;
    enablePanDownToClose?: boolean;
  };
  /**
   * How the options are presented on phones. TV always uses the sheet.
   *
   * `native` overlays an @expo/ui SwiftUI Menu on the trigger, which means the
   * trigger itself is a React Native view hosted *inside* SwiftUI. Inside a
   * scrolling page that hosted copy can be left at a stale position after the
   * menu dismisses, drifting with the scroll until the next full layout pass.
   * `sheet` keeps everything in React Native and opens the bottom sheet, on
   * Android too; `native` on an Android phone draws the iPhone's menu card
   * (see MenuPopover).
   */
  presentation?: "native" | "sheet";
}

/**
 * The picker trigger for settings rows: the current value in the accent on a
 * `card2` box with a 1pt `line2` border, radius 0, and a `mid` caret.
 */
export const DropdownTrigger: React.FC<{
  value?: string | null;
  accent?: string;
  disabled?: boolean;
  compact?: boolean;
}> = ({ value, accent: accentProp, disabled = false, compact = true }) => {
  const inSettingsPage = useInSettingsPage();
  const accent = settingsAwareAccent(
    inSettingsPage,
    accentProp,
    useAccent(accentProp),
  );
  const onFilledRow = useRowFilled();
  // A Settings page (`SettingsScrollPage`): the WeaselTV app's picker value,
  // bold in the accent with its chevron and no box around it; dark on a row
  // showing the solid accent fill.
  if (inSettingsPage && isSettingsLook(accent)) {
    const ink = onFilledRow ? NeonBoard.onAccent : accent;
    return (
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          minHeight: 44,
          opacity: disabled ? 0.5 : 1,
        }}
      >
        <Text
          variant='settingsValue'
          accent={ink}
          numberOfLines={2}
          style={{ flexShrink: 1, textAlign: "right" }}
        >
          {value}
        </Text>
        <Feather name='chevron-down' size={20} color={ink} />
      </View>
    );
  }
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        minHeight: compact ? Sizes.buttonCompact : Sizes.outline,
        paddingVertical: 6,
        paddingLeft: 12,
        paddingRight: 10,
        backgroundColor: NeonBoard.card2,
        borderWidth: 1,
        borderColor: NeonBoard.line2,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <Text
        variant='chip'
        style={{ color: accent, fontSize: 13, maxWidth: 200 }}
      >
        {value}
      </Text>
      <Feather name='chevron-down' size={19} color={NeonBoard.mid} />
    </View>
  );
};

const OptionItem: React.FC<{ option: Option; accent: string }> = ({
  option,
  accent,
}) => {
  const isToggle = option.type === "toggle";
  const isAction = option.type === "action";
  const handlePress = isToggle
    ? option.onToggle
    : (option as RadioOption | ActionOption).onPress;

  return (
    <NeonSheetRow
      label={option.label}
      onPress={handlePress}
      disabled={option.disabled}
      accent={accent}
      selected={!isToggle && !isAction && (option as RadioOption).selected}
      right={
        isToggle ? (
          <SettingSwitch
            value={option.value}
            onValueChange={handlePress}
            disabled={option.disabled}
            trackColor={{ false: NeonBoard.line2, true: accent }}
          />
        ) : undefined
      }
    />
  );
};

const OptionGroupComponent: React.FC<{
  group: OptionGroup;
  accent: string;
}> = ({ group, accent }) => (
  <View>
    {group.title && (
      <SectionHeader title={group.title} accent={accent} className='px-4' />
    )}
    {group.options.map((option, index) => (
      <OptionItem key={index} option={option} accent={accent} />
    ))}
  </View>
);

const BottomSheetContent: React.FC<{
  title?: string;
  groups: OptionGroup[];
  accent: string;
  onOptionSelect?: (value?: any) => void;
  onClose?: () => void;
}> = ({ title, groups, accent, onOptionSelect, onClose }) => {
  const { t } = useTranslation();

  // Wrap the groups to call onOptionSelect when an option is pressed
  const wrappedGroups = groups.map((group) => ({
    ...group,
    options: group.options.map((option) => {
      if (option.type === "radio") {
        return {
          ...option,
          onPress: () => {
            option.onPress();
            onOptionSelect?.(option.value);
            onClose?.();
          },
        };
      }
      if (option.type === "toggle") {
        return {
          ...option,
          onToggle: () => {
            option.onToggle();
            onOptionSelect?.(option.value);
          },
        };
      }
      if (option.type === "action") {
        return {
          ...option,
          onPress: () => {
            option.onPress();
            onClose?.();
          },
        };
      }
      return option;
    }),
  }));

  return (
    <NeonSheet
      scroll
      title={title ?? t("common.open_menu")}
      accent={accent}
      onClose={onClose}
    >
      {wrappedGroups.map((group, index) => (
        <OptionGroupComponent key={index} group={group} accent={accent} />
      ))}
    </NeonSheet>
  );
};

/**
 * Android phone: the trigger opens the iPhone-style menu card next to it.
 * `open` / `onOpenChange` work as on iOS; a trigger with its own press
 * handler (one that sets `open`) keeps working because the innermost
 * touchable takes the tap.
 */
const AndroidMenuDropdown = ({
  trigger,
  groups,
  open: controlledOpen,
  onOpenChange,
  onOptionSelect,
}: PlatformDropdownProps) => {
  const { t } = useTranslation();
  const isControlled =
    controlledOpen !== undefined && onOpenChange !== undefined;
  const [internalOpen, setInternalOpen] = useState(false);
  const visible = isControlled ? !!controlledOpen : internalOpen;
  const triggerRef = useRef<View>(null);
  const [anchor, setAnchor] = useState<MenuAnchor | null>(null);

  const setOpen = useCallback(
    (next: boolean) => {
      if (!isControlled) setInternalOpen(next);
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange],
  );
  const close = useCallback(() => setOpen(false), [setOpen]);

  // Measure the trigger each time the menu opens, so it follows scrolling.
  useEffect(() => {
    if (!visible) {
      setAnchor(null);
      return;
    }
    triggerRef.current?.measureInWindow((x, y, width, height) =>
      setAnchor({ x, y, width, height }),
    );
  }, [visible]);

  const rows = useMemo(
    () => buildMenuRows(groups, onOptionSelect),
    [groups, onOptionSelect],
  );
  // Drawn by MenuPopoverHost at the app root, above sheets and the player.
  useMenuPopover(visible, anchor, rows, close);

  return (
    <View ref={triggerRef} collapsable={false}>
      <TouchableOpacity onPress={() => setOpen(true)} activeOpacity={0.7}>
        {trigger || <DropdownTrigger value={t("common.open_menu")} />}
      </TouchableOpacity>
    </View>
  );
};

const PlatformDropdownComponent = (props: PlatformDropdownProps) =>
  useAndroidMenu && props.presentation !== "sheet" ? (
    <AndroidMenuDropdown {...props} />
  ) : (
    <SheetOrNativeDropdown {...props} />
  );

const SheetOrNativeDropdown = ({
  trigger,
  title,
  groups,
  open: controlledOpen,
  onOpenChange: controlledOnOpenChange,
  onOptionSelect,
  accent: accentProp,
  expoUIConfig,
  bottomSheetConfig,
  presentation = "native",
}: PlatformDropdownProps) => {
  const accent = useAccent(accentProp);
  const { t } = useTranslation();
  const { showModal, hideModal, isVisible } = useGlobalModal();
  const useSheet = Platform.OS === "android" || presentation === "sheet";

  // Handle controlled open state for the sheet presentation
  useEffect(() => {
    if (useSheet && controlledOpen === true) {
      showModal(
        <BottomSheetContent
          title={title}
          groups={groups}
          accent={accent}
          onOptionSelect={onOptionSelect}
          onClose={() => {
            hideModal();
            controlledOnOpenChange?.(false);
          }}
        />,
        {
          // No snap points: sized to its options, so a two-entry dropdown
          // opens small and a long one stops at the shared ceiling.
          enablePanDownToClose: bottomSheetConfig?.enablePanDownToClose ?? true,
        },
      );
    }
  }, [controlledOpen]);

  // Watch for sheet dismissal (e.g., swipe down, backdrop tap) and sync the
  // controlled open state
  useEffect(() => {
    if (useSheet && controlledOpen === true && !isVisible) {
      controlledOnOpenChange?.(false);
    }
  }, [useSheet, isVisible, controlledOpen, controlledOnOpenChange]);

  if (!useSheet && Platform.OS === "ios" && !Platform.isTV) {
    // @expo/ui's <Host> can't size to content, so an in-flow invisible copy of
    // the trigger sizes the wrapper while the Host overlays the real Menu.
    return (
      <View>
        <View pointerEvents='none' aria-hidden style={{ opacity: 0 }}>
          {trigger}
        </View>
        <Host style={[StyleSheet.absoluteFill, expoUIConfig?.hostStyle as any]}>
          <Menu label={trigger} modifiers={fixedOrder}>
            {groups.flatMap((group, groupIndex) => {
              // Check if this group has radio options
              const radioOptions = group.options.filter(
                (opt) => opt.type === "radio",
              ) as RadioOption[];
              const toggleOptions = group.options.filter(
                (opt) => opt.type === "toggle",
              ) as ToggleOption[];
              const actionOptions = group.options.filter(
                (opt) => opt.type === "action",
              ) as ActionOption[];

              const items = [];

              // Group radio options under a submenu ONLY if there's a title
              // Otherwise render as individual buttons
              if (radioOptions.length > 0) {
                if (group.title) {
                  // Use a nested Menu as a submenu for grouped options. This
                  // reads as "Title: Selected" and expands to the choices on
                  // tap, keeping the nested look while staying a dropdown.
                  // (Menu opens on a single tap and nests cleanly; ContextMenu
                  // would require a long-press and read as a context menu.)
                  const selectedOption = radioOptions.find(
                    (opt) => opt.selected,
                  );
                  const displayTitle = selectedOption
                    ? `${group.title}: ${selectedOption.label}`
                    : group.title;
                  items.push(
                    <Menu
                      key={`submenu-${groupIndex}`}
                      label={displayTitle}
                      modifiers={fixedOrder}
                    >
                      {radioOptions.map((option, optionIndex) => (
                        <Button
                          key={`radio-${groupIndex}-${optionIndex}`}
                          label={option.label}
                          systemImage={
                            option.selected ? "checkmark.circle.fill" : "circle"
                          }
                          modifiers={
                            option.disabled ? [disabled(true)] : undefined
                          }
                          onPress={() => {
                            option.onPress();
                            onOptionSelect?.(option.value);
                          }}
                        />
                      ))}
                    </Menu>,
                  );
                } else {
                  // Render radio options as direct buttons
                  radioOptions.forEach((option, optionIndex) => {
                    items.push(
                      <Button
                        key={`radio-${groupIndex}-${optionIndex}`}
                        label={option.label}
                        systemImage={
                          option.selected ? "checkmark.circle.fill" : "circle"
                        }
                        modifiers={
                          option.disabled ? [disabled(true)] : undefined
                        }
                        onPress={() => {
                          option.onPress();
                          onOptionSelect?.(option.value);
                        }}
                      />,
                    );
                  });
                }
              }

              // Add Buttons for toggle options
              toggleOptions.forEach((option, optionIndex) => {
                items.push(
                  <Button
                    key={`toggle-${groupIndex}-${optionIndex}`}
                    label={option.label}
                    systemImage={
                      option.value ? "checkmark.circle.fill" : "circle"
                    }
                    modifiers={option.disabled ? [disabled(true)] : undefined}
                    onPress={() => {
                      option.onToggle();
                      onOptionSelect?.(option.value);
                    }}
                  />,
                );
              });

              // Add Buttons for action options (no icon)
              actionOptions.forEach((option, optionIndex) => {
                items.push(
                  <Button
                    key={`action-${groupIndex}-${optionIndex}`}
                    label={option.label}
                    modifiers={option.disabled ? [disabled(true)] : undefined}
                    onPress={() => {
                      option.onPress();
                    }}
                  />,
                );
              });

              return items;
            })}
          </Menu>
        </Host>
      </View>
    );
  }

  // Sheet presentation (TV, or opted in): direct modal trigger
  const handlePress = () => {
    showModal(
      <BottomSheetContent
        title={title}
        groups={groups}
        accent={accent}
        onOptionSelect={onOptionSelect}
        onClose={hideModal}
      />,
      {
        // No snap points: sized to its options, so a two-entry dropdown opens
        // small and a long one stops at the shared ceiling.
        enablePanDownToClose: bottomSheetConfig?.enablePanDownToClose ?? true,
      },
    );
  };

  return (
    <TouchableOpacity onPress={handlePress} activeOpacity={0.7}>
      {trigger || <DropdownTrigger value={t("common.open_menu")} />}
    </TouchableOpacity>
  );
};

// Memoize to prevent unnecessary re-renders when parent re-renders
export const PlatformDropdown = React.memo(
  PlatformDropdownComponent,
  (prevProps, nextProps) => {
    // Custom comparison - only re-render if these props actually change
    return (
      prevProps.title === nextProps.title &&
      prevProps.open === nextProps.open &&
      prevProps.groups === nextProps.groups && // Reference equality (works because we memoize groups in caller)
      prevProps.accent === nextProps.accent &&
      prevProps.presentation === nextProps.presentation &&
      prevProps.trigger === nextProps.trigger // Reference equality
    );
  },
);
