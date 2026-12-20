import { Feather } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import type { TouchableOpacityProps } from "react-native";
import { Chip } from "@/components/common/Chip";
import { NeonBoard } from "@/constants/Colors";
import { useFilterReset } from "@/hooks/useFilterReset";

interface Props extends TouchableOpacityProps {
  libraryId: string;
  /** Controlled mode: bypasses global filter-atom subscriptions on mobile. */
  hasActiveFilters?: boolean;
  onReset?: () => void;
}

const ResetFiltersChip: React.FC<{
  hasActiveFilters: boolean;
  onReset: () => void;
  style?: TouchableOpacityProps["style"];
}> = ({ hasActiveFilters, onReset, style }) => {
  const { t } = useTranslation();

  if (!hasActiveFilters) {
    return null;
  }

  return (
    <Chip
      label={t("library.filters.reset")}
      icon={<Feather name='x' size={13} color={NeonBoard.text} />}
      onPress={onReset}
      style={style}
    />
  );
};

const AtomResetFiltersButton: React.FC<{
  libraryId: string;
  style?: TouchableOpacityProps["style"];
}> = ({ libraryId, style }) => {
  const { hasActiveFilters, resetAllFilters } = useFilterReset(libraryId);
  return (
    <ResetFiltersChip
      hasActiveFilters={hasActiveFilters}
      onReset={resetAllFilters}
      style={style}
    />
  );
};

/** The "Reset" chip, shown only while a filter or sort is active. */
export const ResetFiltersButton: React.FC<Props> = ({
  libraryId,
  hasActiveFilters,
  onReset,
  style,
}) => {
  if (onReset !== undefined) {
    return (
      <ResetFiltersChip
        hasActiveFilters={Boolean(hasActiveFilters)}
        onReset={onReset}
        style={style}
      />
    );
  }
  return <AtomResetFiltersButton libraryId={libraryId} style={style} />;
};
