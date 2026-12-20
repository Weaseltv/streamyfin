import { Feather, Ionicons, MaterialIcons } from "@expo/vector-icons";
import { memo } from "react";
import {
  type ColorValue,
  Platform,
  Text as RNText,
  type StyleProp,
  StyleSheet,
  type TextStyle,
} from "react-native";

const IS_ANDROID = Platform.OS === "android";

type BaseIconProps<Name extends string> = {
  name: Name;
  size?: number;
  color?: ColorValue;
  style?: StyleProp<TextStyle>;
};

const styles = StyleSheet.create({
  ionicons: {
    fontFamily: "ionicons",
    fontWeight: "normal",
    fontStyle: "normal",
  },
  feather: {
    fontFamily: "feather",
    fontWeight: "normal",
    fontStyle: "normal",
  },
  material: {
    fontFamily: "material",
    fontWeight: "normal",
    fontStyle: "normal",
  },
});

const glyphFor = (
  glyphMap: Record<string, string | number>,
  name: string,
): string => {
  const glyph = glyphMap[name];
  if (typeof glyph === "number") return String.fromCodePoint(glyph);
  if (typeof glyph === "string" && glyph.length > 0) return glyph;
  return "?";
};

/**
 * Zero-overhead Android icon primitives backed by the `ionicons`, `feather`,
 * and `material` fonts embedded natively in `app.json` (`expo-font`
 * `android.fonts`). On Android this bypasses `@expo/vector-icons`'s double
 * React class-component wrapper (`Font.isLoaded`, `componentDidMount`, ref
 * callbacks) with pixel-identical glyph output and style precedence. On
 * iOS/web it delegates directly to `@expo/vector-icons`.
 */
export const FastIonicons = memo(function FastIonicons({
  name,
  size = 24,
  color = "white",
  style,
}: BaseIconProps<keyof typeof Ionicons.glyphMap>) {
  if (!IS_ANDROID) {
    return <Ionicons name={name} size={size} color={color} style={style} />;
  }
  return (
    <RNText
      allowFontScaling={false}
      selectable={false}
      style={
        style
          ? [{ fontSize: size, color }, style, styles.ionicons]
          : [{ fontSize: size, color }, styles.ionicons]
      }
    >
      {glyphFor(Ionicons.glyphMap, name)}
    </RNText>
  );
});

export const FastFeather = memo(function FastFeather({
  name,
  size = 24,
  color = "white",
  style,
}: BaseIconProps<keyof typeof Feather.glyphMap>) {
  if (!IS_ANDROID) {
    return <Feather name={name} size={size} color={color} style={style} />;
  }
  return (
    <RNText
      allowFontScaling={false}
      selectable={false}
      style={
        style
          ? [{ fontSize: size, color }, style, styles.feather]
          : [{ fontSize: size, color }, styles.feather]
      }
    >
      {glyphFor(Feather.glyphMap, name)}
    </RNText>
  );
});

export const FastMaterialIcons = memo(function FastMaterialIcons({
  name,
  size = 24,
  color = "white",
  style,
}: BaseIconProps<keyof typeof MaterialIcons.glyphMap>) {
  if (!IS_ANDROID) {
    return (
      <MaterialIcons name={name} size={size} color={color} style={style} />
    );
  }
  return (
    <RNText
      allowFontScaling={false}
      selectable={false}
      style={
        style
          ? [{ fontSize: size, color }, style, styles.material]
          : [{ fontSize: size, color }, styles.material]
      }
    >
      {glyphFor(MaterialIcons.glyphMap, name)}
    </RNText>
  );
});
