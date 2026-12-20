import { memo, useCallback, useMemo, useState } from "react";
import { View } from "react-native";
import { Chip } from "@/components/common/Chip";
import { JellyseerrSearchSort } from "@/components/jellyseerr/JellyseerrIndexPage";
import { PlatformDropdown } from "@/components/PlatformDropdown";
import { NeonBoard } from "@/constants/Colors";
import { MediaType } from "@/utils/jellyseerr/server/constants/media";

export type DiscoverMediaFilter = MediaType.MOVIE | MediaType.TV | undefined;

interface DiscoverFiltersProps {
  /** Movies · Series chips; `undefined` shows both sections. */
  mediaFilter: DiscoverMediaFilter;
  setMediaFilter: (value: DiscoverMediaFilter) => void;
  /** Sort chip (a caret picker over the native menu). Hidden when false. */
  showSort?: boolean;
  jellyseerrOrderBy: JellyseerrSearchSort;
  setJellyseerrOrderBy: (value: JellyseerrSearchSort) => void;
  jellyseerrSortOrder: "asc" | "desc";
  setJellyseerrSortOrder: (value: "asc" | "desc") => void;
  t: (key: string) => string;
}

const sortOptions = Object.keys(JellyseerrSearchSort).filter((v) =>
  Number.isNaN(Number(v)),
);

const orderOptions = ["asc", "desc"] as const;
const ROW_STYLE = { flexDirection: "row", gap: 8 } as const;

/**
 * Requests filters as chips: Movies · Series toggle the section shown, and a
 * caret chip opens the sort menu (`PlatformDropdown` keeps its native menu).
 */
export const DiscoverFilters: React.FC<DiscoverFiltersProps> = memo(
  function DiscoverFilters({
    mediaFilter,
    setMediaFilter,
    showSort = false,
    jellyseerrOrderBy,
    setJellyseerrOrderBy,
    jellyseerrSortOrder,
    setJellyseerrSortOrder,
    t,
  }) {
    const [sortOpen, setSortOpen] = useState(false);

    const getSortGroups = useCallback(
      () => [
        {
          title: t("library.filters.sort_by"),
          options: sortOptions.map((item) => ({
            type: "radio" as const,
            label: t(`home.settings.plugins.jellyseerr.order_by.${item}`),
            value: item,
            selected:
              jellyseerrOrderBy === (item as unknown as JellyseerrSearchSort),
            onPress: () =>
              setJellyseerrOrderBy(item as unknown as JellyseerrSearchSort),
          })),
        },
        {
          title: t("library.filters.sort_order"),
          options: orderOptions.map((item) => ({
            type: "radio" as const,
            label: t(`library.filters.${item}`),
            value: item,
            selected: jellyseerrSortOrder === item,
            onPress: () => setJellyseerrSortOrder(item),
          })),
        },
      ],
      [
        jellyseerrOrderBy,
        jellyseerrSortOrder,
        setJellyseerrOrderBy,
        setJellyseerrSortOrder,
        t,
      ],
    );

    const sortTriggerLabel = t(
      `home.settings.plugins.jellyseerr.order_by.${jellyseerrOrderBy}`,
    );
    const sortTrigger = useMemo(
      () => <Chip label={sortTriggerLabel} caret />,
      [sortTriggerLabel],
    );

    const toggleMovies = useCallback(
      () =>
        setMediaFilter(
          mediaFilter === MediaType.MOVIE ? undefined : MediaType.MOVIE,
        ),
      [mediaFilter, setMediaFilter],
    );
    const toggleSeries = useCallback(
      () =>
        setMediaFilter(mediaFilter === MediaType.TV ? undefined : MediaType.TV),
      [mediaFilter, setMediaFilter],
    );

    return (
      <View style={ROW_STYLE}>
        <Chip
          label={t("search.movies")}
          selected={mediaFilter === MediaType.MOVIE}
          tone={NeonBoard.movie}
          accent={NeonBoard.movie}
          onPress={toggleMovies}
        />
        <Chip
          label={t("search.series")}
          selected={mediaFilter === MediaType.TV}
          tone={NeonBoard.show}
          accent={NeonBoard.show}
          onPress={toggleSeries}
        />
        {showSort ? (
          <PlatformDropdown
            getGroups={getSortGroups}
            title={t("library.filters.sort_by")}
            open={sortOpen}
            onOpenChange={setSortOpen}
            trigger={sortTrigger}
          />
        ) : null}
      </View>
    );
  },
);
