import { describe, expect, test } from "bun:test";
import { changedFields } from "./changedFields";

type Options = {
  bitrate: string;
  mediaSource: { Id: string } | undefined;
  audioIndex: number | undefined;
};

describe("changedFields", () => {
  test("a first change made before the media source is known doesn't pin the empty one", () => {
    const early: Options = {
      bitrate: "max",
      mediaSource: undefined,
      audioIndex: undefined,
    };
    const overrides = changedFields(early, { ...early, bitrate: "8 Mbps" });
    expect(overrides).toEqual({ bitrate: "8 Mbps" });

    const resolved: Options = {
      bitrate: "max",
      mediaSource: { Id: "source" },
      audioIndex: 1,
    };
    expect({ ...resolved, ...overrides }).toEqual({
      bitrate: "8 Mbps",
      mediaSource: { Id: "source" },
      audioIndex: 1,
    });
  });

  test("nothing changed, nothing kept", () => {
    const options = { bitrate: "max" };
    expect(changedFields(options, { ...options })).toEqual({});
    expect(changedFields(options, undefined)).toEqual({});
  });
});
