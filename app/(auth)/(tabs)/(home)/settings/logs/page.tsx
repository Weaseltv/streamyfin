import { Feather, Ionicons } from "@expo/vector-icons";
import { FlashList } from "@shopify/flash-list";
import { File, Paths } from "expo-file-system";
import { requireOptionalNativeModule } from "expo-modules-core";
import type * as SharingType from "expo-sharing";
import { memo, useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { toast } from "sonner-native";
import { Text } from "@/components/common/Text";
import { FilterSheetContent } from "@/components/filters/FilterSheetContent";
import { Loader } from "@/components/Loader";
import {
  SETTINGS_PAGE_PADDING,
  SETTINGS_PANEL_RADIUS,
  SettingsCard,
  SettingsDivider,
  SettingsNote,
  SettingsSectionLabel,
} from "@/components/settings/SettingsLook";
import { NeonBoard } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import { useGlobalModalActions } from "@/providers/GlobalModalProvider";
import { useSetPageAccent } from "@/utils/atoms/pageAccent";
import { useStackHeaderRight } from "@/utils/customHeaderSlot";
import { type LogLevel, useLog, writeErrorLog } from "@/utils/log";
import { useNavTimingStage } from "@/utils/navTiming";

const INK = NeonBoard.settings;

// Level and time are grey like every Settings detail; errors and warnings
// keep their colour so they stand out in a long list.
const LEVEL_COLORS: Record<LogLevel, string> = {
  INFO: NeonBoard.mid,
  ERROR: NeonBoard.red,
  DEBUG: NeonBoard.mid,
  WARN: NeonBoard.warn,
};

const DEFAULT_LEVELS: LogLevel[] = ["INFO", "ERROR", "DEBUG", "WARN"];
const ORDERS: ("asc" | "desc")[] = ["asc", "desc"];

type Log = NonNullable<ReturnType<typeof useLog>["logs"]>[number];

type FlatLogRow =
  | { kind: "day"; key: string; day: string }
  | {
      kind: "log";
      key: string;
      log: Log;
      isFirst: boolean;
      isLast: boolean;
    };

type LogDateFormatters = {
  locale: string | undefined;
  dayFmt: Intl.DateTimeFormat | null;
  dayCache: Map<number, string>;
};

let cachedFormatters: LogDateFormatters | null = null;

function getLogDateFormatters(locale: string | undefined): LogDateFormatters {
  if (cachedFormatters && cachedFormatters.locale === locale) {
    return cachedFormatters;
  }
  cachedFormatters = {
    locale,
    dayFmt: null,
    dayCache: new Map(),
  };
  return cachedFormatters;
}

const dayOf = (timestamp: Log["timestamp"], formatters: LogDateFormatters) => {
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return String(timestamp);
  const key = d.getFullYear() * 10000 + d.getMonth() * 100 + d.getDate();
  let label = formatters.dayCache.get(key);
  if (label === undefined) {
    if (!formatters.dayFmt) {
      const options: Intl.DateTimeFormatOptions = {
        weekday: "short",
        month: "long",
        day: "numeric",
        year: "numeric",
      };
      try {
        formatters.dayFmt = new Intl.DateTimeFormat(formatters.locale, options);
      } catch {
        formatters.dayFmt = new Intl.DateTimeFormat(undefined, options);
      }
    }
    label = formatters.dayFmt.format(d);
    formatters.dayCache.set(key, label);
  }
  return label;
};

/** Fast local HH:MM:SS formatter avoiding Hermes ICU cold-init on Frame 1. */
function formatLocalTime(timestamp: Log["timestamp"]): string {
  const d = new Date(timestamp);
  if (Number.isNaN(d.getTime())) return String(timestamp);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

const EXPORT_LOADER_STYLE = {
  minWidth: 44,
  minHeight: 44,
  alignItems: "center" as const,
  justifyContent: "center" as const,
};

const exportButtonStyle = ({ pressed }: { pressed: boolean }) => ({
  flexDirection: "row" as const,
  alignItems: "center" as const,
  gap: 6,
  minHeight: 44,
  minWidth: 44,
  opacity: pressed ? 0.6 : 1,
});

const STAGE_STYLE = { flex: 1, backgroundColor: NeonBoard.settingsStage };
const FILTER_ROW_STYLE = {
  minHeight: 64,
  paddingVertical: 12,
  paddingLeft: 16,
  paddingRight: Sizes.gutter,
  flexDirection: "row" as const,
  alignItems: "center" as const,
  justifyContent: "space-between" as const,
};
const PICKER_INNER_STYLE = {
  flexDirection: "row" as const,
  alignItems: "center" as const,
  gap: 8,
  minHeight: 44,
};
const PICKER_TEXT_STYLE = { flexShrink: 1, textAlign: "right" as const };
const LOG_ROW_STYLE = {
  minHeight: 64,
  paddingVertical: 12,
  paddingHorizontal: 16,
};
const LOG_META_ROW_STYLE = {
  flexDirection: "row" as const,
  alignItems: "center" as const,
  justifyContent: "space-between" as const,
  gap: 12,
  marginBottom: 4,
};
const LOG_MESSAGE_STYLE = { color: NeonBoard.text };
const LOG_MORE_STYLE = { marginTop: 4 };
const EXPANDED_CONTAINER_STYLE = { marginTop: 10, gap: 4 };
const EXPANDED_SCROLL_STYLE = {
  backgroundColor: NeonBoard.settingsStage,
  borderWidth: 1,
  borderColor: NeonBoard.settingsBorder,
  borderRadius: 10,
  padding: 10,
  maxHeight: 300,
};
const EXPANDED_CODE_STYLE = {
  fontFamily: "monospace",
  color: NeonBoard.text,
};
const CARD_ROW_BASE_STYLE = {
  backgroundColor: NeonBoard.settingsPanel,
  borderLeftWidth: 1,
  borderRightWidth: 1,
  borderColor: NeonBoard.settingsBorder,
  overflow: "hidden" as const,
};
const CARD_ROW_FIRST_STYLE = {
  borderTopWidth: 1,
  borderTopLeftRadius: SETTINGS_PANEL_RADIUS,
  borderTopRightRadius: SETTINGS_PANEL_RADIUS,
};
const CARD_ROW_LAST_STYLE = {
  borderBottomWidth: 1,
  borderBottomLeftRadius: SETTINGS_PANEL_RADIUS,
  borderBottomRightRadius: SETTINGS_PANEL_RADIUS,
};

const keyExtractor = (item: FlatLogRow) => item.key;
const getItemType = (item: FlatLogRow) => item.kind;

export default function Page() {
  const insets = useSafeAreaInsets();
  const { logs } = useLog();
  const { t, i18n } = useTranslation();
  const formatters = getLogDateFormatters(i18n.language || undefined);
  useSetPageAccent(INK);
  useNavTimingStage("settings-logs", "page", "content", true);
  useNavTimingStage("settings-logs", "page", "full", logs !== undefined);
  const { showModal, hideModal } = useGlobalModalActions();

  const [loading, setLoading] = useState<boolean>(false);
  const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});
  const [order, setOrder] = useState<"asc" | "desc">("desc");
  const [levels, setLevels] = useState<LogLevel[]>(DEFAULT_LEVELS);

  const filteredLogs = useMemo(
    () =>
      logs
        ?.filter((log) => levels.includes(log.level))
        ?.[
          // Already in asc order as they are recorded. just reverse for desc
          order === "desc" ? "reverse" : "concat"
        ]?.(),
    [logs, order, levels],
  );

  const filteredLogsRef = useRef(filteredLogs);
  filteredLogsRef.current = filteredLogs;

  // Flatten day sections + log rows once in useMemo; time labels are formatted
  // lazily inside mounted LogRow cells instead of upfront for every entry.
  const rows = useMemo<FlatLogRow[]>(() => {
    if (!filteredLogs?.length) return [];
    const groups: { day: string; logs: Log[] }[] = [];
    for (const log of filteredLogs) {
      const day = dayOf(log.timestamp, formatters);
      const last = groups[groups.length - 1];
      if (last?.day === day) last.logs.push(log);
      else groups.push({ day, logs: [log] });
    }
    const flat: FlatLogRow[] = [];
    for (const { day, logs: dayLogs } of groups) {
      flat.push({ kind: "day", key: `day-${day}`, day });
      for (let index = 0; index < dayLogs.length; index++) {
        const log = dayLogs[index];
        flat.push({
          kind: "log",
          key: `log-${log.timestamp}-${index}`,
          log,
          isFirst: index === 0,
          isLast: index === dayLogs.length - 1,
        });
      }
    }
    return flat;
  }, [filteredLogs, formatters]);

  // Sharing it as txt while its formatted allows us to share it with many more applications
  const share = useCallback(async () => {
    if (Platform.isTV) return;
    const Sharing = require("expo-sharing") as typeof SharingType;

    const logsFile = new File(Paths.document, "logs.txt");

    setLoading(true);
    try {
      logsFile.write(JSON.stringify(filteredLogsRef.current));
      await Sharing.shareAsync(logsFile.uri, {
        mimeType: "text/plain",
        UTI: "public.plain-text",
      });
    } catch (e: any) {
      writeErrorLog("Something went wrong attempting to export", e);
    } finally {
      setLoading(false);
    }
  }, []);

  const copyLog = useCallback(
    async (log: Log) => {
      // Skip on builds that don't ship the expo-clipboard native module
      // (probe returns null instead of throwing); same guard as Quick Connect.
      if (!requireOptionalNativeModule("ExpoClipboard")) return;
      const Clipboard = await import("expo-clipboard");
      const text = [
        `[${log.level}] ${new Date(log.timestamp).toLocaleString()}`,
        log.message,
        log.data ? JSON.stringify(log.data, null, 2) : null,
      ]
        .filter(Boolean)
        .join("\n");
      await Clipboard.setStringAsync(text);
      toast.success(t("home.settings.logs.copied"));
    },
    [t],
  );

  const toggleLog = useCallback((timestamp: Log["timestamp"]) => {
    setExpandedMap((prev) => ({
      ...prev,
      [timestamp]: !prev[timestamp],
    }));
  }, []);

  // The Settings heading shows this at the right of the yellow back link:
  // a yellow share glyph and label on a 44pt target, no button box.
  useStackHeaderRight(
    Platform.isTV
      ? undefined
      : () =>
          loading ? (
            <View style={EXPORT_LOADER_STYLE}>
              <Loader color={INK} />
            </View>
          ) : (
            <Pressable
              onPress={share}
              accessibilityRole='button'
              accessibilityLabel={t("home.settings.logs.export_logs")}
              hitSlop={8}
              style={exportButtonStyle}
            >
              <Ionicons name='share-outline' size={22} color={INK} />
              <Text variant='settingsBack' accent={INK} numberOfLines={1}>
                {t("home.settings.logs.export_logs")}
              </Text>
            </Pressable>
          ),
    [share, loading, t],
    { customHeader: true },
  );

  // The same sheets the filter chips opened (FilterButton), from picker rows.
  const openOrderSheet = useCallback(
    () =>
      showModal(
        <FilterSheetContent<"asc" | "desc">
          title={t("library.filters.sort_order")}
          data={ORDERS}
          initialValues={[order]}
          set={(values) => setOrder(values[0])}
          renderItemLabel={(o) => t(`library.filters.${o}`)}
          onClose={hideModal}
        />,
        { menu: true },
      ),
    [showModal, hideModal, order, t],
  );

  const openLevelsSheet = useCallback(
    () =>
      showModal(
        <FilterSheetContent<LogLevel>
          title={t("home.settings.logs.level")}
          data={DEFAULT_LEVELS}
          initialValues={levels}
          set={setLevels}
          renderItemLabel={(level) => level}
          multiple
          onClose={hideModal}
        />,
        { menu: true },
      ),
    [showModal, hideModal, levels, t],
  );

  const levelsValue =
    levels.length === DEFAULT_LEVELS.length
      ? t("home.settings.logs.all_levels")
      : levels.length === 0
        ? t("home.settings.logs.no_levels")
        : DEFAULT_LEVELS.filter((level) => levels.includes(level)).join(", ");

  const copyLabel = t("home.settings.logs.copy");
  const moreLabel = t("home.settings.logs.click_for_more_info");

  const listHeader = useMemo(
    () => (
      <View>
        <SettingsSectionLabel title={t("home.settings.logs.filters")} />
        <SettingsCard>
          <View style={FILTER_ROW_STYLE}>
            <Text variant='settingsLabel' style={LOG_MESSAGE_STYLE}>
              {t("library.filters.sort_order")}
            </Text>
            <PickerValue
              value={t(`library.filters.${order}`)}
              label={t("library.filters.sort_order")}
              onPress={openOrderSheet}
            />
          </View>
          <SettingsDivider />
          <View style={FILTER_ROW_STYLE}>
            <Text variant='settingsLabel' style={LOG_MESSAGE_STYLE}>
              {t("home.settings.logs.level")}
            </Text>
            <PickerValue
              value={levelsValue}
              label={t("home.settings.logs.level")}
              onPress={openLevelsSheet}
            />
          </View>
        </SettingsCard>
      </View>
    ),
    [t, order, openOrderSheet, levelsValue, openLevelsSheet],
  );

  const emptyComponent = useMemo(
    () =>
      filteredLogs?.length === 0 ? (
        <SettingsNote>{t("home.settings.logs.no_logs_available")}</SettingsNote>
      ) : null,
    [filteredLogs?.length, t],
  );

  const contentContainerStyle = useMemo(
    () => ({
      paddingLeft: insets.left + SETTINGS_PAGE_PADDING,
      paddingRight: insets.right + SETTINGS_PAGE_PADDING,
      paddingBottom: insets.bottom + 36,
    }),
    [insets.left, insets.right, insets.bottom],
  );

  const renderItem = useCallback(
    ({ item }: { item: FlatLogRow }) => {
      if (item.kind === "day") {
        return <SettingsSectionLabel title={item.day} />;
      }
      return (
        <View
          style={[
            CARD_ROW_BASE_STYLE,
            item.isFirst && CARD_ROW_FIRST_STYLE,
            item.isLast && CARD_ROW_LAST_STYLE,
          ]}
        >
          {!item.isFirst ? <SettingsDivider /> : null}
          <LogRow
            log={item.log}
            expanded={!!expandedMap[item.log.timestamp]}
            onToggle={toggleLog}
            onCopy={copyLog}
            copyLabel={copyLabel}
            moreLabel={moreLabel}
          />
        </View>
      );
    },
    [expandedMap, toggleLog, copyLog, copyLabel, moreLabel],
  );

  return (
    <View style={STAGE_STYLE}>
      <FlashList
        data={rows}
        extraData={expandedMap}
        keyExtractor={keyExtractor}
        getItemType={getItemType}
        contentInsetAdjustmentBehavior='automatic'
        contentContainerStyle={contentContainerStyle}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={emptyComponent}
        renderItem={renderItem}
      />
    </View>
  );
}

/**
 * The picker value of a filter row (bold yellow + chevron), tappable on its
 * own like a `PlatformDropdown` trigger, so the row never takes the yellow
 * press fill that would hide the yellow value.
 */
const PickerValue: React.FC<{
  value: string;
  label: string;
  onPress: () => void;
}> = memo(function PickerValue({ value, label, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole='button'
      accessibilityLabel={`${label}: ${value}`}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <View style={PICKER_INNER_STYLE}>
        <Text
          variant='settingsValue'
          accent={INK}
          numberOfLines={2}
          style={PICKER_TEXT_STYLE}
        >
          {value}
        </Text>
        <Feather name='chevron-down' size={20} color={INK} />
      </View>
    </Pressable>
  );
});

const ExpandedLogPayload: React.FC<{
  data: Log["data"];
  onCopy: () => void;
  copyLabel: string;
}> = memo(function ExpandedLogPayload({ data, onCopy, copyLabel }) {
  const formatted = useMemo(() => JSON.stringify(data, null, 2), [data]);
  return (
    <View style={EXPANDED_CONTAINER_STYLE}>
      <ScrollView style={EXPANDED_SCROLL_STYLE} nestedScrollEnabled>
        {/* Only the raw payload is selectable (per request); the
            header/message stay tap-to-toggle. */}
        <Text selectable variant='caption' style={EXPANDED_CODE_STYLE}>
          {formatted}
        </Text>
      </ScrollView>
      {!Platform.isTV && (
        <Pressable
          onPress={onCopy}
          accessibilityRole='button'
          accessibilityLabel={copyLabel}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            alignSelf: "flex-end",
            gap: 6,
            minHeight: 44,
            paddingHorizontal: 4,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Ionicons name='copy-outline' size={18} color={INK} />
          <Text variant='settingsValue' accent={INK}>
            {copyLabel}
          </Text>
        </Pressable>
      )}
    </View>
  );
});

/**
 * One log entry inside a day's panel: level and time in grey (errors red,
 * warnings amber), the message in white. Entries with data expand to show it
 * in a dark code box with a yellow Copy action.
 */
const LogRow: React.FC<{
  log: Log;
  expanded: boolean;
  onToggle: (timestamp: Log["timestamp"]) => void;
  onCopy: (log: Log) => void;
  copyLabel: string;
  moreLabel: string;
}> = memo(function LogRow({
  log,
  expanded,
  onToggle,
  onCopy,
  copyLabel,
  moreLabel,
}) {
  const timeLabel = useMemo(
    () => formatLocalTime(log.timestamp),
    [log.timestamp],
  );
  const handlePress = useCallback(
    () => onToggle(log.timestamp),
    [onToggle, log.timestamp],
  );
  const handleCopy = useCallback(() => onCopy(log), [onCopy, log]);

  return (
    <View style={LOG_ROW_STYLE}>
      <Pressable
        disabled={!log.data}
        onPress={handlePress}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <View style={LOG_META_ROW_STYLE}>
          <Text
            variant='chip'
            style={{ color: LEVEL_COLORS[log.level] ?? NeonBoard.mid }}
          >
            {log.level}
          </Text>
          <Text variant='meta' muted>
            {timeLabel}
          </Text>
        </View>
        <Text variant='settingsDetail' style={LOG_MESSAGE_STYLE}>
          {log.message}
        </Text>
        {/* Keep the whole collapsed row tappable: the hint lives inside
            the toggle so tapping it expands too. */}
        {log.data && !expanded && (
          <Text variant='meta' muted style={LOG_MORE_STYLE}>
            {moreLabel}
          </Text>
        )}
      </Pressable>

      {/* Mount and stringify JSON payload ONLY while expanded. */}
      {log.data && expanded ? (
        <ExpandedLogPayload
          data={log.data}
          onCopy={handleCopy}
          copyLabel={copyLabel}
        />
      ) : null}
    </View>
  );
});
