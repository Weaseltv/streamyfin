import { beforeEach, expect, mock, test } from "bun:test";

mock.module("react-native", () => ({ Platform: { OS: "ios", isTV: false } }));
mock.module("@/utils/log", () => ({
  writeErrorLog() {},
  writeInfoLog() {},
}));
const saved: Record<string, string> = {};
mock.module("@/utils/mmkv", () => ({
  storage: {
    getString: (key: string) => saved[key],
    set: (key: string, value: string) => {
      saved[key] = value;
    },
  },
}));
mock.module("@/utils/version", () => ({ APP_VERSION: "1" }));
/** What the website was asked, and how the test answers it. */
let asked: { method: string; phone: string; answer(status: number): void }[] =
  [];
mock.module("expo/fetch", () => ({
  fetch: (_url: string, { method, body }: { method: string; body: string }) =>
    new Promise((done) => {
      asked.push({
        method,
        phone: JSON.parse(body).expoToken,
        answer: (status) => done({ status, headers: new Headers() }),
      });
    }),
}));
const { pushState, registerPush, resetPushState, unregisterBeforeSignOut } =
  await import("./native/push");

const phone = { expoToken: "phone", deviceId: "id", jellyfinUserId: "anna" };
const register = () => registerPush(phone, "token", "session", () => true);
const settle = () => new Promise((done) => setImmediate(done));
const nothing = { confirmed: null, uncertain: [] };
beforeEach(() => {
  asked = [];
  resetPushState();
});

test("signing out during a registration also removes that one", async () => {
  const registering = register();
  await settle();
  const signingOut = unregisterBeforeSignOut("token");
  asked[0].answer(204);
  await registering;
  await settle();
  expect(asked.map(({ method, phone }) => [method, phone])).toEqual([
    ["POST", "phone"],
    ["DELETE", "phone"],
  ]);
  asked[1].answer(204);
  await signingOut;
  expect(pushState()).toMatchObject(nothing);
});

test("a late answer is not kept for the next person", async () => {
  const registering = register();
  await settle();
  // The session ran out, which clears everything at once.
  resetPushState();
  asked[0].answer(204);
  await registering;
  expect(pushState()).toMatchObject(nothing);
  expect(JSON.parse(Object.values(saved)[0])).toMatchObject(nothing);
});
