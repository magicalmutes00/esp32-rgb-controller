import React, { useMemo } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '../ThemeContext';
import type { ConnectionStatus } from '../hooks/useBLEController';
import type { Theme } from '../theme';

type Props = {
  status: ConnectionStatus;
  isBluetoothOn?: boolean;
};

const LABELS: Record<ConnectionStatus, string> = {
  idle: 'Ready',
  scanning: 'Scanning…',
  connecting: 'Connecting…',
  connected: 'Connected',
  disconnected: 'Disconnected',
};

/** Small status chip: colored dot + label, spinner while busy. */
export function StatusPill({ status, isBluetoothOn = true }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  const busy = status === 'scanning' || status === 'connecting';

  let tint: string = theme.textMuted;
  if (!isBluetoothOn) {
    tint = theme.danger;
  } else if (status === 'connected') {
    tint = theme.success;
  } else if (busy) {
    tint = theme.accent;
  } else if (status === 'disconnected') {
    tint = theme.warning;
  }

  const label = !isBluetoothOn ? 'Bluetooth off' : LABELS[status];

  return (
    <View style={styles.pill}>
      {busy ? (
        <ActivityIndicator size="small" color={tint} />
      ) : (
        <View style={[styles.dot, { backgroundColor: tint }]} />
      )}
      <Text style={[styles.label, { color: tint }]}>{label}</Text>
    </View>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    pill: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: theme.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.border,
    },
    dot: {
      width: 8,
      height: 8,
      borderRadius: 4,
    },
    label: {
      marginLeft: 6,
      fontSize: 12,
      fontWeight: '600',
      letterSpacing: 0.3,
    },
  });
