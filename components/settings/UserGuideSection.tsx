import * as WebBrowser from "expo-web-browser";
import { useTranslation } from "react-i18next";
import type { ViewProps } from "react-native";
import { ListGroup } from "@/components/list/ListGroup";
import { ListItem } from "@/components/list/ListItem";

/** The WeaselPlex phone user guide on the website (members sign in there). */
export const USER_GUIDE_URL = "https://theweasel.tv/weaselplex/guide/mobile/";

/**
 * Settings → Help: "Official user guide", first on the Settings page as on
 * WeaselPlex TV. STUB: the user-guide agent replaces the plain open below.
 */
export const UserGuideSection: React.FC<ViewProps> = (props) => {
  const { t } = useTranslation();
  return (
    <ListGroup title={t("home.settings.help.title")} {...props}>
      <ListItem
        icon='help-circle-outline'
        title={t("home.settings.help.user_guide")}
        showArrow
        onPress={() => WebBrowser.openBrowserAsync(USER_GUIDE_URL)}
      />
    </ListGroup>
  );
};
