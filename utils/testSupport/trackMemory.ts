import { mock } from "bun:test";

export { saved } from "./mmkv";

mock.module("@/utils/log", () => ({ writeInfoLog: () => undefined }));
