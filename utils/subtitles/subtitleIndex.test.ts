import { describe, expect, it } from "bun:test";
import {
  isLocalSubtitleIndex,
  localSubtitleIndex,
  SUBTITLES_OFF,
  toServerSubtitleIndex,
} from "./subtitleIndex";

describe("isLocalSubtitleIndex", () => {
  it("rejects the values that share the number space", () => {
    // Real Jellyfin stream indexes and "off" must never be read as sidecars —
    // this is the aliasing that made a subtitle pick persist as "off".
    expect(isLocalSubtitleIndex(0)).toBe(false);
    expect(isLocalSubtitleIndex(7)).toBe(false);
    expect(isLocalSubtitleIndex(SUBTITLES_OFF)).toBe(false);
    expect(isLocalSubtitleIndex(-99)).toBe(false);
  });

  it("recognises the first sidecar and later positions", () => {
    expect(isLocalSubtitleIndex(-100)).toBe(true);
    expect(isLocalSubtitleIndex(localSubtitleIndex(5))).toBe(true);
  });

  it("treats absent and non-numeric input as not-local", () => {
    expect(isLocalSubtitleIndex(undefined)).toBe(false);
    expect(isLocalSubtitleIndex(null)).toBe(false);
    // A blank route param parses to NaN; it must fall through unchanged rather
    // than be mistaken for a sidecar.
    expect(isLocalSubtitleIndex(Number.NaN)).toBe(false);
  });
});

it("encodes separate sidecars for the player and route params", () => {
  expect([0, 1, 2].map(localSubtitleIndex)).toEqual([-100, -101, -102]);
});

describe("toServerSubtitleIndex", () => {
  it("passes server stream indexes through", () => {
    expect(toServerSubtitleIndex(0)).toBe(0);
    expect(toServerSubtitleIndex(4)).toBe(4);
    expect(toServerSubtitleIndex(SUBTITLES_OFF)).toBe(SUBTITLES_OFF);
  });

  it("maps every sidecar to off", () => {
    // A sidecar has no server identity; re-negotiating while one shows must ask
    // for "no subtitles" or the server picks an unrelated stream.
    expect(toServerSubtitleIndex(localSubtitleIndex(0))).toBe(SUBTITLES_OFF);
    expect(toServerSubtitleIndex(localSubtitleIndex(3))).toBe(SUBTITLES_OFF);
    // Sessions created before the native sentinel was retired.
    expect(toServerSubtitleIndex(-1000)).toBe(SUBTITLES_OFF);
  });

  it("maps absent input to off", () => {
    expect(toServerSubtitleIndex(undefined)).toBe(SUBTITLES_OFF);
    expect(toServerSubtitleIndex(null)).toBe(SUBTITLES_OFF);
  });
});
