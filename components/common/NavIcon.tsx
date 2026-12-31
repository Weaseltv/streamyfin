import Svg, { Path } from "react-native-svg";

/**
 * WeaselPlex TV's sidebar icons (`app/src/weaselfin/res/drawable/ic_nav_*.xml`
 * in the Wholphin repo): bold outlines on a 24 grid, 2.4 stroke, round caps
 * and joins, no fill. Same paths, so the phone and the TV draw the same icons.
 */
const NAV_ICON_PATHS = {
  home: ["M3,10 L12,2 L21,10 V21 H15 V14 H9 V21 H3 Z"],
  search: ["M16,16 L22,22", "M19,10 A9,9 0,1 1,1,10 A9,9 0,1 1,19,10"],
  favorites: [
    "M12,21 C8,18 2,14 2,8 C2,2 9,1 12,6 C15,1 22,2 22,8 C22,14 16,18 12,21 Z",
  ],
  requests: [
    "M17,17 L22,22",
    "M19,10 A9,9 0,1 1,1,10 A9,9 0,1 1,19,10",
    "M6,10 H14 M10,6 V14",
  ],
  collections: ["M3,20 V5 H9 L12,8 H20 V11", "M3,20 L6,11 H22 L19,20 Z"],
} as const;

export type NavIconName = keyof typeof NAV_ICON_PATHS;

export const NavIcon: React.FC<{
  name: NavIconName;
  color: string;
  size?: number;
}> = ({ name, color, size = 24 }) => (
  <Svg width={size} height={size} viewBox='0 0 24 24' fill='none'>
    {NAV_ICON_PATHS[name].map((d) => (
      <Path
        key={d}
        d={d}
        stroke={color}
        strokeWidth={2.4}
        strokeLinecap='round'
        strokeLinejoin='round'
      />
    ))}
  </Svg>
);
