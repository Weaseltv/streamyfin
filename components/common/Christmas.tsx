import { Image } from "expo-image";
import {
  createContext,
  type PropsWithChildren,
  useContext,
  useEffect,
  useState,
} from "react";
import { AppState, Platform, View } from "react-native";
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

// Absolute artwork inside a zero-basis spacer never takes width from the text.
export function ChristmasSpacer({ art }: { art: keyof typeof ornaments }) {
  if (!useChristmas()) return null;
  return (
    <View
      pointerEvents='none'
      accessibilityElementsHidden
      style={{ flex: 1, height: 0 }}
    >
      <Image
        source={ornaments[art]}
        contentFit='contain'
        contentPosition='right'
        style={{
          position: "absolute",
          width: "100%",
          maxWidth: 54,
          height: 26,
          right: 0,
          bottom: -6,
        }}
      />
    </View>
  );
}

export function ChristmasLights() {
  if (!useChristmas()) return null;
  return (
    <Image
      accessible={false}
      pointerEvents='none'
      source={require("@/assets/images/christmas/Lights.png")}
      contentFit='fill'
      style={{ position: "absolute", top: 0, left: 0, right: 0, height: 12 }}
    />
  );
}

export function ChristmasHat() {
  if (!useChristmas()) return null;
  return (
    <Image
      accessible={false}
      pointerEvents='none'
      source={require("@/assets/images/christmas/Hat.png")}
      style={{ position: "absolute", top: -8, left: 2, width: 22, height: 15 }}
    />
  );
}

export function PosterSnow() {
  if (!useChristmas()) return null;
  return (
    <Image
      accessible={false}
      pointerEvents='none'
      source={ornaments.snow}
      style={{ position: "absolute", top: -13, left: 0, width: 60, height: 18 }}
    />
  );
}
