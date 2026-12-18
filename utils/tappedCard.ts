import type {
  BaseItemDto,
  BaseItemPerson,
} from "@jellyfin/sdk/lib/generated-client/models";

/**
 * The card a viewer tapped, kept for the page that tap opens (phones).
 *
 * A show, season, movie, episode or person page draws its title, artwork and
 * metadata from the card at once and fills in when the server's details arrive;
 * a collection page (streaming service or regular BoxSet with known `Tags`)
 * reads its name, description, tags and display order from the card and starts
 * loading its titles straight away.
 *
 * Kept in memory only, in a list of its own. A card is never written into the
 * query cache and never saved: it is not the item, and code that reads the
 * cached item (playback, downloads, Played, Watchlist) must only ever find
 * what the server sent.
 */

/** The page a card can open on. */
export type TappedCardPage = "series" | "item" | "collection" | "person";

/**
 * Which page `item`'s card may stand in on, if any.
 *
 * A season opens its show, so when `SeriesId` is present it synthesizes a
 * display-only `"series"` preview keyed by `SeriesId`. A collection qualifies
 * whenever `Array.isArray(item.Tags)` so the destination page knows for sure
 * whether it is a streaming service or a regular collection (search cards
 * without `Tags` still wait for the server).
 */
export function tappedCardPage(
  item: Pick<BaseItemDto, "Id" | "Type" | "Tags" | "SeriesId">,
): TappedCardPage | null {
  if (item.Type === "Season") return item.SeriesId ? "series" : null;
  if (!item.Id) return null;
  if (item.Type === "Series") return "series";
  if (item.Type === "Movie" || item.Type === "Episode") return "item";
  if (item.Type === "BoxSet" && Array.isArray(item.Tags)) return "collection";
  if (item.Type === "Person") return "person";
  return null;
}

/**
 * All a title page may draw from a card. Nothing a control acts on is here:
 * no media sources or streams, no watched or watchlist state, no trailers.
 * So a preview cannot play, download or toggle anything even by mistake.
 */
const PREVIEW_FIELDS = [
  "Id",
  "Type",
  "Name",
  "OriginalTitle",
  "SeriesId",
  "SeriesName",
  "IndexNumber",
  "IndexNumberEnd",
  "ParentIndexNumber",
  "ProductionYear",
  "PremiereDate",
  "StartDate",
  "EndDate",
  "RunTimeTicks",
  "OfficialRating",
  "CommunityRating",
  "CriticRating",
  "Genres",
  "Overview",
  "ImageTags",
  "BackdropImageTags",
  "ImageBlurHashes",
  "ParentBackdropItemId",
  "ParentBackdropImageTags",
] as const satisfies readonly (keyof BaseItemDto)[];

/** A card reduced to what a title page draws. Only the fields it has. */
export type TitlePreview = Pick<BaseItemDto, (typeof PREVIEW_FIELDS)[number]>;

/** A person card reduced to what a person page draws (display-only). */
export type PersonPreview = Pick<
  BaseItemDto,
  | "Id"
  | "Name"
  | "ImageTags"
  | "BackdropImageTags"
  | "ImageBlurHashes"
  | "Overview"
> & {
  Type: "Person";
  PrimaryImageTag?: string;
};

export function titlePreview(card: BaseItemDto): TitlePreview {
  const preview: Record<string, unknown> = {};
  for (const field of PREVIEW_FIELDS) {
    const value = card[field];
    if (value !== undefined && value !== null) preview[field] = value;
  }
  return preview as TitlePreview;
}

/**
 * Synthesize a display-only `"series"` preview from a tapped `Season` card.
 * Keyed by `season.SeriesId` so the show page draws immediately without
 * mistaking the season itself for the real series item.
 */
function seasonSeriesPreview(season: BaseItemDto): TitlePreview | null {
  if (!season.SeriesId) return null;
  const parentBackdropMatchesSeries =
    !season.ParentBackdropItemId ||
    season.ParentBackdropItemId === season.SeriesId;
  const backdropImageTags =
    parentBackdropMatchesSeries &&
    season.ParentBackdropImageTags &&
    season.ParentBackdropImageTags.length > 0
      ? season.ParentBackdropImageTags
      : season.BackdropImageTags && season.BackdropImageTags.length > 0
        ? season.BackdropImageTags
        : undefined;
  return titlePreview({
    Id: season.SeriesId,
    Type: "Series",
    Name: season.SeriesName || season.Name || undefined,
    ProductionYear: season.ProductionYear,
    PremiereDate: season.PremiereDate,
    StartDate: season.StartDate,
    EndDate: season.EndDate,
    OfficialRating: season.OfficialRating,
    CommunityRating: season.CommunityRating,
    CriticRating: season.CriticRating,
    Genres: season.Genres,
    Overview: season.Overview,
    ImageTags: season.SeriesPrimaryImageTag
      ? { Primary: season.SeriesPrimaryImageTag }
      : undefined,
    BackdropImageTags: backdropImageTags,
    ImageBlurHashes: season.ImageBlurHashes,
    ParentBackdropItemId: season.ParentBackdropItemId,
    ParentBackdropImageTags: season.ParentBackdropImageTags,
  });
}

/** Reduce a `BaseItemPerson` or `BaseItemDto` person to a display-only preview. */
export function personPreview(
  person: BaseItemPerson | BaseItemDto,
): PersonPreview {
  const primaryTag =
    ("PrimaryImageTag" in person && person.PrimaryImageTag) ||
    ("ImageTags" in person && person.ImageTags?.Primary) ||
    undefined;
  const preview: PersonPreview = { Type: "Person" };
  if (person.Id !== undefined && person.Id !== null) preview.Id = person.Id;
  if (person.Name !== undefined && person.Name !== null)
    preview.Name = person.Name;
  if (primaryTag) preview.PrimaryImageTag = primaryTag;
  if ("ImageTags" in person && person.ImageTags) {
    preview.ImageTags =
      primaryTag && !person.ImageTags.Primary
        ? { ...person.ImageTags, Primary: primaryTag }
        : { ...person.ImageTags };
  } else if (primaryTag) {
    preview.ImageTags = { Primary: primaryTag };
  }
  if ("BackdropImageTags" in person && person.BackdropImageTags?.length) {
    preview.BackdropImageTags = person.BackdropImageTags;
  }
  if (person.ImageBlurHashes !== undefined && person.ImageBlurHashes !== null) {
    preview.ImageBlurHashes = person.ImageBlurHashes;
  }
  if (
    "Overview" in person &&
    person.Overview !== undefined &&
    person.Overview !== null
  ) {
    preview.Overview = person.Overview;
  }
  return preview;
}

/** The last few taps. A page takes its card as it mounts and keeps it. */
const HELD_CARDS = 8;
const held = new Map<string, { page: TappedCardPage; card: BaseItemDto }>();

function storeHeldCard(
  key: string,
  page: TappedCardPage,
  card: BaseItemDto,
): string {
  held.delete(key);
  held.set(key, { page, card });
  while (held.size > HELD_CARDS) {
    const oldest = held.keys().next().value;
    if (oldest === undefined) break;
    held.delete(oldest);
  }
  return key;
}

/**
 * Keep `item`'s card for the page its tap opens. Returns the value for the
 * navigation's `card` parameter (the target page's id), or undefined when the
 * card stands in for nothing and the navigation goes out as it always has.
 */
export function holdTappedCard(item: BaseItemDto): string | undefined {
  const page = tappedCardPage(item);
  if (!page) return undefined;
  if (item.Type === "Season") {
    const synthetic = seasonSeriesPreview(item);
    if (!synthetic?.Id) return undefined;
    return storeHeldCard(synthetic.Id, "series", synthetic);
  }
  if (page === "person") {
    return holdTappedPerson(item);
  }
  if (!item.Id) return undefined;
  return storeHeldCard(
    item.Id,
    page,
    page === "collection" ? item : titlePreview(item),
  );
}

/**
 * Keep a display-only preview for a tapped Jellyfin person (from `CastAndCrew`
 * `BaseItemPerson` or search `BaseItemDto`). Returns the person's id for the
 * navigation's `card` parameter, or undefined when `person.Id` is absent.
 */
export function holdTappedPerson(
  person: BaseItemPerson | BaseItemDto,
): string | undefined {
  if (!person.Id) return undefined;
  return storeHeldCard(person.Id, "person", personPreview(person));
}

/**
 * The card for the page showing `id`, or undefined. `cardParam` is the
 * navigation's `card` parameter: only a tap on a card sets it, and it names
 * the tapped item. A page reached any other way (a link, a notification, the
 * episode strip changing the page's id) has no card, or one for another id,
 * and gets nothing here.
 */
export function tappedCardFor(
  page: TappedCardPage,
  id: string | null | undefined,
  cardParam: string | null | undefined,
): BaseItemDto | undefined {
  if (!id || cardParam !== id) return undefined;
  const entry = held.get(id);
  if (!entry || entry.page !== page || entry.card.Id !== id) return undefined;
  return entry.card;
}

/** Tests only. */
export function forgetTappedCards() {
  held.clear();
}

export type TitleDetailsState = "ready" | "loading" | "failed";

/**
 * Where a title page's own details stand. `details` is what the server sent
 * for this title and nothing else, never a card.
 *
 * Ready means the details are here. It is not read from the request having
 * finished, or from there being something to draw: a page drawing a card has
 * both without having the details. A request that ended with nothing (an
 * error, an empty answer, no connection) has failed; it is not still loading.
 */
export function titleDetailsState(query: {
  details: unknown;
  status: "pending" | "error" | "success";
  fetchStatus: "fetching" | "paused" | "idle";
  /** How many times the request has ended in an error (React Query's count). */
  errorUpdateCount?: number;
}): TitleDetailsState {
  if (query.details) return "ready";
  // Asking again after an error puts a request with no data back to
  // "pending". It has still failed until details arrive: the page keeps its
  // error and Retry (shown busy) instead of swapping back to placeholders.
  if ((query.errorUpdateCount ?? 0) > 0) return "failed";
  if (query.status === "pending" && query.fetchStatus !== "paused")
    return "loading";
  return "failed";
}
