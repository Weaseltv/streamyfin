import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Platform, View, type ViewProps } from "react-native";
import { APP_LANGUAGES } from "@/i18n";
import { useSetting, useUpdateSettings } from "@/utils/atoms/settings";
import { ListGroup } from "../list/ListGroup";
import { ListItem } from "../list/ListItem";
import { PlatformDropdown } from "../PlatformDropdown";

interface Props extends ViewProps {}

export const AppLanguageSelector: React.FC<Props> = () => {
  const isTv = Platform.isTV;
  const preferedLanguage = useSetting("preferedLanguage");
  const updateSettings = useUpdateSettings();
  const { t } = useTranslation();

  const getOptionGroups = useCallback(
    () => [
      {
        options: [
          {
            type: "radio" as const,
            label: t("home.settings.languages.system"),
            value: "system",
            selected: !preferedLanguage,
            onPress: () => updateSettings({ preferedLanguage: undefined }),
          },
          ...APP_LANGUAGES.map((lang) => ({
            type: "radio" as const,
            label: lang.label,
            value: lang.value,
            selected: lang.value === preferedLanguage,
            onPress: () => updateSettings({ preferedLanguage: lang.value }),
          })),
        ],
      },
    ],
    [preferedLanguage, t, updateSettings],
  );

  if (isTv) return null;

  const currentLabel =
    APP_LANGUAGES.find((l) => l.value === preferedLanguage)?.label ||
    t("home.settings.languages.system");

  return (
    <View>
      <ListGroup title={t("home.settings.languages.title")}>
        <ListItem
          stackControlOnCompact
          title={t("home.settings.languages.app_language")}
        >
          <PlatformDropdown
            getGroups={getOptionGroups}
            triggerLabel={currentLabel}
            title={t("home.settings.languages.title")}
          />
        </ListItem>
      </ListGroup>
    </View>
  );
};
