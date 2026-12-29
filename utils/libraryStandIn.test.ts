import { describe, expect, test } from "bun:test";
import type { BaseItemDto } from "@jellyfin/sdk/lib/generated-client/models";
import { findLibraryStandIn, libraryGridItemType } from "./libraryStandIn";

const LIBRARY_ID = "f137a2dd21bbc1b99aa5c0f6bf02a805";
/** The library as the list of libraries gives it. */
const listEntry: BaseItemDto = {
  Id: LIBRARY_ID,
  Name: "Movies",
  Type: "CollectionFolder",
  CollectionType: "movies",
};
const views: BaseItemDto[] = [
  { Id: "shows", Name: "TV Shows", CollectionType: "tvshows" },
  listEntry,
  { Id: "collections", Name: "Collections", CollectionType: "boxsets" },
];

describe("findLibraryStandIn", () => {
  test("is the library's own entry in the list", () => {
    expect(findLibraryStandIn(views, LIBRARY_ID)).toBe(listEntry);
  });
  test("is nothing when the list is not there, or does not hold the library", () => {
    expect(findLibraryStandIn(undefined, LIBRARY_ID)).toBeUndefined();
    expect(findLibraryStandIn(null, LIBRARY_ID)).toBeUndefined();
    expect(findLibraryStandIn(views, "another-library")).toBeUndefined();
    expect(findLibraryStandIn(views, undefined)).toBeUndefined();
    expect(findLibraryStandIn(views, "")).toBeUndefined();
  });
});

describe("libraryGridItemType", () => {
  test("lists one kind of item for a typed library, anything for the rest", () => {
    expect(libraryGridItemType("movies")).toBe("Movie");
    expect(libraryGridItemType("tvshows")).toBe("Series");
    expect(libraryGridItemType("boxsets")).toBe("BoxSet");
    expect(libraryGridItemType("homevideos")).toBe("Video");
    expect(libraryGridItemType("musicvideos")).toBe("MusicVideo");
    expect(libraryGridItemType("playlists")).toBe("Playlist");
    expect(libraryGridItemType("livetv")).toBeUndefined();
    expect(libraryGridItemType(undefined)).toBeUndefined();
    expect(libraryGridItemType(null)).toBeUndefined();
  });
});
