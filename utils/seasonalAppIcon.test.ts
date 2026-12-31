import { afterEach, beforeEach, expect, jest, mock, test } from "bun:test";
import { act, createElement } from "react";
import { mount } from "./testing/mount";

const phone = {
  supported: true,
  current: null as string | null,
  clear: true,
  refuses: false,
  asked: [] as (string | null)[],
};
const AppIcon = {
  getStatus: async () => ({
    supported: phone.supported,
    current: phone.current,
    clear: phone.clear,
  }),
  async setIcon(name: string | null) {
    phone.asked.push(name);
    if (phone.refuses) throw new Error("Resource temporarily unavailable");
    phone.current = name;
  },
};
let appState: (state: string) => void;
let videoOpen = false;
const errors: string[] = [];

mock.module("react-native", () => ({
  AppState: {
    currentState: "active",
    addEventListener: (_: string, listener: typeof appState) => {
      appState = listener;
      return { remove() {} };
    },
  },
}));
mock.module("@/modules/app-icon", () => ({ AppIcon }));
mock.module("@/components/common/Christmas", () => ({
  useChristmas: () => new Date().getMonth() === 11,
}));
mock.module("@/providers/NativePlayerProvider", () => ({
  useNativePlayer: () => ({ isActive: videoOpen }),
}));
mock.module("@/utils/log", () => ({
  writeErrorLog: (_: string, error: string) => errors.push(error),
}));
const { SeasonalAppIcon } = await import("@/components/SeasonalAppIcon");
const { CHRISTMAS_ICON, createSeasonalAppIcon } = await import(
  "./seasonalAppIcon"
);

const december = new Date(2026, 11, 31, 20);
const january = new Date(2027, 0, 1, 0, 0, 5);
const wait = (ms: number) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
const goTo = async (state: string) => {
  await act(async () => appState(state));
  await wait(10_000);
};
const leaveAndReturn = async () => {
  await goTo("inactive");
  await goTo("background");
  await goTo("active");
};

let app: Awaited<ReturnType<typeof mount>> | undefined;
const open = async () => {
  app = await mount(createElement(SeasonalAppIcon));
};
beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(december);
  Object.assign(phone, {
    supported: true,
    current: null,
    clear: true,
    refuses: false,
    asked: [],
  });
  videoOpen = false;
  errors.length = 0;
});
afterEach(async () => {
  if (app) await act(async () => appState("background"));
  await app?.unmount();
  app = undefined;
  jest.useRealTimers();
});

test("each month asks for its own icon, and only when it is not there yet", async () => {
  for (let month = 0; month < 12; month++) {
    const wanted = month === 11 ? CHRISTMAS_ICON : null;
    jest.setSystemTime(new Date(2027, month, 15));
    for (const current of [null, CHRISTMAS_ICON]) {
      Object.assign(phone, { current, asked: [] });
      const icon = createSeasonalAppIcon(AppIcon, () => {});
      expect(await icon.update(() => false)).toBe(true);
      expect(phone.asked).toEqual(current === wanted ? [] : [wanted]);
      expect(phone.current).toBe(wanted);
    }
  }
});

test("a device without other icons is left alone", async () => {
  phone.supported = false;
  const icon = createSeasonalAppIcon(AppIcon, () => {});
  expect(await icon.update(() => false)).toBe(true);
  expect(phone.asked).toEqual([]);
});

test("the app waits until it has settled, then changes the icon once", async () => {
  await open();
  await wait(1_000);
  expect(phone.asked).toEqual([]);
  await wait(10_000);
  expect(phone.asked).toEqual([CHRISTMAS_ICON]);
  await leaveAndReturn();
  expect(phone.asked).toEqual([CHRISTMAS_ICON]);
});

test("the regular icon returns the first time the app comes back in January", async () => {
  phone.current = CHRISTMAS_ICON;
  await open();
  await goTo("background");
  jest.setSystemTime(january);
  await wait(10_000);
  expect(phone.asked).toEqual([]);
  await goTo("active");
  expect(phone.asked).toEqual([null]);
});

test("the icon follows the date while the app stays open", async () => {
  await open();
  await wait(10_000);
  jest.setSystemTime(january);
  await app?.render(createElement(SeasonalAppIcon));
  await wait(10_000);
  expect(phone.asked).toEqual([CHRISTMAS_ICON, null]);
});

test("a video or an open sheet makes the change wait", async () => {
  videoOpen = true;
  await open();
  await wait(60_000);
  expect(phone.asked).toEqual([]);

  videoOpen = false;
  phone.clear = false;
  await app?.render(createElement(SeasonalAppIcon));
  await wait(60_000);
  expect(phone.asked).toEqual([]);

  phone.clear = true;
  await wait(10_000);
  expect(phone.asked).toEqual([CHRISTMAS_ICON]);
});

test("a video that opens during the check still stops the change", async () => {
  const icon = createSeasonalAppIcon(AppIcon, () => {});
  let opened = false;
  const change = icon.update(() => opened);
  opened = true;
  expect(await change).toBe(false);
  expect(phone.asked).toEqual([]);
});

test("a refused change is logged and tried again only the next time in front", async () => {
  phone.refuses = true;
  await open();
  await wait(60_000);
  // iOS's own message can make the app inactive for a moment.
  await goTo("inactive");
  await goTo("active");
  expect(phone.asked).toEqual([CHRISTMAS_ICON]);
  expect(errors).toEqual(["Error: Resource temporarily unavailable"]);

  phone.refuses = false;
  await leaveAndReturn();
  expect(phone.asked).toEqual([CHRISTMAS_ICON, CHRISTMAS_ICON]);
  expect(phone.current).toBe(CHRISTMAS_ICON);
});
