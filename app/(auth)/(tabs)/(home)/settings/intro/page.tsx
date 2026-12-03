import { useTranslation } from "react-i18next";
import { ListGroup } from "@/components/list/ListGroup";
import { ListItem } from "@/components/list/ListItem";
import { SettingsScrollPage } from "@/components/settings/SettingsLook";
import { useIntroSheet } from "@/providers/IntroSheetProvider";
import { storage } from "@/utils/mmkv";

export default function IntroPage() {
  const { showIntro } = useIntroSheet();
  const { t } = useTranslation();

  return (
    <SettingsScrollPage>
      <ListGroup title={t("home.settings.intro.title")}>
        <ListItem
          onPress={() => {
            showIntro();
          }}
          title={t("home.settings.intro.show_intro")}
          icon='play-circle-outline'
          showArrow
        />
        <ListItem
          textColor='red'
          onPress={() => {
            storage.set("hasShownIntro", false);
          }}
          title={t("home.settings.intro.reset_intro")}
          icon='refresh-outline'
        />
      </ListGroup>
    </SettingsScrollPage>
  );
}
