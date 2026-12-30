import { expect, mock, test } from "bun:test";
import {
  createElement,
  type ReactNode,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
} from "react";
import { mount } from "./testing/mount";

// Android's "Remove animations": the panel library moves panels in one step.
Object.assign(globalThis, {
  __DEV__: false,
  _REANIMATED_IS_REDUCED_MOTION: true,
});
globalThis.requestAnimationFrame ??= (frame) =>
  setTimeout(() => frame(performance.now()), 16) as unknown as number;

/** Draws its children, and says it is as tall as the 800 pt screen. */
const View = ({
  children,
  onLayout,
  ref,
}: {
  children?: ReactNode;
  onLayout?: (event: unknown) => void;
  ref?: React.Ref<unknown>;
}) => {
  useImperativeHandle(ref, () => ({ measure() {}, setNativeProps() {} }));
  useEffect(() => {
    const layout = { x: 0, y: 0, width: 400, height: 800 };
    onLayout?.({ nativeEvent: { layout } });
  }, []);
  return children ?? null;
};
const nothing = () => ({ remove() {} });
const screen = { width: 400, height: 800 };
const back = new Set<() => boolean>();
mock.module("react-native", () => ({
  AccessibilityInfo: {},
  Animated: {},
  BackHandler: {
    addEventListener: (_event: string, onBack: () => boolean) => {
      back.add(onBack);
      return { remove: () => back.delete(onBack) };
    },
  },
  Dimensions: { get: () => screen, addEventListener: nothing },
  FlatList: View,
  Image: View,
  Keyboard: { addListener: nothing },
  NativeModules: {},
  Platform: {
    OS: "android",
    isTV: false,
    select: (of: Record<string, unknown>) => of.android ?? of.default,
  },
  RefreshControl: View,
  ScrollView: View,
  SectionList: View,
  StyleSheet: {
    create: (styles: unknown) => styles,
    flatten: (styles: unknown) =>
      Object.assign({}, ...[styles].flat(9).filter(Boolean)),
  },
  Text: View,
  TextInput: View,
  TouchableHighlight: View,
  TouchableOpacity: View,
  TouchableWithoutFeedback: View,
  TurboModuleRegistry: { get() {}, getEnforcing: () => ({}) },
  UIManager: {},
  View,
  VirtualizedList: View,
  findNodeHandle: () => 1,
  processColor: (color: unknown) => color,
  useWindowDimensions: () => screen,
}));
const gesture: object = new Proxy({}, { get: () => () => gesture });
mock.module("react-native-gesture-handler", () => ({
  FlatList: View,
  Gesture: gesture,
  GestureDetector: View,
  ScrollView: View,
  State: { UNDETERMINED: 0, BEGAN: 2, ACTIVE: 4 },
  TouchableHighlight: View,
  TouchableOpacity: View,
  TouchableWithoutFeedback: View,
}));
mock.module("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 }),
}));
mock.module("@expo/vector-icons", () => ({ Feather: View }));
mock.module("expo-linear-gradient", () => ({ LinearGradient: View }));
mock.module("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
mock.module("@/components/common/Text", () => ({ Text: View }));
mock.module("@/hooks/useHaptic", () => ({ useHaptic: () => () => {} }));
mock.module("@/utils/atoms/pageAccent", () => ({ useAccent: () => "#fff" }));

// The phone moves panels on its own thread, at once, and tells the app about
// it. The test decides when the app hears that.
let heard: (() => void)[] = [];
let holding = false;
const hear = () => {
  const news = heard;
  heard = [];
  for (const tell of news) tell();
};
const worklets = await import("react-native-worklets");
type Any = (...args: unknown[]) => unknown;
mock.module("react-native-worklets", () => ({
  ...worklets,
  runOnUI: (move: Any) => move,
  runOnJS:
    (tell: Any) =>
    (...args: unknown[]) =>
      heard.push(() => tell(...args)),
}));
// The app is built from the library's source, tests get its compiled copy.
mock.module("@gorhom/bottom-sheet", () =>
  require("@gorhom/bottom-sheet/src/index.ts"),
);

test("a panel closed with Back opens again with Android's animations off", async () => {
  const { BottomSheetModalProvider, BottomSheetView, useBottomSheet } =
    await import("@gorhom/bottom-sheet");
  const { GlobalModalProvider, useGlobalModal } = await import(
    "@/providers/GlobalModalProvider"
  );
  const { GlobalModal } = await import("@/components/GlobalModal");

  let panel: ReturnType<typeof useGlobalModal>;
  const Page = () => {
    panel = useGlobalModal();
    // The news that the panel is down comes in between the app's next redraw
    // and the work React does after it.
    useLayoutEffect(() => {
      if (!panel.isVisible) {
        holding = false;
        hear();
      }
    }, [panel.isVisible]);
    return null;
  };
  let position = () => -1;
  const Choices = () => {
    const { animatedIndex } = useBottomSheet();
    position = () => animatedIndex.value;
    return null;
  };

  let ticks = 0;
  const phone = setInterval(() => {
    ticks++;
    (globalThis as { __mapperRun?: () => void }).__mapperRun?.();
    if (!holding) hear();
  }, 4);
  const app = await mount(
    createElement(
      GlobalModalProvider,
      null,
      createElement(
        BottomSheetModalProvider,
        null,
        createElement(Page),
        createElement(GlobalModal),
      ),
    ),
  );
  // From here React runs its work when it would in the app.
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false });
  const until = async (ready: () => boolean) => {
    const end = Date.now() + 10_000;
    while (!ready() && Date.now() < end)
      await new Promise((r) => setTimeout(r));
  };
  /** Counted in turns instead of time, so that a busy machine gets longer. */
  const settle = async () => {
    const end = ticks + 60;
    await until(() => ticks >= end);
  };
  const open = async () => {
    panel.showModal(
      createElement(BottomSheetView, null, createElement(Choices)),
    );
    await until(() => position() === 0);
    return position();
  };

  try {
    expect(await open()).toBe(0);
    holding = true;
    expect([...back].some((onBack) => onBack())).toBe(true);
    await until(() => position() === -1);
    await settle();
    expect(await open()).toBe(0);
  } finally {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    await app.unmount();
    clearInterval(phone);
  }
}, 60_000);
