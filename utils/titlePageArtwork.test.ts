import { expect, mock, test } from "bun:test";
import type { Api } from "@jellyfin/sdk";
import type {
  BaseItemDto,
  BaseItemPerson,
} from "@jellyfin/sdk/lib/generated-client/models";

// Bun keeps one mock per module for the whole run, with the names it first had:
// Linking and Platform are for the other tests.
mock.module("react-native", () => ({
  Linking: {},
  PixelRatio: { get: () => 3 },
  Platform: { OS: "ios", isTV: false },
}));
mock.module("@/utils/customHeaders", () => ({
  getJellyfinHeadersForUrl: () => undefined,
}));

const { ImageWidths, POSTER_QUALITY, BACKDROP_QUALITY } = await import(
  "@/utils/imageSizes"
);
const { episodeThumbUrl, getItemImage } = await import("@/utils/getItemImage");
const { getPrimaryImageUrl } = await import(
  "@/utils/jellyfin/image/getPrimaryImageUrl"
);
const { getBackdropUrl } = await import(
  "@/utils/jellyfin/image/getBackdropUrl"
);
const { getPrimaryImageUrlById } = await import(
  "@/utils/jellyfin/image/getPrimaryImageUrlById"
);
const { getPrimaryParentImageUrl } = await import(
  "@/utils/jellyfin/image/getPrimaryParentImageUrl"
);
const { getParentBackdropImageUrl } = await import(
  "@/utils/jellyfin/image/getParentBackdropImageUrl"
);
const {
  seriesBackdropUrl,
  titleHeaderArt,
  titlePageArtworkUris,
  titlePosterArt,
} = await import("./titlePageArtwork");

const api = { basePath: "https://media.example" } as Api;

test("a movie card prefetches only its canonical backdrop because the poster is already canonical", () => {
  const card = {
    Id: "m1",
    Type: "Movie",
    ImageTags: { Primary: "p" },
    BackdropImageTags: ["b"],
  } as BaseItemDto;
  // What the page asks for, from the full item
  const full = { ...card, Overview: "…", Genres: ["Drama"] } as BaseItemDto;
  expect(titlePageArtworkUris(api, card)).toEqual([
    getItemImage({ item: full, api, ...titleHeaderArt(full) })!.uri!,
  ]);
  expect(titlePageArtworkUris(api, card)[0]).toBe(
    `https://media.example/Items/m1/Images/Backdrop/0?quality=${BACKDROP_QUALITY}&tag=b&width=1000`,
  );

  // Poster URL from card and title page are byte-for-byte identical (0ms RAM hit)
  const titlePosterUri = getItemImage({
    item: full,
    api,
    ...titlePosterArt(),
  })!.uri!;
  expect(titlePosterUri).toBe(
    `https://media.example/Items/m1/Images/Primary?quality=${POSTER_QUALITY}&tag=p&width=${ImageWidths.posterCanonical}`,
  );
  expect(getPrimaryImageUrl({ api, item: card })).toBe(titlePosterUri);
  expect(getPrimaryImageUrlById({ api, id: "m1", tag: "p" })).toBe(
    titlePosterUri,
  );
});

test("an episode card names the page's still; a show card its backdrop", () => {
  const episode = {
    Id: "e1",
    Type: "Episode",
    ImageTags: { Primary: "p" },
  } as BaseItemDto;
  expect(titlePageArtworkUris(api, episode)).toEqual([
    `https://media.example/Items/e1/Images/Primary?quality=${BACKDROP_QUALITY}&tag=p&width=1000`,
  ]);
  const show = {
    Id: "s1",
    Type: "Series",
    BackdropImageTags: ["b"],
  } as BaseItemDto;
  expect(titlePageArtworkUris(api, show)).toEqual([
    seriesBackdropUrl(api, show)!,
  ]);
  // Series backdrop matches getItemImage(Backdrop) byte-for-byte
  expect(seriesBackdropUrl(api, show)).toBe(
    getItemImage({
      item: show,
      api,
      variant: "Backdrop",
      quality: 85,
      width: 1000,
    })!.uri!,
  );
});

test("a card without the image's tag is skipped, never guessed at", () => {
  expect(
    titlePageArtworkUris(api, { Id: "m1", Type: "Movie" } as BaseItemDto),
  ).toEqual([]);
  // A show without a backdrop tag would fall back to another picture
  expect(
    titlePageArtworkUris(api, {
      Id: "s1",
      Type: "Series",
      ImageTags: { Primary: "p" },
    } as BaseItemDto),
  ).toEqual([]);
  expect(
    titlePageArtworkUris(api, {
      Id: "e1",
      Type: "Episode",
      ParentBackdropImageTags: ["b"],
    } as BaseItemDto),
  ).toEqual([]);
});

test("a season, collection or person card downloads nothing", () => {
  for (const Type of ["Season", "BoxSet", "Person", "CollectionFolder"]) {
    expect(
      titlePageArtworkUris(api, {
        Id: "x",
        Type,
        SeriesId: "s1",
        ImageTags: { Primary: "p" },
        BackdropImageTags: ["b"],
      } as BaseItemDto),
    ).toEqual([]);
  }
});

test("episodeThumbUrl emits tagged canonical URL and falls back through matched owner/tag pairs", () => {
  expect(
    episodeThumbUrl(api, {
      Id: "e1",
      Type: "Episode",
      ImageTags: { Primary: "ep-tag" },
    } as BaseItemDto),
  ).toBe(
    `https://media.example/Items/e1/Images/Primary?quality=80&tag=ep-tag&width=${ImageWidths.episodeThumb}`,
  );

  expect(
    episodeThumbUrl(api, {
      Id: "e1",
      Type: "Episode",
      ParentThumbItemId: "s1",
      ParentThumbImageTag: "pt-tag",
    } as BaseItemDto),
  ).toBe(
    `https://media.example/Items/s1/Images/Thumb?quality=80&tag=pt-tag&width=${ImageWidths.episodeThumb}`,
  );

  expect(
    episodeThumbUrl(api, {
      Id: "e1",
      Type: "Episode",
      ParentBackdropItemId: "s1",
      ParentBackdropImageTags: ["pb-tag"],
    } as BaseItemDto),
  ).toBe(
    `https://media.example/Items/s1/Images/Backdrop/0?quality=80&tag=pb-tag&width=${ImageWidths.episodeThumb}`,
  );

  expect(
    episodeThumbUrl(api, {
      Id: "e1",
      Type: "Episode",
      SeriesId: "s1",
      SeriesPrimaryImageTag: "sp-tag",
    } as BaseItemDto),
  ).toBe(
    `https://media.example/Items/s1/Images/Primary?quality=80&tag=sp-tag&width=${ImageWidths.episodeThumb}`,
  );

  expect(
    episodeThumbUrl(api, { Id: "e1", Type: "Episode" } as BaseItemDto),
  ).toBeNull();
});

test("getPrimaryImageUrl handles BaseItemPerson PrimaryImageTag and returns null when missing", () => {
  const actorWithPhoto: BaseItemPerson = {
    Id: "person-1",
    Name: "Ada",
    PrimaryImageTag: "photo123",
  };
  expect(
    getPrimaryImageUrl({
      api,
      item: actorWithPhoto,
      width: ImageWidths.avatar,
    }),
  ).toBe(
    `https://media.example/Items/person-1/Images/Primary?quality=80&tag=photo123&width=${ImageWidths.avatar}`,
  );

  const actorWithoutPhoto: BaseItemPerson = {
    Id: "person-2",
    Name: "Grace",
    PrimaryImageTag: null,
  };
  expect(
    getPrimaryImageUrl({
      api,
      item: actorWithoutPhoto,
      width: ImageWidths.avatar,
    }),
  ).toBeNull();

  // Explicit fillHeight/fillWidth still works without emitting a conflicting width
  const movie = {
    Id: "m1",
    ImageTags: { Primary: "p" },
    BackdropImageTags: [],
  } as BaseItemDto;
  expect(getPrimaryImageUrl({ api, item: movie, fillHeight: 389 })).toBe(
    "https://media.example/Items/m1/Images/Primary?quality=80&tag=p&fillHeight=389",
  );
});

test("parent & id helpers fix tag slicing, guard missing parentId, and omit empty tags", () => {
  expect(
    getPrimaryParentImageUrl({
      api,
      item: {
        Id: "e1",
        ParentId: "s1",
        ParentPrimaryImageTag: "full-parent-tag",
      } as BaseItemDto,
    }),
  ).toBe(
    `https://media.example/Items/s1/Images/Primary?quality=80&tag=full-parent-tag&width=${ImageWidths.posterCanonical}`,
  );

  expect(
    getPrimaryParentImageUrl({
      api,
      item: { Id: "e1", ParentId: "s1" } as BaseItemDto,
    }),
  ).toBe(
    `https://media.example/Items/s1/Images/Primary?quality=80&width=${ImageWidths.posterCanonical}`,
  );

  expect(
    getPrimaryParentImageUrl({ api, item: { Id: "e1" } as BaseItemDto }),
  ).toBeNull();

  expect(
    getParentBackdropImageUrl({
      api,
      item: { Id: "e1" } as BaseItemDto,
    }),
  ).toBeNull();

  expect(
    getParentBackdropImageUrl({
      api,
      item: {
        Id: "e1",
        ParentBackdropItemId: "s1",
        ParentBackdropImageTags: [],
      } as BaseItemDto,
    }),
  ).toBe(
    "https://media.example/Items/s1/Images/Backdrop/0?quality=85&width=1000",
  );

  expect(getPrimaryImageUrlById({ api, id: "m1" })).toBe(
    `https://media.example/Items/m1/Images/Primary?quality=80&width=${ImageWidths.posterCanonical}`,
  );
  expect(getPrimaryImageUrlById({ api: null, id: "m1" })).toBeNull();
});

test("getItemImage fixes Thumb endpoint and never emits tag=undefined", () => {
  expect(
    getItemImage({
      api,
      item: { Id: "m1", ImageTags: { Thumb: "thumb-tag" } } as BaseItemDto,
      variant: "Thumb",
      quality: 80,
      width: 384,
    })?.uri,
  ).toBe(
    "https://media.example/Items/m1/Images/Thumb?quality=80&tag=thumb-tag&width=384",
  );

  expect(
    getItemImage({
      api,
      item: { Id: "m1" } as BaseItemDto,
      variant: "Logo",
    }),
  ).toBeNull();

  // getBackdropUrl matches getItemImage Backdrop format
  expect(
    getBackdropUrl({
      api,
      item: { Id: "m1", BackdropImageTags: ["bg"] } as BaseItemDto,
      quality: 85,
      width: 1000,
    }),
  ).toBe(
    "https://media.example/Items/m1/Images/Backdrop/0?quality=85&tag=bg&width=1000",
  );
});
