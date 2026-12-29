import { describe, expect, test } from "bun:test";
import {
  optionsWithOptionalHeaders,
  sourceWithOptionalHeaders,
} from "./optionalHeaders";

describe("sourceWithOptionalHeaders", () => {
  test("omits the headers key entirely when there is nothing to send", () => {
    for (const headers of [{}, null, undefined]) {
      const source = sourceWithOptionalHeaders(
        "https://example.com/a.jpg",
        headers,
      );
      expect(source).toStrictEqual({ uri: "https://example.com/a.jpg" });
    }
  });

  test("attaches headers when configured", () => {
    expect(
      sourceWithOptionalHeaders("https://example.com/a.jpg", { "X-A": "1" }),
    ).toEqual({ uri: "https://example.com/a.jpg", headers: { "X-A": "1" } });
  });
});

describe("optionsWithOptionalHeaders", () => {
  test("returns the same object when there are no headers", () => {
    const options = { method: "HEAD" };
    expect(optionsWithOptionalHeaders(options, undefined)).toBe(options);
  });

  test("merges into existing headers without mutating the input", () => {
    const options = { method: "GET", headers: { Accept: "*/*" } };
    expect(optionsWithOptionalHeaders(options, { "X-A": "1" })).toEqual({
      method: "GET",
      headers: { Accept: "*/*", "X-A": "1" },
    });
    expect(options.headers).toEqual({ Accept: "*/*" });
  });
});
