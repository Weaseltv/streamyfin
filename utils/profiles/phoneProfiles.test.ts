import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  mock,
  test,
} from "bun:test";
import type { Api } from "@jellyfin/sdk";
import type { UserDto } from "@jellyfin/sdk/lib/generated-client/models";

const secure = new Map<string, string>();
const setSecure = (key: string, value: string) => void secure.set(key, value);

mock.module("react-native", () => ({
  Linking: {},
  PixelRatio: { get: () => 3 },
  Platform: { OS: "ios", isTV: false },
}));
mock.module("react-native-mmkv", () => ({ createMMKV: () => ({}) }));
mock.module("expo-crypto", () => ({}));
mock.module("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 0,
  getItem: (key: string) => secure.get(key) ?? null,
  setItem: setSecure,
  getItemAsync: async (key: string) => secure.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => setSecure(key, value),
  deleteItemAsync: async (key: string) => void secure.delete(key),
}));

const { storage } = await import("@/utils/mmkv");
const { choseNoPin } = await import("./noPinChoice");
const { deleteAccountCredential, saveAccountCredential, savePreviousServers } =
  await import("@/utils/secureCredentials");
const phone = await import("./phoneProfiles");

// The storage object is shared with other test files in this process, so its
// methods are swapped here and put back afterwards.
const saved = new Map<string, string | number>();
const original = { ...storage };
const memory = {
  getString: (key: string) => saved.get(key),
  getNumber: (key: string) => saved.get(key),
  contains: (key: string) => saved.has(key),
  set: (key: string, value: string | number) => void saved.set(key, value),
  remove: (key: string) => saved.delete(key),
};
beforeAll(() => void Object.assign(storage, memory));
afterAll(() => {
  for (const key of Object.keys(memory)) Reflect.deleteProperty(storage, key);
  Object.assign(storage, original);
});

const SERVER = "https://media.test";
const always = () => true;

/** The PIN each account has on the server. */
const accountPins = new Map<string, { pin: string; pinUpdatedAt: string }>();

function apiFor(userId: string, ceiling: number | null): Api {
  const user = {
    Id: userId,
    Policy: { MaxParentalRating: ceiling, IsDisabled: false },
  } as UserDto;
  const request = async (config: {
    url?: string;
    method?: string;
    data?: string;
  }) => {
    if (config.url?.includes("/DisplayPreferences/")) {
      if (config.method === "POST") {
        const { pin, pinUpdatedAt } = JSON.parse(config.data ?? "").CustomPrefs;
        accountPins.set(userId, { pin, pinUpdatedAt });
      }
      return { data: { CustomPrefs: accountPins.get(userId) ?? {} } };
    }
    return { data: user };
  };
  return {
    basePath: SERVER,
    accessToken: `token-${userId}`,
    configuration: { isJsonMime: () => true },
    axiosInstance: { defaults: {}, request },
  } as unknown as Api;
}

async function save(userId: string, ceiling: number | null = null) {
  await saveAccountCredential({
    serverUrl: SERVER,
    serverName: "",
    token: `token-${userId}`,
    userId,
    username: userId,
    securityType: "none",
    savedAt: 1,
    ceiling,
  });
}

async function prepare(userId: string) {
  const account = phone.profilesFor(SERVER).find((p) => p.userId === userId);
  if (!account) throw new Error(`${userId} isn't saved`);
  return phone.preparePhoneProfile(
    apiFor(userId, account.ceiling ?? null),
    account,
  );
}

/** A phone with one grown-up and one kid, after a kid was opened. */
async function phoneWithKid() {
  await save("alice");
  await save("kid", 10);
  phone.recordCeiling(10);
}

const setPinElsewhere = (userId: string, pin = "UDLR") =>
  accountPins.set(userId, { pin, pinUpdatedAt: "2026-12-24T00:00:00.000Z" });

beforeEach(() => {
  saved.clear();
  secure.clear();
  accountPins.clear();
  savePreviousServers([]);
});

describe("going without a PIN on a phone with kids", () => {
  test("a grown-up without a PIN is held until they choose", async () => {
    await phoneWithKid();
    const alice = await prepare("alice");
    expect(phone.adultNeedsPin(alice)).toBe(true);
    expect(await phone.unlockWithoutPin(alice)).toBe(false);
    expect(phone.grantIsCurrent(alice)).toBe(false);

    expect(await phone.continueWithoutPin(alice, always)).toBe(true);
    expect(phone.adultNeedsPin(alice)).toBe(false);
    expect(phone.grantIsCurrent(alice)).toBe(true);
  });

  test("the choice is per profile and never sent to the account", async () => {
    await phoneWithKid();
    await save("bob");
    await phone.continueWithoutPin(await prepare("alice"), always);
    expect(phone.adultNeedsPin(await prepare("bob"))).toBe(true);
    expect(choseNoPin("https://other.test", "alice")).toBe(false);
    expect(accountPins.size).toBe(0);
  });

  test("nothing is saved once the screen is left", async () => {
    await phoneWithKid();
    const alice = await prepare("alice");
    expect(await phone.continueWithoutPin(alice, () => false)).toBe(false);
    expect(choseNoPin(SERVER, "alice")).toBe(false);
  });

  test("a PIN already on the account wins over the choice", async () => {
    await phoneWithKid();
    const alice = await prepare("alice");
    setPinElsewhere("alice");
    expect(await phone.continueWithoutPin(alice, always)).toBe(false);
    expect(choseNoPin(SERVER, "alice")).toBe(false);
    expect(alice.pinLength).toBe(4);
    expect(phone.adultNeedsPin(alice)).toBe(true);
  });

  test("a PIN set elsewhere later ends the choice for good", async () => {
    await phoneWithKid();
    await phone.continueWithoutPin(await prepare("alice"), always);
    setPinElsewhere("alice");
    expect(phone.adultNeedsPin(await prepare("alice"))).toBe(true);

    accountPins.clear();
    expect(phone.adultNeedsPin(await prepare("alice"))).toBe(true);
  });

  test("a PIN created on this phone ends the choice", async () => {
    await phoneWithKid();
    const alice = await prepare("alice");
    await phone.continueWithoutPin(alice, always);
    await phone.writePhonePin(alice, "UDLR", always);
    expect(choseNoPin(SERVER, "alice")).toBe(false);
    expect(phone.adultNeedsPin(await prepare("alice"))).toBe(true);
  });

  test("removing the profile forgets the choice", async () => {
    await phoneWithKid();
    await phone.continueWithoutPin(await prepare("alice"), always);
    await deleteAccountCredential(SERVER, "alice");
    expect(choseNoPin(SERVER, "alice")).toBe(false);
  });

  test("turning kid protection off forgets every choice", async () => {
    await phoneWithKid();
    await phone.continueWithoutPin(await prepare("alice"), always);
    await deleteAccountCredential(SERVER, "kid");
    const alice = await prepare("alice");
    expect(await phone.unlockWithoutPin(alice)).toBe(true);
    phone.disableKidProtection(alice);
    expect(phone.isKidProtected()).toBe(false);
    expect(choseNoPin(SERVER, "alice")).toBe(false);
  });
});

describe("removing a PIN", () => {
  async function unlockedAlice() {
    setPinElsewhere("alice");
    const alice = await prepare("alice");
    expect(await phone.verifyPhonePin(alice, "UDLR", always)).toBe(true);
    return alice;
  }

  test("keeps kid protection on while a kid is saved", async () => {
    await phoneWithKid();
    await phone.writePhonePin(await unlockedAlice(), null, always);
    expect(accountPins.get("alice")?.pin).toBe("");
    expect(phone.isKidProtected()).toBe(true);
    expect(phone.requiresParent(14)).toBe(true);
    expect(phone.adultNeedsPin(await prepare("alice"))).toBe(false);
  });

  test("still needs the current PIN first", async () => {
    await phoneWithKid();
    setPinElsewhere("alice");
    const alice = await prepare("alice");
    await expect(phone.writePhonePin(alice, null, always)).rejects.toThrow();
    expect(accountPins.get("alice")?.pin).toBe("UDLR");
    expect(choseNoPin(SERVER, "alice")).toBe(false);
  });

  test("turns kid protection off when no kid is saved, as before", async () => {
    await phoneWithKid();
    await deleteAccountCredential(SERVER, "kid");
    await phone.writePhonePin(await unlockedAlice(), null, always);
    expect(phone.isKidProtected()).toBe(false);
    expect(choseNoPin(SERVER, "alice")).toBe(false);
  });
});

describe("what a grown-up without a PIN opens up", () => {
  test("they unlock like a parent, until their account gets a PIN", async () => {
    await phoneWithKid();
    await phone.continueWithoutPin(await prepare("alice"), always);
    const alice = await prepare("alice");
    expect(phone.grownUpsWithoutPin(SERVER).map((p) => p.userId)).toEqual([
      "alice",
    ]);
    expect(await phone.unlockWithoutPin(alice)).toBe(true);
    phone.lockProfile(alice);

    setPinElsewhere("alice");
    expect(await phone.unlockWithoutPin(alice)).toBe(false);
    expect(phone.grantIsCurrent(alice)).toBe(false);
    expect(phone.grownUpsWithoutPin(SERVER)).toEqual([]);
  });

  test("a grown-up with a PIN is still asked for it", async () => {
    await phoneWithKid();
    await save("bob");
    setPinElsewhere("bob");
    await phone.continueWithoutPin(await prepare("alice"), always);
    const bob = await prepare("bob");
    expect(phone.adultNeedsPin(bob)).toBe(true);
    expect(await phone.unlockWithoutPin(bob)).toBe(false);
    expect(phone.grantIsCurrent(bob)).toBe(false);
  });
});

test("cold start: the grown-up who chose no PIN opens, the kid stays limited", async () => {
  await phoneWithKid();
  await phone.continueWithoutPin(await prepare("alice"), always);

  // A new process keeps only what is stored; unlocks are gone.
  const alice = await prepare("alice");
  const kid = await prepare("kid");
  expect(phone.grantIsCurrent(alice)).toBe(false);
  expect(phone.profilesFor(SERVER)).toHaveLength(2);
  expect(phone.isKidProtected()).toBe(true);
  expect(phone.adultNeedsPin(alice)).toBe(false);
  expect(kid.account.ceiling).toBe(10);
  expect(phone.adultNeedsPin(kid)).toBe(false);
  expect(phone.requiresParent(10)).toBe(false);
  expect(phone.requiresParent(14)).toBe(true);
});
