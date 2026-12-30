import { useLocalSearchParams } from "expo-router";
import { useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { LoadingLine } from "@/components/common/LoadingLine";
import { Text } from "@/components/common/Text";
import {
  WatchlistForm,
  type WatchlistFormValues,
} from "@/components/watchlists/WatchlistForm";
import { NeonBoard } from "@/constants/Colors";
import useRouter from "@/hooks/useAppRouter";
import { useDismissKeyboardOnLeave } from "@/hooks/useDismissKeyboardOnLeave";
import { useUpdateWatchlist } from "@/hooks/useWatchlistMutations";
import { useWatchlistDetailQuery } from "@/hooks/useWatchlists";
import { changedFields } from "@/utils/changedFields";
import type {
  StreamystatsWatchlistAllowedItemType,
  StreamystatsWatchlistSortOrder,
} from "@/utils/streamystats/types";

export default function EditWatchlistScreen() {
  useDismissKeyboardOnLeave();
  const { t } = useTranslation();
  const router = useRouter();
  const { watchlistId } = useLocalSearchParams<{ watchlistId: string }>();
  const watchlistIdNum = watchlistId
    ? Number.parseInt(watchlistId, 10)
    : undefined;

  const {
    data: watchlist,
    isLoading,
    isPlaceholderData,
  } = useWatchlistDetailQuery(watchlistIdNum);
  const updateWatchlist = useUpdateWatchlist();
  /** The settings the form opened with: only what differs from them is saved. */
  const openedWith = useRef<{ id: number; values: WatchlistFormValues } | null>(
    null,
  );

  const handleSave = useCallback(
    async (values: WatchlistFormValues) => {
      if (!watchlistIdNum || !openedWith.current) return;
      const changed = changedFields(openedWith.current.values, values);
      try {
        // The server keeps every setting that isn't sent, so changes made
        // elsewhere since the form opened survive. It refuses an empty update.
        if (Object.keys(changed).length > 0) {
          await updateWatchlist.mutateAsync({
            watchlistId: watchlistIdNum,
            data: {
              ...changed,
              name: changed.name?.trim(),
              description: changed.description?.trim(),
            },
          });
        }
        router.back();
      } catch {
        // Error handled by mutation
      }
    },
    [watchlistIdNum, updateWatchlist, router],
  );

  // The copy from the watchlist lists can be out of date, and the form keeps
  // the values it opens with, so wait for the watchlist itself.
  if (isPlaceholderData || (!watchlist && isLoading)) {
    return (
      <View style={{ flex: 1, backgroundColor: NeonBoard.card }}>
        <LoadingLine active />
      </View>
    );
  }

  if (!watchlist) {
    return (
      <View
        className='flex-1 items-center justify-center px-8'
        style={{ backgroundColor: NeonBoard.card }}
      >
        <Text variant='body' muted>
          {t("watchlists.not_found")}
        </Text>
      </View>
    );
  }

  if (openedWith.current?.id !== watchlist.id) {
    openedWith.current = {
      id: watchlist.id,
      values: {
        name: watchlist.name,
        description: watchlist.description ?? "",
        isPublic: watchlist.isPublic,
        allowedItemType:
          (watchlist.allowedItemType as StreamystatsWatchlistAllowedItemType) ??
          null,
        defaultSortOrder:
          (watchlist.defaultSortOrder as StreamystatsWatchlistSortOrder) ??
          "custom",
      },
    };
  }

  return (
    <WatchlistForm
      // Keyed on the id so a fresh watchlist seeds fresh form state.
      key={watchlist.id}
      initialValues={openedWith.current.values}
      submitLabel={t("watchlists.save_button")}
      submitIcon='check'
      pending={updateWatchlist.isPending}
      onSubmit={handleSave}
    />
  );
}
