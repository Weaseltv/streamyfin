import { beforeEach, expect, test } from "bun:test";
import type {
  BaseItemDto,
  BaseItemPerson,
} from "@jellyfin/sdk/lib/generated-client/models";
import { STREAMING_COLLECTION_TAG } from "@/utils/streamingCollections";
import {
  forgetTappedCards,
  holdTappedCard,
  holdTappedPerson,
  personPreview,
  tappedCardFor,
  tappedCardPage,
  titleDetailsState,
  titlePreview,
} from "./tappedCard";

beforeEach(forgetTappedCards);

const show = {
  Id: "s1",
  Type: "Series",
  Name: "Severance",
  ProductionYear: 2022,
  BackdropImageTags: ["b"],
  ImageTags: { Primary: "p" },
} as BaseItemDto;

test("a show, a movie, an episode, a season with SeriesId and a person stand in on their pages", () => {
  expect(tappedCardPage(show)).toBe("series");
  expect(tappedCardPage({ Id: "m1", Type: "Movie" })).toBe("item");
  expect(tappedCardPage({ Id: "e1", Type: "Episode" })).toBe("item");
  expect(tappedCardPage({ Id: "se1", Type: "Season", SeriesId: "s1" })).toBe(
    "series",
  );
  expect(tappedCardPage({ Id: "p1", Type: "Person" })).toBe("person");
});

test("unsupported kinds or items missing required ids stand in for nothing", () => {
  expect(tappedCardPage({ Id: "se1", Type: "Season" })).toBeNull();
  expect(holdTappedCard({ Id: "se1", Type: "Season" })).toBeUndefined();
  expect(tappedCardPage({ Id: "v1", Type: "Video" })).toBeNull();
  expect(tappedCardPage({ Type: "Movie" })).toBeNull();
  expect(tappedCardPage({ Type: "Person" })).toBeNull();
  expect(holdTappedPerson({ Name: "No Id" } as BaseItemPerson)).toBeUndefined();
});

test("a season card synthesizes a display-only series preview keyed by SeriesId", () => {
  const season = {
    Id: "se1",
    Type: "Season",
    Name: "Season 2",
    SeriesId: "s1",
    SeriesName: "Severance",
    IndexNumber: 2,
    ProductionYear: 2025,
    SeriesPrimaryImageTag: "show-primary",
    ImageTags: { Primary: "season-primary" },
    ParentBackdropItemId: "s1",
    ParentBackdropImageTags: ["show-backdrop"],
    ImageBlurHashes: {
      Backdrop: { "show-backdrop": "L6PZfSi_.AyE_3t7t7R**0o#DgR4" },
    },
    UserData: { Played: true, IsFavorite: true },
    MediaSources: [{ Id: "src" }],
  } as BaseItemDto;

  expect(holdTappedCard(season)).toBe("s1");
  const held = tappedCardFor("series", "s1", "s1")!;
  expect(held).toEqual({
    Id: "s1",
    Type: "Series",
    Name: "Severance",
    ProductionYear: 2025,
    ImageTags: { Primary: "show-primary" },
    BackdropImageTags: ["show-backdrop"],
    ParentBackdropItemId: "s1",
    ParentBackdropImageTags: ["show-backdrop"],
    ImageBlurHashes: {
      Backdrop: { "show-backdrop": "L6PZfSi_.AyE_3t7t7R**0o#DgR4" },
    },
  });
  // Strictly display-only: no control fields, no season-specific primary tag
  expect(held.UserData).toBeUndefined();
  expect(held.MediaSources).toBeUndefined();
  expect(held.IndexNumber).toBeUndefined();
  // Must match the target series id, not the season id or an absent card param
  expect(tappedCardFor("series", "s1", undefined)).toBeUndefined();
  expect(tappedCardFor("series", "s1", "se1")).toBeUndefined();
  expect(tappedCardFor("item", "s1", "s1")).toBeUndefined();

  // Falls back to season Name when SeriesName is absent and omits ImageTags without SeriesPrimaryImageTag
  const minimalSeason = {
    Id: "se2",
    Type: "Season",
    Name: "Limited Series",
    SeriesId: "s2",
  } as BaseItemDto;
  expect(holdTappedCard(minimalSeason)).toBe("s2");
  expect(tappedCardFor("series", "s2", "s2")).toEqual({
    Id: "s2",
    Type: "Series",
    Name: "Limited Series",
  });
});

test("any BoxSet with a Tags array stands in on collection pages, streaming or regular", () => {
  expect(tappedCardPage({ Id: "c1", Type: "BoxSet" })).toBeNull();
  expect(tappedCardPage({ Id: "c1", Type: "BoxSet", Tags: null })).toBeNull();
  expect(tappedCardPage({ Id: "c1", Type: "BoxSet", Tags: [] })).toBe(
    "collection",
  );
  expect(tappedCardPage({ Id: "c1", Type: "BoxSet", Tags: ["Marvel"] })).toBe(
    "collection",
  );
  expect(
    tappedCardPage({
      Id: "c1",
      Type: "BoxSet",
      Tags: [STREAMING_COLLECTION_TAG],
    }),
  ).toBe("collection");

  const regular = {
    Id: "c2",
    Type: "BoxSet",
    Name: "Marvel Cinematic Universe",
    Tags: ["Superhero"],
    DisplayOrder: "PremiereDate",
    ChildCount: 34,
  } as BaseItemDto;
  expect(holdTappedCard(regular)).toBe("c2");
  expect(tappedCardFor("collection", "c2", "c2")).toBe(regular);

  const untagged = {
    Id: "c3",
    Type: "BoxSet",
    Name: "Search BoxSet Without Tags",
  } as BaseItemDto;
  expect(holdTappedCard(untagged)).toBeUndefined();
  expect(tappedCardFor("collection", "c3", "c3")).toBeUndefined();
});

test("holdTappedPerson stores display-only person previews for BaseItemPerson and BaseItemDto", () => {
  const castPerson: BaseItemPerson = {
    Id: "p1",
    Name: "Adam Scott",
    Role: "Mark Scout",
    Type: "Actor",
    PrimaryImageTag: "img-p1",
    ImageBlurHashes: { Primary: { "img-p1": "L5H2EC=PM+yV0g-mq.wG9G" } },
  };
  expect(holdTappedPerson(castPerson)).toBe("p1");
  const heldCast = tappedCardFor("person", "p1", "p1");
  expect(heldCast).toEqual({
    Id: "p1",
    Type: "Person",
    Name: "Adam Scott",
    PrimaryImageTag: "img-p1",
    ImageTags: { Primary: "img-p1" },
    ImageBlurHashes: { Primary: { "img-p1": "L5H2EC=PM+yV0g-mq.wG9G" } },
  });
  expect("Role" in (heldCast as Record<string, unknown>)).toBe(false);
  expect(tappedCardFor("item", "p1", "p1")).toBeUndefined();
  expect(tappedCardFor("person", "p1", undefined)).toBeUndefined();

  const dtoPerson = {
    Id: "p2",
    Type: "Person",
    Name: "Britt Lower",
    ImageTags: { Primary: "img-p2" },
    BackdropImageTags: ["bg-p2"],
    Overview: "American actress.",
    UserData: { IsFavorite: true },
    MediaSources: [{ Id: "never" }],
  } as BaseItemDto;
  expect(holdTappedCard(dtoPerson)).toBe("p2");
  const heldDto = tappedCardFor("person", "p2", "p2")!;
  expect(heldDto).toEqual({
    Id: "p2",
    Type: "Person",
    Name: "Britt Lower",
    PrimaryImageTag: "img-p2",
    ImageTags: { Primary: "img-p2" },
    BackdropImageTags: ["bg-p2"],
    Overview: "American actress.",
  });
  expect(heldDto.UserData).toBeUndefined();
  expect(heldDto.MediaSources).toBeUndefined();

  // Photo-less person omits PrimaryImageTag and ImageTags so consumers skip 404 fetches
  const noPhoto = personPreview({ Id: "p3", Name: "Unknown Crew" });
  expect(noPhoto).toEqual({ Id: "p3", Type: "Person", Name: "Unknown Crew" });
  expect("ImageTags" in noPhoto).toBe(false);
  expect("PrimaryImageTag" in noPhoto).toBe(false);
});

test("the page opened by the tap gets the card; any other entry gets nothing", () => {
  expect(holdTappedCard(show)).toBe("s1");
  expect(tappedCardFor("series", "s1", "s1")?.Name).toBe("Severance");
  // A link or notification carries no `card` parameter
  expect(tappedCardFor("series", "s1", undefined)).toBeUndefined();
  // The episode strip changes the page's id and leaves `card` as it was
  expect(tappedCardFor("series", "s2", "s1")).toBeUndefined();
  // The wrong page for this card
  expect(tappedCardFor("item", "s1", "s1")).toBeUndefined();
  expect(tappedCardFor("collection", "s1", "s1")).toBeUndefined();
  expect(tappedCardFor("person", "s1", "s1")).toBeUndefined();
  // Nothing was tapped for this id
  expect(tappedCardFor("item", "m9", "m9")).toBeUndefined();
});

test("a title's card is cut down to what a page draws", () => {
  const card = {
    Id: "m1",
    Type: "Movie",
    Name: "Heat",
    ProductionYear: 1995,
    RunTimeTicks: 102_000_000_000,
    ImageTags: { Primary: "p" },
    BackdropImageTags: ["b"],
    Overview: null,
    UserData: { Played: true, IsFavorite: true, PlaybackPositionTicks: 5 },
    MediaSources: [{ Id: "src" }],
    MediaStreams: [{ Index: 0 }],
    RemoteTrailers: [{ Url: "https://example.test/t" }],
    CanDownload: true,
  } as BaseItemDto;
  holdTappedCard(card);
  const held = tappedCardFor("item", "m1", "m1")!;
  expect(held).toEqual({
    Id: "m1",
    Type: "Movie",
    Name: "Heat",
    ProductionYear: 1995,
    RunTimeTicks: 102_000_000_000,
    ImageTags: { Primary: "p" },
    BackdropImageTags: ["b"],
  });
  // Nothing a control acts on, and no field the card lacked
  expect(held.UserData).toBeUndefined();
  expect(held.MediaSources).toBeUndefined();
  expect("Overview" in held).toBe(false);
  expect("Genres" in titlePreview(card)).toBe(false);
  // The card itself is left as it was
  expect(card.UserData?.Played).toBe(true);
});

test("a streaming service's card is kept whole", () => {
  const service = {
    Id: "c1",
    Type: "BoxSet",
    Name: "Netflix",
    Overview: "Netflix in WeaselPlex",
    Tags: [STREAMING_COLLECTION_TAG],
    ChildCount: 1890,
  } as BaseItemDto;
  expect(holdTappedCard(service)).toBe("c1");
  expect(tappedCardFor("collection", "c1", "c1")).toBe(service);
});

test("only the last few taps are kept", () => {
  for (let i = 0; i < 12; i++)
    holdTappedCard({ Id: `m${i}`, Type: "Movie" } as BaseItemDto);
  expect(tappedCardFor("item", "m0", "m0")).toBeUndefined();
  expect(tappedCardFor("item", "m3", "m3")).toBeUndefined();
  expect(tappedCardFor("item", "m4", "m4")?.Id).toBe("m4");
  expect(tappedCardFor("item", "m11", "m11")?.Id).toBe("m11");
  // Tapping a card again keeps it among the newest
  holdTappedCard({ Id: "m4", Type: "Movie" } as BaseItemDto);
  holdTappedCard({ Id: "m12", Type: "Movie" } as BaseItemDto);
  expect(tappedCardFor("item", "m4", "m4")?.Id).toBe("m4");
  expect(tappedCardFor("item", "m5", "m5")).toBeUndefined();
});

test("LRU eviction applies uniformly across seasons, collections, and people", () => {
  holdTappedPerson({ Id: "p0", Name: "First Person" });
  holdTappedCard({
    Id: "se1",
    Type: "Season",
    SeriesId: "s1",
    SeriesName: "Show 1",
  } as BaseItemDto);
  holdTappedCard({
    Id: "c1",
    Type: "BoxSet",
    Name: "Col 1",
    Tags: [],
  } as BaseItemDto);
  for (let i = 0; i < 6; i++) {
    holdTappedCard({ Id: `m${i}`, Type: "Movie" } as BaseItemDto);
  }
  // 9 total insertions -> oldest ("p0") is evicted, next 8 stay
  expect(tappedCardFor("person", "p0", "p0")).toBeUndefined();
  expect(tappedCardFor("series", "s1", "s1")?.Name).toBe("Show 1");
  expect(tappedCardFor("collection", "c1", "c1")?.Name).toBe("Col 1");
  expect(tappedCardFor("item", "m5", "m5")?.Id).toBe("m5");
});

test("details are ready only when they are here", () => {
  const details = { Id: "m1" };
  expect(
    titleDetailsState({ details, status: "success", fetchStatus: "idle" }),
  ).toBe("ready");
  // Still ready while a refresh runs or after one fails
  expect(
    titleDetailsState({ details, status: "success", fetchStatus: "fetching" }),
  ).toBe("ready");
  expect(
    titleDetailsState({ details, status: "error", fetchStatus: "idle" }),
  ).toBe("ready");
});

test("a finished request without details has failed, it is not ready", () => {
  // The server answered with nothing: success is not readiness
  expect(
    titleDetailsState({
      details: null,
      status: "success",
      fetchStatus: "idle",
    }),
  ).toBe("failed");
  expect(
    titleDetailsState({
      details: undefined,
      status: "error",
      fetchStatus: "idle",
    }),
  ).toBe("failed");
  // Retrying after a failure stays a failure until details arrive
  expect(
    titleDetailsState({
      details: undefined,
      status: "error",
      fetchStatus: "fetching",
    }),
  ).toBe("failed");
  // Asked again after an error: React Query reports "pending" once more
  expect(
    titleDetailsState({
      details: undefined,
      status: "pending",
      fetchStatus: "fetching",
      errorUpdateCount: 1,
    }),
  ).toBe("failed");
  // No connection: the request is parked, not under way
  expect(
    titleDetailsState({
      details: undefined,
      status: "pending",
      fetchStatus: "paused",
    }),
  ).toBe("failed");
});

test("a request under way, or not started yet, is loading", () => {
  expect(
    titleDetailsState({
      details: undefined,
      status: "pending",
      fetchStatus: "fetching",
    }),
  ).toBe("loading");
  expect(
    titleDetailsState({
      details: undefined,
      status: "pending",
      fetchStatus: "idle",
    }),
  ).toBe("loading");
});
