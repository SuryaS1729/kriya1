import React from "react";
import { Canvas, BlurMask, Group } from "react-native-skia";
import { StyleSheet, useWindowDimensions } from "react-native";
import { useIsScreenFocused } from "../lib/useIsScreenFocused";
import BlurCircle from "./BlurCircle";

const CIRCLE_INDICES = [0, 1, 2, 3, 4, 5] as const;

type BlurBackgroundProps = {
  /** Brighter, more saturated orbs — used on onboarding. */
  vivid?: boolean;
};

const BlurBackground: React.FC<BlurBackgroundProps> = ({ vivid = false }) => {
  const { width, height } = useWindowDimensions();
  const isFocused = useIsScreenFocused();
  const r = width / 2.5;
  const step = height / CIRCLE_INDICES.length;

  return (
    <Canvas style={styles.background}>
      <Group>
        <BlurMask blur={60} style="normal" />
        {CIRCLE_INDICES.map((index) => (
          <BlurCircle
            key={index}
            cx={index % 2 ? width : 0}
            cy={step * index}
            r={r}
            delay={index * 1000}
            vivid={vivid}
            active={isFocused}
          />
        ))}
      </Group>
    </Canvas>
  );
};

const styles = StyleSheet.create({
  background: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
});

export default BlurBackground;