import Slider from '@react-native-community/slider';
import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useTheme } from '../ThemeContext';
import type { Theme } from '../theme';

type Props = {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  tint?: string;
  disabled?: boolean;
  /** How the numeric readout is formatted - defaults to a rounded integer. */
  format?: (value: number) => string;
};

/**
 * One labelled slider row. Used for the Saturation/Value controls and for the
 * three raw R/G/B channels.
 */
export function SliderRow({
  label,
  value,
  onChange,
  min = 0,
  max = 255,
  step = 1,
  tint,
  disabled = false,
  format = v => String(Math.round(v)),
}: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);
  const trackTint = tint ?? theme.accent;

  return (
    <View style={styles.row}>
      <View style={styles.header}>
        <Text style={styles.label}>{label}</Text>
        <Text style={styles.value}>{format(value)}</Text>
      </View>
      <Slider
        style={styles.slider}
        minimumValue={min}
        maximumValue={max}
        step={step}
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        minimumTrackTintColor={trackTint}
        maximumTrackTintColor={theme.track}
        thumbTintColor={trackTint}
      />
    </View>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    row: {
      marginBottom: 12,
    },
    header: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 2,
    },
    label: {
      color: theme.text,
      fontSize: 13,
      fontWeight: '600',
      letterSpacing: 0.4,
    },
    value: {
      color: theme.textMuted,
      fontSize: 12,
      fontVariant: ['tabular-nums'],
    },
    slider: {
      width: '100%',
      height: 36,
    },
  });
