import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { FlashList } from "@shopify/flash-list";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { RefreshControl, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LoadingLine } from "@/components/common/LoadingLine";
import { PageHead } from "@/components/common/PageHead";
import { Text } from "@/components/common/Text";
import { LibraryItemCard } from "@/components/library/LibraryItemCard";
import { NeonBoard, sectionAccent } from "@/constants/Colors";
import { useLibrariesIdlePrefetch } from "@/hooks/useLibrariesIdlePrefetch";
import { useManualRefresh } from "@/hooks/useManualRefresh";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useSetPageAccent } from "@/utils/atoms/pageAccent";
import { useSetting } from "@/utils/atoms/settings";
import { useFocusNavTimingStage } from "@/utils/navTiming";
import { userViewsQuery } from "@/utils/query/userViews";

const ACCENT = sectionAccent("library");
const STAGE_STYLE = { flex: 1, backgroundColor: NeonBoard.stage } as const;
const HEADER_STYLE = { marginBottom: 4 } as const;
const EMPTY_STYLE = { padding: 24, alignItems: "center" } as const;
const keyExtractor = (item: BaseItemDto) => item.Id || "";

/** The Library hub: page head "WEASELPLEX · n libraries / LIBRARIES" and typed rows. */
export const Libraries: React.FC = () => {
  useSetPageAccent(ACCENT);
  const api = useAtomValue(apiAtom);
  const user = useAtomValue(userAtom);
  const queryClient = useQueryClient();
  const hiddenLibraries = useSetting("hiddenLibraries");
  const libraryOptions = useSetting("libraryOptions");

  const { t } = useTranslation();

  // Home's list of libraries, not a second copy under another name: it is
  // already loaded by the time this tab opens. The libraries themselves are
  // not fetched here; a library's page opens on its entry in this list.
  const { data, isLoading, refetch } = useQuery(userViewsQuery(api, user?.Id));

  const { refreshing, onRefresh } = useManualRefresh(() =>
    Promise.all([
      refetch({ throwOnError: true }),
      queryClient.invalidateQueries({
        queryKey: ["library-count", api?.basePath, user?.Id],
      }),
    ]),
  );

  const libraries = useMemo(
    () =>
      data
        ?.filter((l) => !hiddenLibraries?.includes(l.Id!))
        .filter((l) => l.CollectionType !== "books")
        .filter((l) => l.CollectionType !== "music") || [],
    [data, hiddenLibraries],
  );

  const insets = useSafeAreaInsets();
  const showStats = libraryOptions?.showStats !== false;
  const [loadedCountIds, setLoadedCountIds] = useState<Set<string>>(
    () => new Set(),
  );
  const prevUserIdRef = useRef(user?.Id);
  useEffect(() => {
    if (prevUserIdRef.current === user?.Id) return;
    prevUserIdRef.current = user?.Id;
    setLoadedCountIds(new Set());
  }, [user?.Id]);

  const handleCountLoaded = useCallback((id: string) => {
    setLoadedCountIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const visibleLoadedCount = useMemo(() => {
    let count = 0;
    for (const lib of libraries) {
      if (lib.Id && loadedCountIds.has(lib.Id)) count++;
    }
    return count;
  }, [libraries, loadedCountIds]);

  const expectedCounts = Math.min(libraries.length, 6);
  const librariesFull =
    libraries.length > 0 &&
    (!showStats || visibleLoadedCount >= expectedCounts);
  useFocusNavTimingStage("libraries", "tab", "content", libraries.length > 0);
  useFocusNavTimingStage("libraries", "tab", "full", librariesFull);
  useLibrariesIdlePrefetch({ libraries, librariesFull });

  const contentContainerStyle = useMemo(
    () => ({
      paddingBottom: 150,
      paddingLeft: insets.left,
      paddingRight: insets.right,
    }),
    [insets.left, insets.right],
  );

  const listHeader = useMemo(
    () => (
      <PageHead
        eyebrow={t("library.eyebrow", { count: libraries.length })}
        title={t("library.title")}
        accent={ACCENT}
        style={HEADER_STYLE}
      />
    ),
    [t, libraries.length],
  );

  const listEmpty = useMemo(
    () =>
      isLoading ? null : (
        <View style={EMPTY_STYLE}>
          <Text variant='body' muted>
            {t("library.no_libraries_found")}
          </Text>
        </View>
      ),
    [isLoading, t],
  );

  const renderItem = useCallback(
    ({ item }: { item: BaseItemDto }) => (
      <LibraryItemCard library={item} onCountLoaded={handleCountLoaded} />
    ),
    [handleCountLoaded],
  );

  return (
    <View style={STAGE_STYLE}>
      <LoadingLine accent={ACCENT} active={isLoading} />
      <FlashList
        contentContainerStyle={contentContainerStyle}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
        ListHeaderComponent={listHeader}
        ListEmptyComponent={listEmpty}
        data={libraries}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
      />
    </View>
  );
};
