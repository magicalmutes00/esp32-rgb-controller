import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  PanResponder,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';

import { useTheme } from '../ThemeContext';
import type { Theme } from '../theme';

/**
 * Horizontal hue strip (0-360 deg) built from plain Views.
 *
 * A true circular HSV wheel needs a canvas/SVG layer; 48 pre-colored segments
 * give the same affordance with zero extra dependencies and no per-frame JS.
 */
const HUE_STEPS = 48;
const HUE_COLORS = Array.from(
  { length: HUE_STEPS },
  (_, index) => `hsl(${Math.round((index / HUE_STEPS) * 360)}, 100%, 50%)`,
);

type Props = {
  hue: number;
  disabled?: boolean;
  onChange: (hue: number) => void;
};

export function HueBar({ hue, disabled = false, onChange }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  const [width, setWidth] = useState(0);
  const widthRef = useRef(0);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    widthRef.current = nextWidth;
    setWidth(nextWidth);
  }, []);

  const emitHue = useCallback((x: number) => {
    const usableWidth = widthRef.current;
    if (usableWidth <= 0) {
      return;
    }
    const ratio = Math.min(1, Math.max(0, x / usableWidth));
    onChangeRef.current(Math.round(ratio * 359));
  }, []);

  // PanResponder is created once; it reads the latest values through refs so
  // the gesture never goes stale while the finger is down.
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !disabledRef.current,
        onMoveShouldSetPanResponder: () => !disabledRef.current,
        onPanResponderGrant: event => {
          emitHue(event.nativeEvent.locationX);
        },
        onPanResponderMove: event => {
          emitHue(event.nativeEvent.locationX);
        },
      }),
    [emitHue],
  );

  const thumbLeft = width > 0 ? (hue / 360) * width : 0;

  return (
    <View>
      <View
        style={[styles.track, disabled && styles.trackDisabled]}
        onLayout={handleLayout}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="Hue"
        accessibilityValue={{ min: 0, max: 359, now: Math.round(hue) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={event => {
          if (disabled) {
            return;
          }
          const delta = event.nativeEvent.actionName === 'increment' ? 10 : -10;
          onChange((hue + delta + 360) % 360);
        }}
        {...responder.panHandlers}
      >
        <View style={styles.segments} pointerEvents="none">
          {HUE_COLORS.map(color => (
            <View key={color} style={[styles.segment, { backgroundColor: color }]} />
          ))}
        </View>

        {width > 0 && (
          <View
            pointerEvents="none"
            style={[styles.thumb, { left: thumbLeft - THUMB_SIZE / 2 }]}
          />
        )}
      </View>

      <View style={styles.legend}>
        <Text style={styles.legendText}>Hue</Text>
        <Text style={styles.legendValue}>{Math.round(hue)}°</Text>
      </View>
    </View>
  );
}

const THUMB_SIZE = 26;

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    track: {
      height: 44,
      borderRadius: 22,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: theme.border,
      justifyContent: 'center',
    },
    trackDisabled: {
      opacity: 0.4,
    },
    segments: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      flexDirection: 'row',
    },
    segment: {
      flex: 1,
    },
    thumb: {
      position: 'absolute',
      width: THUMB_SIZE,
      height: THUMB_SIZE,
      borderRadius: THUMB_SIZE / 2,
      borderWidth: 3,
      borderColor: '#FFFFFF',
      backgroundColor: 'transparent',
      shadowColor: '#000000',
      shadowOpacity: 0.5,
      shadowRadius: 4,
      shadowOffset: { width: 0, height: 1 },
      elevation: 4,
    },
    legend: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: 6,
    },
    legendText: {
      color: theme.textMuted,
      fontSize: 12,
      letterSpacing: 0.6,
      textTransform: 'uppercase',
    },
    legendValue: {
      color: theme.textMuted,
      fontSize: 12,
      fontVariant: ['tabular-nums'],
    },
  });
