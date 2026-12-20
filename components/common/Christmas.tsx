import {
  createContext,
  memo,
  type PropsWithChildren,
  useContext,
  useEffect,
  useState,
} from "react";
import { AppState, Image, Platform, View } from "react-native";
import { isChristmas, untilCalendarCheck } from "@/utils/christmas";

const supported =
  !Platform.isTV && (Platform.OS === "ios" || Platform.OS === "android");
const ChristmasContext = createContext(false);
export const useChristmas = () => useContext(ChristmasContext);

export function ChristmasCalendar({ children }: PropsWithChildren) {
  const [active, setActive] = useState(
    () => supported && isChristmas(new Date()),
  );
  useEffect(() => {
    if (!supported) return;
    let timer: ReturnType<typeof setTimeout>;
    function check() {
      clearTimeout(timer);
      const now = new Date();
      setActive(isChristmas(now));
      timer = setTimeout(check, untilCalendarCheck(now));
    }
    check();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") check();
      else clearTimeout(timer);
    });
    return () => {
      subscription.remove();
      clearTimeout(timer);
    };
  }, []);
  return (
    <ChristmasContext.Provider value={active}>
      {children}
    </ChristmasContext.Provider>
  );
}

const ornaments = {
  trees: require("@/assets/images/christmas/Trees.png"),
  holly: require("@/assets/images/christmas/Holly.png"),
  presents: require("@/assets/images/christmas/Presents.png"),
  snow: require("@/assets/images/christmas/Snow.png"),
};

/** Exact rendered widths at height 26 (capped at 54) so `resizeMode='contain'` aligns flush right. */
const ORNAMENT_MAX_WIDTH: Record<keyof typeof ornaments, number> = {
  trees: 41,
  holly: 40,
  presents: 36,
  snow: 54,
};

const LIGHTS_IMAGE = require("@/assets/images/christmas/Lights.png");
const HAT_IMAGE = require("@/assets/images/christmas/Hat.png");

const SPACER_VIEW_STYLE = { flex: 1, height: 0 } as const;
const LIGHTS_STYLE = {
  position: "absolute",
  top: 0,
  left: 0,
  right: 0,
  width: "auto",
  height: 12,
  pointerEvents: "none",
} as const;
const HAT_STYLE = {
  position: "absolute",
  top: -8,
  left: 2,
  width: 22,
  height: 15,
  pointerEvents: "none",
} as const;
const POSTER_SNOW_STYLE = {
  position: "absolute",
  top: -13,
  left: 0,
  width: 60,
  height: 18,
  pointerEvents: "none",
} as const;

// Absolute artwork inside a zero-basis spacer never takes width from the text.
export const ChristmasSpacer = memo(function ChristmasSpacer({
  art,
}: {
  art: keyof typeof ornaments;
}) {
  if (!useChristmas()) return null;
  return (
    <View
      pointerEvents='none'
      accessibilityElementsHidden
      style={SPACER_VIEW_STYLE}
    >
      <Image
        source={ornaments[art]}
        fadeDuration={0}
        resizeMode='contain'
        style={{
          position: "absolute",
          width: "100%",
          maxWidth: ORNAMENT_MAX_WIDTH[art],
          height: 26,
          right: 0,
          bottom: -6,
        }}
      />
    </View>
  );
});

export const ChristmasLights = memo(function ChristmasLights() {
  if (!useChristmas()) return null;
  return (
    <Image
      accessible={false}
      fadeDuration={0}
      source={LIGHTS_IMAGE}
      resizeMode='stretch'
      style={LIGHTS_STYLE}
    />
  );
});

export const ChristmasHat = memo(function ChristmasHat() {
  if (!useChristmas()) return null;
  return (
    <Image
      accessible={false}
      fadeDuration={0}
      source={HAT_IMAGE}
      style={HAT_STYLE}
    />
  );
});

export const PosterSnow = memo(function PosterSnow() {
  if (!useChristmas()) return null;
  return (
    <Image
      accessible={false}
      fadeDuration={0}
      source={ornaments.snow}
      style={POSTER_SNOW_STYLE}
    />
  );
});
