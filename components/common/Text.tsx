import {
  Platform,
  Text as RNText,
  type TextProps as RNTextProps,
  type StyleProp,
  StyleSheet,
  type TextStyle,
} from "react-native";
import { NeonBoard } from "@/constants/Colors";
import {
  FontFace,
  INLINE_TEXT_SCALE,
  MAX_FONT_SCALE,
  Type,
  type TypeVariant,
} from "@/constants/neon";

export interface TextProps extends RNTextProps {
  /** Neon Board type role. Defaults to Exo 2 body in `text`. */
  variant?: TypeVariant;
  /** Hex colour for the text; eyebrows and tallies take the page accent. */
  accent?: string;
  /** Secondary copy in `mid`. */
  muted?: boolean;
  className?: string;
  style?: StyleProp<TextStyle>;
}

const TV_WHITE_STYLE: TextStyle = { color: "white" };
const colorStyleCache = new Map<string, TextStyle>();

const getColorStyle = (color: string): TextStyle => {
  let cached = colorStyleCache.get(color);
  if (!cached) {
    cached = { color };
    colorStyleCache.set(color, cached);
  }
  return cached;
};

const hasInlineFontSizing = (style: unknown): boolean => {
  if (!style) return false;
  if (Array.isArray(style)) {
    for (let i = 0; i < style.length; i++) {
      if (hasInlineFontSizing(style[i])) return true;
    }
    return false;
  }
  if (typeof style === "object") {
    const candidate = style as TextStyle;
    return (
      candidate.fontSize !== undefined || candidate.lineHeight !== undefined
    );
  }
  // Numeric registered style ID: fall back to StyleSheet.flatten.
  return true;
};

/** Draws a caller's one-off `fontSize` / `lineHeight` at the enlarged scale. */
const scaleInline = (style: StyleProp<TextStyle>): StyleProp<TextStyle> => {
  if (!style) return undefined;
  if (!hasInlineFontSizing(style)) return style;
  const flat = StyleSheet.flatten(style);
  if (!flat || (flat.fontSize === undefined && flat.lineHeight === undefined))
    return style;
  return {
    ...flat,
    ...(flat.fontSize !== undefined && {
      fontSize: Math.round(flat.fontSize * INLINE_TEXT_SCALE),
    }),
    ...(flat.lineHeight !== undefined && {
      lineHeight: Math.round(flat.lineHeight * INLINE_TEXT_SCALE),
    }),
  };
};

/**
 * The app's text primitive: Exo 2 for copy, buttons, counts and numerals,
 * Audiowide uppercase for titles and section heads, as on WeaselPlex TV. Font scaling
 * is on, capped at 1.3x; fixed frames (tab bar, guide, timecodes) opt out
 * with `allowFontScaling={false}` at the call site.
 */
export function Text({
  variant,
  accent,
  muted,
  style,
  ...otherProps
}: TextProps) {
  if (Platform.isTV) {
    return (
      <RNText
        allowFontScaling={false}
        style={style ? [TV_WHITE_STYLE, style] : TV_WHITE_STYLE}
        {...otherProps}
      />
    );
  }

  const role: TextStyle | undefined = variant ? Type[variant] : undefined;
  const color =
    accent ??
    (muted
      ? NeonBoard.mid
      : variant === "numeral"
        ? NeonBoard.low
        : NeonBoard.text);
  const colorStyle = getColorStyle(color);
  const scaledStyle = scaleInline(style);
  const baseStyle: TextStyle = role?.fontFamily ? role : FontFace.body;

  return (
    <RNText
      allowFontScaling
      maxFontSizeMultiplier={MAX_FONT_SCALE}
      style={
        scaledStyle
          ? [baseStyle, colorStyle, scaledStyle]
          : [baseStyle, colorStyle]
      }
      {...otherProps}
    />
  );
}
