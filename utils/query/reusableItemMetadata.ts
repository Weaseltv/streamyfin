import type { Api } from "@jellyfin/sdk";
import {
  type BaseItemDto,
  ItemFields,
} from "@jellyfin/sdk/lib/generated-client/models";
import { getItemsApi } from "@jellyfin/sdk/lib/utils/api";
import type { QueryClient } from "@tanstack/react-query";

// TV keeps its established inline fields. Phone detail and playback share the
// fields their visible controls, downloads and player actually consume; People
// is still supplied by the separately focused People query.
export const ALL_DETAIL_ITEM_FIELDS = Object.values(ItemFields);
export const DETAIL_ITEM_FIELDS: ItemFields[] = [
  ItemFields.MediaSources,
  ItemFields.MediaStreams,
  ItemFields.MediaSourceCount,
  ItemFields.Overview,
  ItemFields.Genres,
  ItemFields.RemoteTrailers,
  ItemFields.Chapters,
  ItemFields.Trickplay,
  ItemFields.ProviderIds,
  ItemFields.ParentId,
  ItemFields.PrimaryImageAspectRatio,
  ItemFields.CanDownload,
  ItemFields.PlayAccess,
];

export const REUSABLE_ITEM_METADATA_MAX_AGE_MS = 60_000;

export const itemDetailQueryKey = (
  itemId: string | undefined,
  fields: ItemFields[] | undefined = DETAIL_ITEM_FIELDS,
  accountScope?: string | null,
) =>
  accountScope
    ? (["item", itemId, fields, accountScope] as const)
    : (["item", itemId, fields] as const);

/**
 * Shared fetcher for Movie/Episode detail queries and tap/idle prefetching.
 * Keeps `ProviderIds` (Android remote subtitles), `Chapters`, `Trickplay`,
 * `MediaSources`, and `MediaStreams` (zero-RTT Play startup) while trimming
 * redundant counts and extra image types/blurhashes on mobile.
 */
export async function fetchItemDetail(
  api: Api,
  userId: string,
  itemId: string,
  signal?: AbortSignal,
  fields: ItemFields[] | null = DETAIL_ITEM_FIELDS,
  isTV = false,
): Promise<BaseItemDto | undefined> {
  const response = await getItemsApi(api).getItems(
    {
      ids: [itemId],
      userId,
      ...(fields ? { fields } : {}),
      ...(!isTV
        ? {
            enableTotalRecordCount: false,
            imageTypeLimit: 1,
            enableImageTypes: ["Primary", "Backdrop"],
          }
        : {}),
    },
    { signal },
  );

  return response.data.Items?.[0];
}

/** Reuse only a recent, valid full DTO; playback negotiation remains fresh. */
export function getReusableItemMetadata(
  client: QueryClient,
  itemId: string,
  now = Date.now(),
): BaseItemDto | undefined {
  const queries = client
    .getQueryCache()
    .findAll({ queryKey: ["item", itemId] });
  for (const query of queries.sort(
    (a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt,
  )) {
    const fields = query.queryKey[2];
    if (
      !Array.isArray(fields) ||
      !fields.includes(ItemFields.MediaSources) ||
      !fields.includes(ItemFields.MediaStreams)
    )
      continue;
    if (
      query.state.status !== "success" ||
      query.state.isInvalidated ||
      now - query.state.dataUpdatedAt > REUSABLE_ITEM_METADATA_MAX_AGE_MS ||
      query.state.dataUpdatedAt > now
    )
      continue;
    const item = query.state.data as BaseItemDto | null | undefined;
    if (
      !item ||
      Array.isArray(item) ||
      item.Id !== itemId ||
      !item.MediaSources?.length
    )
      continue;
    if (
      !item.MediaSources.every(
        (source) => source.Id && Array.isArray(source.MediaStreams),
      )
    )
      continue;
    return item;
  }
}
