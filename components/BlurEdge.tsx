import React from "react";
import { LinearGradient } from "expo-linear-gradient";
import { StyleProp, ViewStyle } from "react-native";

interface BlurEdgeProps {
  enabled?: boolean;
  height: number;
  colors: readonly [string, string, ...string[]] | string[];
  style?: StyleProp<ViewStyle>;
}

const START = { x: 0, y: 0 } as const;
const END = { x: 0, y: 1 } as const;

const BlurEdge: React.FC<BlurEdgeProps> = ({
  enabled = true,
  height,
  colors,
  style,
}) => {
  if (!enabled || colors.length < 2) {
    return null;
  }

  return (
    <LinearGradient
      colors={colors as [string, string, ...string[]]}
      start={START}
      end={END}
      style={[style, { height }]}
      pointerEvents="none"
    />
  );
};

export default BlurEdge;