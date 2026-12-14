import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useTheme } from '../ThemeContext';
import type { Theme } from '../theme';

type Props = {
  message: string;
  tone?: 'error' | 'warning';
  onDismiss?: () => void;
};

/** Inline message bar for errors / "Bluetooth is off" warnings. */
export function Notice({ message, tone = 'error', onDismiss }: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  const tint = tone === 'warning' ? theme.warning : theme.danger;

  return (
    <View style={[styles.container, { borderColor: tint }]}>
      <Text style={[styles.message, { color: tint }]}>{message}</Text>
      {onDismiss ? (
        <Pressable
          onPress={onDismiss}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Dismiss message"
        >
          <Text style={[styles.dismiss, { color: tint }]}>Dismiss</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    container: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderRadius: 12,
      borderWidth: 1,
      backgroundColor: theme.surface,
      marginBottom: 12,
      gap: 12,
    },
    message: {
      flex: 1,
      fontSize: 13,
      lineHeight: 18,
    },
    dismiss: {
      fontSize: 12,
      fontWeight: '700',
      textTransform: 'uppercase',
      letterSpacing: 0.6,
    },
  });
