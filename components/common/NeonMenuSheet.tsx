import { Feather } from "@expo/vector-icons";
import {
  BottomSheetFlatList,
  type BottomSheetFlatListMethods,
  BottomSheetScrollView,
  BottomSheetTextInput,
  SCROLLABLE_STATUS,
  type ScrollEventsHandlersHookType,
  useBottomSheetInternal,
  useScrollEventsHandlersDefault,
} from "@gorhom/bottom-sheet";
import { LinearGradient } from "expo-linear-gradient";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import {
  type LayoutChangeEvent,
  type NativeScrollEvent,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";
import { State } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  NEON_MENU_SHEET_SCREEN_SHARE,
  NeonSheetHead,
} from "@/components/common/NeonSheet";
import { Text } from "@/components/common/Text";
import { NeonBoard } from "@/constants/Colors";
import { Fonts, glow, MAX_FONT_SCALE, rgba } from "@/constants/neon";
import { useHaptic } from "@/hooks/useHaptic";
import { useAccent } from "@/utils/atoms/pageAccent";

/**
 * WeaselTV's selection menus on the phone (owner, 2026-12-10: every pop-up
 * selection menu should look and behave like the WeaselTV app's groups
 * menu). The sheet opens at the Log in on TV sheet's height, 72 % of the
 * screen, with the outlined title bar and the darker scrim. When its options
 * run past that height it gains a second, full-height stop under the status
 * bar, and scrolling the list slides it up there first, as iOS sheets do.
 * A menu whose options fit keeps the one height.
 *
 * Open one through `showModal(content, { menu: true })`: `GlobalModal`
 * supplies the heights, the scrim and `NeonMenuSheetContext`.
 */

/** Rows in a list menu: fixed, so the list can open at the chosen row. */
export const MENU_ROW_HEIGHT = 58;

/** Longer lists (groups, genres, tags) get a search field; short ones never do. */
export const MENU_SEARCH_THRESHOLD = 10;

/** Room under the outlined title bar before the first row (WeaselTV: 26 in all). */
const LIST_TOP = 14;
/** With a search field, the field brings the gap and the list adds a little. */
const LIST_TOP_UNDER_SEARCH = 4;

/**
 * A menu's two heights, in points from the bottom of the screen: where it
 * opens (the Log in on TV sheet's height) and where it stops when extended,
 * just under the status bar. `topInset` is the sheet's own top inset.
 */
export function useMenuSheetMetrics() {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const topInset = insets.top;
  const fullHeight = Math.max(0, Math.round(height - topInset));
  const openHeight = Math.min(
    fullHeight,
    Math.round(height * NEON_MENU_SHEET_SCREEN_SHARE),
  );
  return { topInset, openHeight, fullHeight };
}

type MenuSheetContextValue = {
  /** The options run past the opening height: add the full-height stop. */
  expand: () => void;
};

/** Provided by `GlobalModal` around menu content (`{ menu: true }`). */
export const NeonMenuSheetContext = createContext<MenuSheetContextValue | null>(
  null,
);

type MenuScrollContext = {
  initialContentOffsetY: number;
  shouldLockInitialPosition: boolean;
  dragging?: boolean;
  momentum?: boolean;
};

/**
 * The sheet's scroll handling, except that a scroll the app makes itself
 * while the sheet is below full height is kept. The library holds a list at
 * the top until its sheet is fully extended, which would undo the opening
 * scroll to the chosen row; a programmatic scroll (no finger on the list and
 * no fling running) instead becomes the position the list is held at.
 */
const useMenuScrollHandlers: ScrollEventsHandlersHookType = (
  scrollableRef,
  scrollableContentOffsetY,
) => {
  const defaults = useScrollEventsHandlersDefault(
    scrollableRef,
    scrollableContentOffsetY,
  );
  const { animatedScrollableStatus, animatedHandleGestureState } =
    useBottomSheetInternal();
  const {
    handleOnScroll: defaultOnScroll,
    handleOnBeginDrag: defaultOnBeginDrag,
    handleOnEndDrag: defaultOnEndDrag,
    handleOnMomentumEnd: defaultOnMomentumEnd,
  } = defaults;

  const handleOnScroll = useCallback(
    (event: NativeScrollEvent, context: MenuScrollContext) => {
      "worklet";
      if (
        animatedScrollableStatus.value === SCROLLABLE_STATUS.LOCKED &&
        !context.dragging &&
        !context.momentum &&
        animatedHandleGestureState.value !== State.ACTIVE
      ) {
        context.initialContentOffsetY = event.contentOffset.y;
        context.shouldLockInitialPosition = true;
        scrollableContentOffsetY.value = event.contentOffset.y;
        return;
      }
      defaultOnScroll?.(event, context as never);
    },
    [
      animatedScrollableStatus,
      animatedHandleGestureState,
      scrollableContentOffsetY,
      defaultOnScroll,
    ],
  );
  const handleOnBeginDrag = useCallback(
    (event: NativeScrollEvent, context: MenuScrollContext) => {
      "worklet";
      context.dragging = true;
      defaultOnBeginDrag?.(event, context as never);
    },
    [defaultOnBeginDrag],
  );
  const handleOnEndDrag = useCallback(
    (event: NativeScrollEvent, context: MenuScrollContext) => {
      "worklet";
      context.dragging = false;
      defaultOnEndDrag?.(event, context as never);
    },
    [defaultOnEndDrag],
  );
  const handleOnMomentumBegin = useCallback(
    (_event: NativeScrollEvent, context: MenuScrollContext) => {
      "worklet";
      context.momentum = true;
    },
    [],
  );
  const handleOnMomentumEnd = useCallback(
    (event: NativeScrollEvent, context: MenuScrollContext) => {
      "worklet";
      context.momentum = false;
      defaultOnMomentumEnd?.(event, context as never);
    },
    [defaultOnMomentumEnd],
  );

  return {
    handleOnScroll,
    handleOnBeginDrag,
    handleOnEndDrag,
    handleOnMomentumBegin,
    handleOnMomentumEnd,
  } as ReturnType<ScrollEventsHandlersHookType>;
};

interface RowProps {
  label: string;
  subtitle?: string | null;
  selected?: boolean;
  accent: string;
  onPress?: () => void;
  disabled?: boolean;
  /** Something at the right (a switch). */
  right?: ReactNode;
  /** List menus keep rows to one line so every row is the same height. */
  numberOfLines?: number;
  /** Exactly `MENU_ROW_HEIGHT` tall (list menus), rather than at least. */
  fixedHeight?: boolean;
}

/**
 * WeaselTV's menu row: the option in Exo 2 semibold, no rules between rows.
 * The chosen one is in the accent on a faint accent wash, with a glowing
 * 3pt bar at its left edge.
 */
export const NeonMenuRow: React.FC<RowProps> = ({
  label,
  subtitle,
  selected = false,
  accent,
  onPress,
  disabled = false,
  right,
  numberOfLines = 2,
  fixedHeight = false,
}) => (
  <TouchableOpacity
    onPress={onPress}
    disabled={disabled || !onPress}
    activeOpacity={0.7}
    accessibilityRole={onPress ? "button" : undefined}
    accessibilityState={{ selected, disabled }}
    style={{
      ...(fixedHeight
        ? { height: MENU_ROW_HEIGHT }
        : { minHeight: MENU_ROW_HEIGHT, paddingVertical: 8 }),
      paddingLeft: 24,
      paddingRight: 22,
      flexDirection: "row",
      alignItems: "center",
      opacity: disabled ? 0.5 : 1,
    }}
  >
    {selected ? (
      <>
        <LinearGradient
          pointerEvents='none'
          colors={[rgba(accent, 0.13), rgba(accent, 0.04)]}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
        <View
          pointerEvents='none'
          style={[
            {
              position: "absolute",
              left: 4,
              top: 6,
              bottom: 6,
              width: 3,
              borderRadius: 1.5,
              backgroundColor: accent,
            },
            glow(accent, 8, 0.9),
          ]}
        />
      </>
    ) : null}
    <View style={{ flex: 1, paddingRight: right ? 12 : 0 }}>
      <Text
        variant='menuOption'
        accent={selected ? accent : undefined}
        numberOfLines={numberOfLines}
      >
        {label}
      </Text>
      {subtitle ? (
        <Text variant='meta' muted numberOfLines={2} style={{ marginTop: 2 }}>
          {subtitle}
        </Text>
      ) : null}
    </View>
    {right}
  </TouchableOpacity>
);

/** A group's name above its rows, in the accent (the Settings heading). */
export const NeonMenuGroupLabel: React.FC<{
  title: string;
  accent: string;
  first?: boolean;
}> = ({ title, accent, first = false }) => (
  <View
    style={{
      paddingLeft: 24,
      paddingRight: 22,
      paddingTop: first ? 4 : 20,
      paddingBottom: 4,
    }}
  >
    <Text variant='settingsHeading' accent={accent} numberOfLines={1}>
      {title}
    </Text>
  </View>
);

/** WeaselTV's search field over a long list: the glass in the accent. */
const MenuSearchField: React.FC<{
  value: string;
  onChangeText: (text: string) => void;
  accent: string;
}> = ({ value, onChangeText, accent }) => {
  const { t } = useTranslation();
  return (
    <View
      style={{
        marginHorizontal: 16,
        marginTop: 20,
        marginBottom: 12,
        minHeight: 44,
        paddingHorizontal: 12,
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: NeonBoard.card2,
        borderWidth: 1,
        borderColor: NeonBoard.line2,
        borderRadius: 8,
      }}
    >
      <Feather name='search' size={18} color={accent} />
      <BottomSheetTextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={t("search.search")}
        placeholderTextColor={NeonBoard.low}
        selectionColor={accent}
        cursorColor={accent}
        autoCorrect={false}
        autoCapitalize='none'
        returnKeyType='search'
        clearButtonMode='while-editing'
        maxFontSizeMultiplier={MAX_FONT_SCALE}
        accessibilityLabel={t("search.search")}
        style={{
          flex: 1,
          marginLeft: 9,
          paddingVertical: 10,
          color: NeonBoard.text,
          fontFamily: Fonts.body,
          fontWeight: "500",
          fontSize: 17,
        }}
      />
    </View>
  );
};

/**
 * A menu of grouped options (the item page's Media options): the outlined
 * title bar over a scrolling body. It asks for the full-height stop when
 * the body runs past the opening height.
 */
export const NeonMenuSheet: React.FC<{
  title: string;
  accent?: string;
  onClose?: () => void;
  children: ReactNode;
}> = ({ title, accent: accentProp, onClose, children }) => {
  const accent = useAccent(accentProp);
  const insets = useSafeAreaInsets();
  const menu = useContext(NeonMenuSheetContext);
  const { openHeight } = useMenuSheetMetrics();
  const top = useRef<number | null>(null);
  const contentHeight = useRef(0);

  const checkOverflow = () => {
    if (top.current === null) return;
    if (contentHeight.current > openHeight - top.current + 0.5) menu?.expand();
  };

  return (
    <View style={{ flex: 1 }}>
      <NeonSheetHead outlined title={title} accent={accent} onClose={onClose} />
      <BottomSheetScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingTop: LIST_TOP,
          paddingBottom: Math.max(16, insets.bottom),
        }}
        onLayout={(event: LayoutChangeEvent) => {
          top.current = event.nativeEvent.layout.y;
          checkOverflow();
        }}
        onContentSizeChange={(_width: number, height: number) => {
          contentHeight.current = height;
          checkOverflow();
        }}
      >
        {children}
      </BottomSheetScrollView>
    </View>
  );
};

export type MenuOption<Value> = {
  value: Value;
  title: string;
};

interface ListMenuProps<Value> {
  title: string;
  options: MenuOption<Value>[];
  /** The chosen value, for a single choice compared with `===`. */
  selection?: Value | null;
  /** Instead of `selection`: whether an option is chosen. */
  isSelected?: (value: Value) => boolean;
  /**
   * A tap. A single choice applies it and the menu closes; with `multiple`
   * it toggles and the menu stays open.
   */
  onSelect: (value: Value) => void;
  multiple?: boolean;
  /** The calling page's colour; the page accent by default. */
  accent?: string;
  onClose: () => void;
}

/**
 * The one list menu: every pick-one-from-a-list sheet (seasons, groups,
 * filters, sort). WeaselTV's groups menu: outlined title bar in the page's
 * colour, a search field over more than ten options, then one row per
 * option. It opens with the chosen row in view.
 */
export function NeonListMenu<Value>({
  title,
  options,
  selection,
  isSelected: isSelectedProp,
  onSelect,
  multiple = false,
  accent: accentProp,
  onClose,
}: ListMenuProps<Value>) {
  const accent = useAccent(accentProp);
  const insets = useSafeAreaInsets();
  const haptic = useHaptic("selection");
  const menu = useContext(NeonMenuSheetContext);
  const { openHeight, fullHeight } = useMenuSheetMetrics();
  const listRef = useRef<BottomSheetFlatListMethods>(null);
  /** The opening scroll: not worked out yet, nothing to do, or waiting. */
  const placement = useRef<
    { offset: number; viewport: number } | null | undefined
  >(undefined);
  const [query, setQuery] = useState("");

  const isSelected = useCallback(
    (value: Value) =>
      isSelectedProp ? isSelectedProp(value) : value === selection,
    [isSelectedProp, selection],
  );

  const searchable = options.length > MENU_SEARCH_THRESHOLD;
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!searchable || !needle) return options;
    return options.filter((option) =>
      option.title.toLowerCase().includes(needle),
    );
  }, [options, query, searchable]);

  const listTop = searchable ? LIST_TOP_UNDER_SEARCH : LIST_TOP;
  const listBottom = Math.max(16, insets.bottom);

  // On the list's first layout: ask for the full-height stop if the options
  // run past the opening height, and work out where to open so the chosen
  // row shows, centred in what shows at that height when it is further down.
  // The scroll waits for a layout at the sheet's height: before the sheet
  // has measured itself the list can be as tall as its rows, and Android
  // would clamp the scroll to nothing.
  const onListLayout = (event: LayoutChangeEvent) => {
    const { y: top, height } = event.nativeEvent.layout;
    if (placement.current === undefined) {
      placement.current = null;
      const shown = openHeight - top;
      const content = listTop + options.length * MENU_ROW_HEIGHT + listBottom;
      const extendable = !!menu && content > shown + 0.5;
      if (extendable) menu.expand();

      const index = options.findIndex((option) => isSelected(option.value));
      const rowTop = listTop + index * MENU_ROW_HEIGHT;
      if (index >= 0 && rowTop + MENU_ROW_HEIGHT > shown) {
        const viewport = (extendable ? fullHeight : openHeight) - top;
        const maxOffset = Math.max(0, content - viewport);
        placement.current = {
          offset: Math.min(
            maxOffset,
            Math.max(0, rowTop - (shown - MENU_ROW_HEIGHT) / 2),
          ),
          viewport,
        };
      }
    }
    const pending = placement.current;
    if (pending && height <= pending.viewport + 1) {
      placement.current = null;
      listRef.current?.scrollToOffset({
        offset: pending.offset,
        animated: false,
      });
    }
  };

  const choose = (value: Value) => {
    haptic();
    onSelect(value);
    if (!multiple) onClose();
  };

  return (
    <View style={{ flex: 1 }}>
      <NeonSheetHead outlined title={title} accent={accent} onClose={onClose} />
      {searchable ? (
        <MenuSearchField
          value={query}
          onChangeText={(text) => {
            setQuery(text);
            listRef.current?.scrollToOffset({ offset: 0, animated: false });
          }}
          accent={accent}
        />
      ) : null}
      <BottomSheetFlatList
        ref={listRef}
        data={visible}
        extraData={isSelected}
        style={{ flex: 1 }}
        scrollEventsHandlersHook={useMenuScrollHandlers}
        keyExtractor={(option: MenuOption<Value>, index: number) =>
          `${index}-${option.title}`
        }
        getItemLayout={(_data: unknown, index: number) => ({
          length: MENU_ROW_HEIGHT,
          offset: listTop + MENU_ROW_HEIGHT * index,
          index,
        })}
        initialNumToRender={20}
        keyboardShouldPersistTaps='handled'
        keyboardDismissMode='on-drag'
        contentContainerStyle={{
          paddingTop: listTop,
          paddingBottom: listBottom,
        }}
        onLayout={onListLayout}
        renderItem={({ item }: { item: MenuOption<Value> }) => (
          <NeonMenuRow
            label={item.title}
            selected={isSelected(item.value)}
            accent={accent}
            numberOfLines={1}
            fixedHeight
            onPress={() => choose(item.value)}
          />
        )}
      />
    </View>
  );
}
