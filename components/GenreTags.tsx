// GenreTags.tsx
import type { BlurViewProps } from "expo-blur";
import type React from "react";
import { type ComponentType, memo } from "react";
import {
  Platform,
  type StyleProp,
  type TextStyle,
  View,
  type ViewProps,
} from "react-native";
import { NeonBoard } from "@/constants/Colors";
import { useScaledTVTypography } from "@/constants/TVTypography";
import { Text } from "./common/Text";

const TVBlurView: ComponentType<BlurViewProps> | null = Platform.isTV
  ? (require("expo-blur") as typeof import("expo-blur")).BlurView
  : null;

interface TagProps {
  tags?: string[];
  textClass?: ViewProps["className"];
}

type SingleTagProps = {
  text: string;
  textClass?: ViewProps["className"];
  textStyle?: StyleProp<TextStyle>;
  /** Hairline and label colour. Defaults to `mid`. */
  borderTint?: string;
} & ViewProps;

const TVTag: React.FC<{ text: string }> = memo(function TVTag({ text }) {
  const typography = useScaledTVTypography();
  const content = (
    <View
      style={{
        paddingHorizontal: 16,
        paddingVertical: 10,
        backgroundColor: "rgba(0,0,0,0.3)",
      }}
    >
      <Text style={{ fontSize: typography.callout, color: "#E5E7EB" }}>
        {text}
      </Text>
    </View>
  );

  if (!TVBlurView) return content;

  return (
    <TVBlurView
      intensity={10}
      tint='light'
      style={{
        borderRadius: 8,
        overflow: "hidden",
      }}
    >
      {content}
    </TVBlurView>
  );
});

const PhoneTag: React.FC<SingleTagProps> = memo(function PhoneTag({
  text,
  textClass,
  textStyle,
  borderTint,
  ...props
}) {
  const tone = borderTint ?? NeonBoard.mid;
  return (
    <View
      style={{
        height: 18,
        paddingHorizontal: 6,
        justifyContent: "center",
        borderWidth: 1,
        borderColor: tone,
      }}
      {...props}
    >
      <Text
        variant='badge'
        allowFontScaling={false}
        className={textClass}
        style={[{ color: tone }, textStyle]}
      >
        {text}
      </Text>
    </View>
  );
});

export const Tag: React.FC<SingleTagProps> = memo(function Tag(props) {
  if (Platform.isTV) return <TVTag text={props.text} />;
  return <PhoneTag {...props} />;
});

export const Tags: React.FC<
  TagProps & { tagProps?: ViewProps; accent?: string } & ViewProps
> = memo(function Tags({ tags, textClass, tagProps, accent, ...props }) {
  if (!tags || tags.length === 0) return null;

  return (
    <View
      className={`flex flex-row flex-wrap ${props.className}`}
      style={{ gap: Platform.isTV ? 12 : 6 }}
      {...props}
    >
      {tags.map((tag, idx) => (
        <View key={idx}>
          <Tag
            key={idx}
            textClass={textClass}
            text={tag}
            borderTint={accent}
            {...tagProps}
          />
        </View>
      ))}
    </View>
  );
});

export const GenreTags: React.FC<{ genres?: string[]; accent?: string }> = memo(
  function GenreTags({ genres, accent }) {
    return (
      <View className='mt-2'>
        <Tags tags={genres} accent={accent} />
      </View>
    );
  },
);
