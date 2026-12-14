import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { useTheme } from '../ThemeContext';

const ICON_SIZE = 20;
const SUN_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];

/**
 * Sun/moon icon button that flips the app between light and dark themes.
 *
 * The icons are drawn with plain Views (a circle plus rays for the sun, two
 * overlapping circles for the moon) so no icon font or SVG dependency is
 * needed. The moon's "carve-out" circle is painted with the button background
 * color, which is why it is passed in rather than hard-coded.
 */
export function ThemeToggle() {
  const { theme, mode, toggleTheme } = useTheme();
  const isDark = mode === 'dark';

  return (
    <Pressable
      onPress={toggleTheme}
      hitSlop={8}
      accessibilityRole="switch"
      accessibilityLabel={
        isDark ? 'Switch to light theme' : 'Switch to dark theme'
      }
      accessibilityState={{ checked: isDark }}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: theme.surfaceMuted,
          borderColor: theme.border,
          opacity: pressed ? 0.7 : 1,
        },
      ]}
    >
      {isDark ? (
        <MoonIcon color={theme.text} carve={theme.surfaceMuted} />
      ) : (
        <SunIcon color={theme.text} />
      )}
    </Pressable>
  );
}

function SunIcon({ color }: { color: string }) {
  return (
    <View style={styles.icon}>
      <View style={[styles.sunCore, { backgroundColor: color }]} />
      {SUN_ANGLES.map(angle => (
        <View
          key={angle}
          style={[styles.rayRing, { transform: [{ rotate: `${angle}deg` }] }]}
        >
          <View style={[styles.ray, { backgroundColor: color }]} />
        </View>
      ))}
    </View>
  );
}

function MoonIcon({ color, carve }: { color: string; carve: string }) {
  return (
    <View style={styles.icon}>
      <View style={[styles.moon, { backgroundColor: color }]} />
      <View style={[styles.moonCarve, { backgroundColor: carve }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: {
    width: ICON_SIZE,
    height: ICON_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sunCore: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  rayRing: {
    position: 'absolute',
    width: ICON_SIZE,
    height: ICON_SIZE,
    alignItems: 'center',
  },
  ray: {
    width: 2,
    height: 4,
    borderRadius: 1,
    marginTop: 1,
  },
  moon: {
    position: 'absolute',
    top: 2.5,
    left: 2.5,
    width: 15,
    height: 15,
    borderRadius: 8,
  },
  moonCarve: {
    position: 'absolute',
    top: 0,
    left: 7,
    width: 12,
    height: 12,
    borderRadius: 6,
  },
});
