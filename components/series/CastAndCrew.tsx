import type {
  BaseItemDto,
  BaseItemPerson,
} from "@jellyfin/sdk/lib/generated-client/models";
import { onlineManager, useQueryClient } from "@tanstack/react-query";
import { useAtomValue, useStore } from "jotai";
import type React from "react";
import { memo, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  Dimensions,
  Platform,
  TouchableOpacity,
  View,
  type ViewProps,
} from "react-native";
import { Image, prefetchServerImage } from "@/components/common/ServerImage";
import { NeonBoard, typeAccent } from "@/constants/Colors";
import useRouter from "@/hooks/useAppRouter";
import { useItemNavigationOrigin } from "@/providers/ItemNavigationProvider";
import { apiAtom, userAtom } from "@/providers/JellyfinProvider";
import { useOfflineMode } from "@/providers/OfflineModeProvider";
import {
  BACKDROP_QUALITY,
  ImageWidths,
  imageWidthFor,
} from "@/utils/imageSizes";
import { getPrimaryImageUrl } from "@/utils/jellyfin/image/getPrimaryImageUrl";
import { markNavStart } from "@/utils/navTiming";
import { prefetchItemRoute } from "@/utils/prefetchItemRoute";
import { isPhoneKid } from "@/utils/profiles/phoneProfiles";
import { holdTappedPerson } from "@/utils/tappedCard";
import { HorizontalScroll } from "../common/HorizontalScroll";
import { SectionHeader } from "../common/SectionHeader";
import { Text } from "../common/Text";

interface Props extends ViewProps {
  item?: BaseItemDto | null;
  loading?: boolean;
}

const AVATAR = 56;
const ANDROID_DECODE_FORMAT =
  Platform.OS === "android" ? ("rgb" as const) : undefined;

const AVATAR_TOUCH_STYLE = { width: 84, alignItems: "center" as const };
const AVATAR_CIRCLE_STYLE = {
  width: AVATAR,
  height: AVATAR,
  borderRadius: AVATAR / 2,
  overflow: "hidden" as const,
  backgroundColor: NeonBoard.card2,
  borderWidth: 1,
  borderColor: NeonBoard.line2,
  alignItems: "center" as const,
  justifyContent: "center" as const,
};
const AVATAR_IMAGE_STYLE = { width: AVATAR, height: AVATAR };
const AVATAR_NAME_STYLE = {
  marginTop: 6,
  fontSize: 12,
  textAlign: "center" as const,
};
const AVATAR_ROLE_STYLE = {
  color: NeonBoard.low,
  fontSize: 10,
  textAlign: "center" as const,
};

const keyExtractor = (person: BaseItemPerson) => person.Id?.toString() || "";

const initials = (name?: string | null) =>
  (name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");

/** A person: the one round thing in the design, 56 across. */
export const PersonAvatar: React.FC<{
  person: BaseItemPerson;
  onPress?: () => void;
  onPressIn?: () => void;
}> = memo(function PersonAvatar({ person, onPress, onPressIn }) {
  const api = useAtomValue(apiAtom);
  const url = useMemo(
    () =>
      getPrimaryImageUrl({
        api,
        item: person,
        width: ImageWidths.avatar,
      }),
    [api, person],
  );
  const source = useMemo(() => (url ? { uri: url } : undefined), [url]);
  return (
    <TouchableOpacity
      accessibilityRole='button'
      accessibilityLabel={person.Name ?? undefined}
      onPress={onPress}
      onPressIn={onPressIn}
      style={AVATAR_TOUCH_STYLE}
    >
      <View style={AVATAR_CIRCLE_STYLE}>
        {source ? (
          <Image
            recyclingKey={person.Id}
            id={person.Id ?? undefined}
            source={source}
            decodeFormat={ANDROID_DECODE_FORMAT}
            style={AVATAR_IMAGE_STYLE}
            contentFit='cover'
            transition={0}
          />
        ) : (
          <Text variant='tally' muted>
            {initials(person.Name)}
          </Text>
        )}
      </View>
      <Text variant='cardTitle' numberOfLines={1} style={AVATAR_NAME_STYLE}>
        {person.Name}
      </Text>
      <Text variant='caption' numberOfLines={1} style={AVATAR_ROLE_STYLE}>
        {person.Role}
      </Text>
    </TouchableOpacity>
  );
});

export const CastAndCrew: React.FC<Props> = ({ item, loading, ...props }) => {
  const { t } = useTranslation();
  const router = useRouter();
  const queryClient = useQueryClient();
  const isOffline = useOfflineMode();
  const store = useStore();
  const from = useItemNavigationOrigin();
  const accent = typeAccent(item);

  const destinctPeople = useMemo(() => {
    const people: Record<string, BaseItemPerson> = {};
    item?.People?.forEach((person) => {
      if (!person.Id) return;

      const existingPerson = people[person.Id];
      if (existingPerson) {
        existingPerson.Role = `${existingPerson.Role}, ${person.Role}`;
      } else {
        people[person.Id] = { ...person };
      }
    });
    return Object.values(people);
  }, [item?.People]);

  const leadPersonId = destinctPeople[0]?.Id;

  const handlePersonPressIn = useCallback(
    (person: BaseItemPerson) => {
      if (
        !person.Id ||
        person.Id === leadPersonId ||
        isOffline ||
        Platform.isTV ||
        !onlineManager.isOnline()
      ) {
        return;
      }
      const api = store.get(apiAtom);
      const user = store.get(userAtom);
      if (
        !api ||
        !user?.Id ||
        isPhoneKid(user) ||
        user.Policy?.MaxParentalRating != null
      ) {
        return;
      }
      void prefetchItemRoute(
        queryClient,
        api,
        user,
        { Id: person.Id, Name: person.Name, Type: "Person" } as BaseItemDto,
        { isOffline: false, isTV: false },
      );
    },
    [isOffline, leadPersonId, queryClient, store],
  );

  const handlePersonPress = useCallback(
    (person: BaseItemPerson) => {
      if (!person.Id) return;
      markNavStart("person", person.Id);
      const card =
        isOffline || Platform.isTV ? undefined : holdTappedPerson(person);
      const api = store.get(apiAtom);
      const user = store.get(userAtom);
      if (!isOffline && !Platform.isTV) {
        void prefetchItemRoute(
          queryClient,
          api,
          user,
          { Id: person.Id, Name: person.Name, Type: "Person" } as BaseItemDto,
          { isOffline, isTV: false },
        );
      }
      router.push({
        pathname: "/persons/[personId]",
        params: card ? { personId: person.Id, card } : { personId: person.Id },
      });
      if (!isOffline && !Platform.isTV && api && person.PrimaryImageTag) {
        const heroUri = getPrimaryImageUrl({
          api,
          item: person,
          quality: BACKDROP_QUALITY,
          width: imageWidthFor(Dimensions.get("window").width),
        });
        if (heroUri) {
          void prefetchServerImage(heroUri, api.basePath).catch(
            () => undefined,
          );
        }
      }
    },
    [isOffline, queryClient, router, store],
  );

  const renderPerson = useCallback(
    (person: BaseItemPerson) => (
      <PersonAvatar
        person={person}
        onPressIn={
          person.Id && person.Id !== leadPersonId
            ? () => handlePersonPressIn(person)
            : undefined
        }
        onPress={() => handlePersonPress(person)}
      />
    ),
    [handlePersonPress, handlePersonPressIn, leadPersonId],
  );

  if (!from) return null;

  return (
    <View {...props} className='flex flex-col'>
      <SectionHeader
        title={t("item_card.cast_and_crew")}
        accent={accent}
        count={loading ? undefined : destinctPeople.length}
      />
      <HorizontalScroll
        loading={loading}
        keyExtractor={keyExtractor}
        height={112}
        data={destinctPeople}
        renderItem={renderPerson}
      />
    </View>
  );
};
