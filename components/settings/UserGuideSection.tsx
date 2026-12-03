import * as WebBrowser from "expo-web-browser";
import { useAtomValue } from "jotai";
import { useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Platform, type ViewProps } from "react-native";
import { ListGroup } from "@/components/list/ListGroup";
import { ListItem } from "@/components/list/ListItem";
import { NeonBoard } from "@/constants/Colors";
import { apiAtom } from "@/providers/JellyfinProvider";
import { USER_GUIDE_URL, userGuideAddress } from "@/utils/userGuide";
import { APP_VERSION } from "@/utils/version";

export { USER_GUIDE_URL };

/**
 * Settings → Help: "Official user guide", first on the Settings page as on WeaselPlex TV. Opens the
 * phone guide in the in-app browser, signed in with the profile's own token when the website gives
 * a one-time link (utils/userGuide.ts), else at the guide's own address (the website asks for a
 * sign-in).
 */
export const UserGuideSection: React.FC<ViewProps> = (props) => {
  const { t } = useTranslation();
  const api = useAtomValue(apiAtom);
  const opening = useRef(false);

  const openGuide = useCallback(async () => {
    if (opening.current) return;
    opening.current = true;
    try {
      const address = await userGuideAddress(api?.accessToken, {
        fetch,
        clientHeader: `${Platform.OS}-phone/${APP_VERSION}`,
      });
      await WebBrowser.openBrowserAsync(address, {
        toolbarColor: NeonBoard.settingsStage,
        secondaryToolbarColor: NeonBoard.settingsStage,
        controlsColor: NeonBoard.settings,
      });
    } catch {
      // The browser couldn't open; nothing else to show.
    } finally {
      opening.current = false;
    }
  }, [api]);

  return (
    <ListGroup title={t("home.settings.help.title")} {...props}>
      <ListItem
        icon='help-circle-outline'
        title={t("home.settings.help.user_guide")}
        showArrow
        onPress={openGuide}
      />
    </ListGroup>
  );
};
