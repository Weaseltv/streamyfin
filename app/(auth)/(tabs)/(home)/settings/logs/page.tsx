import { Ionicons } from "@expo/vector-icons";
import { File, Paths } from "expo-file-system";
import { requireOptionalNativeModule } from "expo-modules-core";
import { useNavigation } from "expo-router";
import type * as SharingType from "expo-sharing";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, Pressable, ScrollView, View } from "react-native";
import Collapsible from "react-native-collapsible";
import { toast } from "sonner-native";
import { Text } from "@/components/common/Text";
import { FilterSheetContent } from "@/components/filters/FilterSheetContent";
import { Loader } from "@/components/Loader";
import { ListGroup } from "@/components/list/ListGroup";
import { ListItem } from "@/components/list/ListItem";
import { DropdownTrigger } from "@/components/PlatformDropdown";
import {
  SettingsCard,
  SettingsDivider,
  SettingsNote,
  SettingsScrollPage,
  SettingsSectionLabel,
} from "@/components/settings/SettingsLook";
import { NeonBoard } from "@/constants/Colors";
import { useGlobalModal } from "@/providers/GlobalModalProvider";
import { LogLevel, useLog, writeErrorLog } from "@/utils/log";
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

// Conditionally import expo-sharing only on non-TV platforms
const Sharing = Platform.isTV
  ? null
  : (require("expo-sharing") as typeof SharingType);

const dayOf = (timestamp: Log["timestamp"]) =>
  new Date(timestamp).toLocaleDateString(undefined, {
    weekday: "short",
    month: "long",
    day: "numeric",
    year: "numeric",
  });

export default function Page() {
  const navigation = useNavigation();
  const { logs } = useLog();
  const { t } = useTranslation();
  useNavTimingStage("settings-logs", "page", "content", true);
  useNavTimingStage("settings-logs", "page", "full", logs !== undefined);
  const { showModal, hideModal } = useGlobalModal();

  const [loading, setLoading] = useState<boolean>(false);
  const [state, setState] = useState<Record<string, boolean>>({});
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

  // One section (date label + panel) per day, in the chosen order.
  const days = useMemo(() => {
    const groups: { day: string; logs: Log[] }[] = [];
    for (const log of filteredLogs ?? []) {
      const day = dayOf(log.timestamp);
      const last = groups[groups.length - 1];
      if (last?.day === day) last.logs.push(log);
      else groups.push({ day, logs: [log] });
    }
    return groups;
  }, [filteredLogs]);

  // Sharing it as txt while its formatted allows us to share it with many more applications
  const share = useCallback(async () => {
    if (!Sharing) return;

    const logsFile = new File(Paths.document, "logs.txt");

    setLoading(true);
    try {
      logsFile.write(JSON.stringify(filteredLogs));
      await Sharing.shareAsync(logsFile.uri, {
        mimeType: "text/plain",
        UTI: "public.plain-text",
      });
    } catch (e: any) {
      writeErrorLog("Something went wrong attempting to export", e);
    } finally {
      setLoading(false);
    }
  }, [filteredLogs, Sharing]);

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
    [logs, t],
  );

  // The Settings heading shows this at the right of the yellow back link:
  // a yellow share glyph and label on a 44pt target, no button box.
  useEffect(() => {
    if (Platform.isTV) return;

    navigation.setOptions({
      headerRight: () =>
        loading ? (
          <View
            style={{
              minWidth: 44,
              minHeight: 44,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Loader color={INK} />
          </View>
        ) : (
          <Pressable
            onPress={share}
            accessibilityRole='button'
            accessibilityLabel={t("home.settings.logs.export_logs")}
            hitSlop={8}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              minHeight: 44,
              minWidth: 44,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Ionicons name='share-outline' size={22} color={INK} />
            <Text variant='settingsBack' accent={INK} numberOfLines={1}>
              {t("home.settings.logs.export_logs")}
            </Text>
          </Pressable>
        ),
    });
  }, [share, loading, t]);

  // The same sheets the filter chips opened (FilterButton), from picker rows.
  const openOrderSheet = () =>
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
    );

  const openLevelsSheet = () =>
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
    );

  const levelsValue =
    levels.length === DEFAULT_LEVELS.length
      ? t("home.settings.logs.all_levels")
      : levels.length === 0
        ? t("home.settings.logs.no_levels")
        : DEFAULT_LEVELS.filter((level) => levels.includes(level)).join(", ");

  return (
    <SettingsScrollPage>
      <ListGroup title={t("home.settings.logs.filters")}>
        <ListItem title={t("library.filters.sort_order")}>
          <PickerValue
            value={t(`library.filters.${order}`)}
            label={t("library.filters.sort_order")}
            onPress={openOrderSheet}
          />
        </ListItem>
        <ListItem title={t("home.settings.logs.level")}>
          <PickerValue
            value={levelsValue}
            label={t("home.settings.logs.level")}
            onPress={openLevelsSheet}
          />
        </ListItem>
      </ListGroup>

      {days.map(({ day, logs: dayLogs }) => (
        <View key={day}>
          <SettingsSectionLabel title={day} />
          <SettingsCard>
            {dayLogs.map((log, index) => (
              <View key={`${log.timestamp}-${index}`}>
                {index > 0 ? <SettingsDivider /> : null}
                <LogRow
                  log={log}
                  expanded={!!state[log.timestamp]}
                  onToggle={() =>
                    setState((v) => ({
                      ...v,
                      [log.timestamp]: !v[log.timestamp],
                    }))
                  }
                  onCopy={() => copyLog(log)}
                  copyLabel={t("home.settings.logs.copy")}
                  moreLabel={t("home.settings.logs.click_for_more_info")}
                />
              </View>
            ))}
          </SettingsCard>
        </View>
      ))}
      {filteredLogs?.length === 0 && (
        <SettingsNote>{t("home.settings.logs.no_logs_available")}</SettingsNote>
      )}
    </SettingsScrollPage>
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
}> = ({ value, label, onPress }) => (
  <Pressable
    onPress={onPress}
    accessibilityRole='button'
    accessibilityLabel={`${label}: ${value}`}
    style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
  >
    <DropdownTrigger value={value} />
  </Pressable>
);

/**
 * One log entry inside a day's panel: level and time in grey (errors red,
 * warnings amber), the message in white. Entries with data expand to show it
 * in a dark code box with a yellow Copy action.
 */
const LogRow: React.FC<{
  log: Log;
  expanded: boolean;
  onToggle: () => void;
  onCopy: () => void;
  copyLabel: string;
  moreLabel: string;
}> = ({ log, expanded, onToggle, onCopy, copyLabel, moreLabel }) => (
  <View style={{ minHeight: 64, paddingVertical: 12, paddingHorizontal: 16 }}>
    <Pressable
      disabled={!log.data}
      onPress={onToggle}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          marginBottom: 4,
        }}
      >
        <Text
          variant='chip'
          style={{ color: LEVEL_COLORS[log.level] ?? NeonBoard.mid }}
        >
          {log.level}
        </Text>
        <Text variant='meta' muted>
          {new Date(log.timestamp).toLocaleTimeString()}
        </Text>
      </View>
      <Text variant='settingsDetail' style={{ color: NeonBoard.text }}>
        {log.message}
      </Text>
      {/* Keep the whole collapsed row tappable: the hint lives inside
          the toggle so tapping it expands too. */}
      {log.data && !expanded && (
        <Text variant='meta' muted style={{ marginTop: 4 }}>
          {moreLabel}
        </Text>
      )}
    </Pressable>

    {log.data && (
      <Collapsible collapsed={!expanded}>
        <View style={{ marginTop: 10, gap: 4 }}>
          <ScrollView
            style={{
              backgroundColor: NeonBoard.settingsStage,
              borderWidth: 1,
              borderColor: NeonBoard.settingsBorder,
              borderRadius: 10,
              padding: 10,
              maxHeight: 300,
            }}
            nestedScrollEnabled
          >
            {/* Only the raw payload is selectable (per request); the
                header/message stay tap-to-toggle. */}
            <Text
              selectable
              variant='caption'
              style={{ fontFamily: "monospace", color: NeonBoard.text }}
            >
              {JSON.stringify(log.data, null, 2)}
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
      </Collapsible>
    )}
  </View>
);
