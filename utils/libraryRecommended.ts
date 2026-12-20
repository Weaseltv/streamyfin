import type { Api } from "@jellyfin/sdk";
import type {
  BaseItemDto,
  ImageType,
  ItemSortBy,
  SortOrder,
} from "@jellyfin/sdk/lib/generated-client/models";
import { getItemsApi } from "@jellyfin/sdk/lib/utils/api";
import { shuffle } from "./shuffle";

/**
 * The Movies and TV Shows libraries' Recommended rows, as on WeaselPlex TV
 * (`RecommendedMovie.kt`, `RecommendedTvShow.kt`, `SuggestionsWorker.kt`).
 * TV Shows list episodes in Just Released and Just Added, as the TV does.
 */
const ROW_SIZE = 25;
const DAY_MS = 24 * 60 * 60 * 1000;
const MOVIES_RELEASE_WINDOW_DAYS = 180;
const EPISODES_RELEASE_WINDOW_DAYS = 30;
const FIELDS = ["PrimaryImageAspectRatio"] as const;
const IMAGE_TYPES: readonly ImageType[] = ["Primary", "Backdrop"];

type Library = { id: string; movies: boolean };

/**
 * Round `maxPremiereDate` up to the end of the current hour so query strings
 * stay stable for an hour without hiding titles released minutes ago.
 */
export function maxPremiereDateForHour(now: Date = new Date()): string {
  const endOfHour = new Date(now.getTime());
  endOfHour.setMinutes(59, 59, 999);
  return endOfHour.toISOString();
}

/**
 * Round `minPremiereDate` down to the start of the hour `days` ago so query
 * strings stay stable for an hour while bounding Jellyfin's PremiereDate scan.
 */
export function minPremiereDateForWindow(
  days: number,
  now: Date = new Date(),
): string {
  const startOfHour = new Date(now.getTime() - days * DAY_MS);
  startOfHour.setUTCMinutes(0, 0, 0);
  return startOfHour.toISOString();
}

/**
 * A list identity for each row, in order. A recycled list needs every row to
 * have its own; two streaming collections that share a service code share a
 * list name, so the later one gets its position added.
 */
export function uniqueRowIds(keys: readonly string[]): string[] {
  const used = new Set<string>();
  return keys.map((key, index) => {
    const id = used.has(key) ? `${key}#${index}` : key;
    used.add(id);
    return id;
  });
}

/** Newest releases up to today. */
export async function loadJustReleased(
  api: Api,
  userId: string,
  library: Library,
  signal?: AbortSignal,
): Promise<BaseItemDto[]> {
  const baseParams = {
    userId,
    parentId: library.id,
    recursive: true,
    includeItemTypes: [library.movies ? "Movie" : "Episode"] as (
      | "Movie"
      | "Episode"
    )[],
    sortBy: (library.movies
      ? ["PremiereDate", "SortName"]
      : [
          "PremiereDate",
          "SeriesSortName",
          "AiredEpisodeOrder",
        ]) as ItemSortBy[],
    sortOrder: (library.movies
      ? ["Descending", "Ascending"]
      : ["Descending", "Ascending", "Descending"]) as SortOrder[],
    maxPremiereDate: maxPremiereDateForHour(),
    ...(library.movies ? {} : { isUnaired: false }),
    fields: [...FIELDS],
    enableImageTypes: library.movies
      ? [...IMAGE_TYPES]
      : (["Primary"] as ImageType[]),
    imageTypeLimit: 1,
    limit: ROW_SIZE,
    enableTotalRecordCount: false,
  };

  const windowed = await getItemsApi(api).getItems(
    {
      ...baseParams,
      minPremiereDate: minPremiereDateForWindow(
        library.movies
          ? MOVIES_RELEASE_WINDOW_DAYS
          : EPISODES_RELEASE_WINDOW_DAYS,
      ),
    },
    { signal },
  );
  const items = windowed.data.Items ?? [];
  if (items.length >= ROW_SIZE) return items;

  const fallback = await getItemsApi(api).getItems(baseParams, { signal });
  return fallback.data.Items ?? items;
}

/** Newest additions to the library. */
export async function loadJustAdded(
  api: Api,
  userId: string,
  library: Library,
  signal?: AbortSignal,
): Promise<BaseItemDto[]> {
  const response = await getItemsApi(api).getItems(
    {
      userId,
      parentId: library.id,
      recursive: true,
      includeItemTypes: [library.movies ? "Movie" : "Episode"],
      sortBy: ["DateCreated"],
      sortOrder: ["Descending"],
      fields: [...FIELDS],
      enableImageTypes: library.movies ? [...IMAGE_TYPES] : ["Primary"],
      imageTypeLimit: 1,
      limit: ROW_SIZE,
      enableTotalRecordCount: false,
    },
    { signal },
  );
  return response.data.Items ?? [];
}

/**
 * Your Suggestions, as the TV works it out: seeded by the last 3 titles you
 * watched, 40 % random unwatched titles in their genres, 30 % the newest
 * unwatched and 30 % random unwatched; without the seeds, shuffled, 25.
 *
 * `newest` and `random` have no dependency on `watched` or `seedIds`, so they
 * run immediately in parallel with `watched` to cut sequential round trips.
 */
export async function loadSuggestions(
  api: Api,
  userId: string,
  library: Library,
  signal?: AbortSignal,
): Promise<BaseItemDto[]> {
  const items = getItemsApi(api);
  const type = library.movies ? "Movie" : "Series";
  const unwatched = (extra: object, limit: number) =>
    items
      .getItems(
        {
          userId,
          parentId: library.id,
          recursive: true,
          includeItemTypes: [type],
          isPlayed: false,
          fields: [...FIELDS],
          enableImageTypes: [...IMAGE_TYPES],
          imageTypeLimit: 1,
          limit,
          enableTotalRecordCount: false,
          ...extra,
        },
        { signal },
      )
      .then((response) => response.data.Items ?? []);

  const newestPromise = unwatched(
    { sortBy: ["DateCreated"], sortOrder: ["Descending"] },
    8,
  );
  const randomPromise = unwatched({ sortBy: ["Random"] }, 7);

  const seedGenresPromise = (async () => {
    const watched = await items.getItems(
      {
        userId,
        parentId: library.id,
        recursive: true,
        includeItemTypes: [library.movies ? "Movie" : "Episode"],
        filters: ["IsPlayed"],
        sortBy: ["DatePlayed"],
        sortOrder: ["Descending"],
        fields: ["Genres"],
        enableImages: false,
        enableUserData: false,
        limit: 25,
        enableTotalRecordCount: false,
      },
      { signal },
    );
    const seedIds: string[] = [];
    for (const item of watched.data.Items ?? []) {
      const id = library.movies ? item.Id : item.SeriesId;
      if (id && !seedIds.includes(id)) seedIds.push(id);
      if (seedIds.length === 3) break;
    }
    let genres: string[] = [];
    if (seedIds.length > 0) {
      const seeds = library.movies
        ? (watched.data.Items ?? []).filter((item) =>
            seedIds.includes(item.Id ?? ""),
          )
        : ((
            await items.getItems(
              {
                userId,
                ids: seedIds,
                fields: ["Genres"],
                enableImages: false,
                enableUserData: false,
                enableTotalRecordCount: false,
              },
              { signal },
            )
          ).data.Items ?? []);
      genres = [...new Set(seeds.flatMap((seed) => seed.Genres ?? []))];
    }
    const inGenres =
      genres.length > 0
        ? await unwatched({ genres, sortBy: ["Random"] }, 10)
        : ([] as BaseItemDto[]);
    return { seedIds, inGenres };
  })();

  const [{ seedIds, inGenres }, newest, random] = await Promise.all([
    seedGenresPromise,
    newestPromise,
    randomPromise,
  ]);
  const seen = new Set<string>(seedIds);
  const picked: BaseItemDto[] = [];
  for (const item of [...inGenres, ...newest, ...random]) {
    if (!item.Id || seen.has(item.Id)) continue;
    seen.add(item.Id);
    picked.push(item);
  }
  return shuffle(picked).slice(0, ROW_SIZE);
}
