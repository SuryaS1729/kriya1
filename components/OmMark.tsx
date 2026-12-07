// A hand-drawn, flowing ॐ: one continuous sweep for the "3", a tail that
// grows out of it, then the crescent and bindu. Monoline with round caps so
// it reads as a brush stroke rather than a font glyph. 100×100 viewBox.
import Svg, { Circle, Path } from 'react-native-svg';
import type { StyleProp, ViewStyle } from 'react-native';

const STROKES = [
  'M 17 31 C 21 17 43 15 45 29 C 47 41 37 46 26 46 C 48 44 60 57 52 71 C 44 84 18 86 11 71',
  'M 26 46 C 46 46 56 34 70 36 C 86 39 86 70 66 84 C 60 88 55 86 57 81',
  'M 50 21 C 58 31 75 31 84 18',
];

export function OmMark({
  size,
  color,
  strokeWidth = 5.5,
  style,
}: {
  size: number;
  color: string;
  strokeWidth?: number; // in viewBox units
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" style={style} pointerEvents="none">
      {STROKES.map(d => (
        <Path
          key={d}
          d={d}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
      <Circle cx={67} cy={10} r={3.4} fill={color} />
    </Svg>
  );
}
