import React from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { TVFilterButton } from "@/components/tv/TVFilterButton";

type SearchType = "Library" | "Discover";

export interface TVSearchTabBadgesProps {
  searchType: SearchType;
  setSearchType: (type: SearchType) => void;
  showDiscover: boolean;
}

export const TVSearchTabBadges: React.FC<TVSearchTabBadgesProps> = ({
  searchType,
  setSearchType,
  showDiscover,
}) => {
  const { t } = useTranslation();

  if (!showDiscover) {
    return null;
  }

  return (
    <View
      style={{
        flexDirection: "row",
        gap: 16,
        marginTop: 16,
        marginBottom: 24,
      }}
    >
      <TVFilterButton
        label=''
        value={t("search.library")}
        hasActiveFilter={searchType === "Library"}
        onPress={() => setSearchType("Library")}
      />
      <TVFilterButton
        label=''
        value={t("search.discover")}
        hasActiveFilter={searchType === "Discover"}
        onPress={() => setSearchType("Discover")}
      />
    </View>
  );
};
