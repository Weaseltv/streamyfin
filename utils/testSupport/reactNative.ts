import { mock } from "bun:test";

mock.module("react-native", () => ({
  Linking: {},
  PixelRatio: { get: () => 3 },
  Platform: { OS: "ios", isTV: false },
}));
