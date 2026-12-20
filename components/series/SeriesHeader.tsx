import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client";
import { memo, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { ItemSlate } from "@/components/item/ItemSlate";
import { NeonBoard, typeAccent } from "@/constants/Colors";
import { Sizes } from "@/constants/neon";
import { OverviewText } from "../OverviewText";

interface Props {
  item: BaseItemDto;
  /** Counts for the meta line. */
  seasons?: number;
  episodes?: number;
  /** In place of the show's name and description (a season's page). */
  title?: string;
  overview?: string;
}

const OVERVIEW_STYLE = {
  paddingHorizontal: Sizes.gutter,
  paddingTop: 12,
  paddingBottom: 6,
  borderBottomWidth: 0,
  borderBottomColor: NeonBoard.line,
} as const;

let gregorianYearFormatter: Intl.DateTimeFormat | null = null;
function formatGregorianYear(date: string): string {
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return "";
  if (!gregorianYearFormatter) {
    gregorianYearFormatter = new Intl.DateTimeFormat("sv-SE", {
      calendar: "gregory",
      year: "numeric",
    });
  }
  return gregorianYearFormatter.format(parsed).trim();
}

/** Series slate in yellow: eyebrow "SERIES · GENRE", title, year · seasons · episodes · rating · score. */
export const SeriesHeader = memo(function SeriesHeader({
  item,
  seasons,
  episodes,
  title,
  overview,
}: Props) {
  const { t } = useTranslation();
  const startYear = useMemo(() => {
    if (item?.StartDate) {
      return formatGregorianYear(item.StartDate);
    }
    return item.ProductionYear?.toString().trim();
  }, [item?.StartDate, item.ProductionYear]);

  const endYear = useMemo(() => {
    if (item.EndDate) {
      return formatGregorianYear(item.EndDate);
    }
    return "";
  }, [item.EndDate]);

  const yearString = useMemo(() => {
    if (startYear && endYear) {
      if (startYear === endYear) return startYear;
      return `${startYear} – ${endYear}`;
    }
    return startYear || endYear || "";
  }, [startYear, endYear]);

  const slateItem = useMemo(
    () => ({ ...item, ProductionYear: undefined, RunTimeTicks: undefined }),
    [item],
  );

  const extraMeta = useMemo(
    () => [
      yearString,
      seasons ? t("item.seasons_count", { count: seasons }) : null,
      episodes ? t("item.episodes_count", { count: episodes }) : null,
    ],
    [yearString, seasons, episodes, t],
  );

  return (
    <View>
      <ItemSlate item={slateItem} title={title} extraMeta={extraMeta} />
      <OverviewText
        text={overview ?? item?.Overview}
        accent={typeAccent(item)}
        style={OVERVIEW_STYLE}
      />
    </View>
  );
});
