import React, { useMemo } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { StatusPill } from '../components/StatusPill';
import { PrimaryButton } from '../components/PrimaryButton';
import { Notice } from '../components/Notice';
import { ThemeToggle } from '../components/ThemeToggle';
import { BLE_CONFIG } from '../config/ble';
import type { ConnectionStatus } from '../hooks/useBLEController';
import { useTheme } from '../ThemeContext';
import type { Theme } from '../theme';
import type { Device } from 'react-native-ble-plx';

type Props = {
  status: ConnectionStatus;
  devices: Device[];
  error: string | null;
  isBluetoothOn: boolean;
  reconnectTarget: { id: string; name: string } | null;
  onScan: () => void;
  onConnect: (device: Device) => void;
  onReconnect: () => void;
  onDismissError: () => void;
};

/** "Find your controller" screen. No navigation library - App swaps screens. */
export function ScanScreen({
  status,
  devices,
  error,
  isBluetoothOn,
  reconnectTarget,
  onScan,
  onConnect,
  onReconnect,
  onDismissError,
}: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  const scanning = status === 'scanning';
  const connecting = status === 'connecting';

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.title}>ESP32 RGB</Text>
          <Text style={styles.subtitle}>
            Connect to your LED controller over Bluetooth Low Energy.
          </Text>
        </View>
        <View style={styles.headerActions}>
          <StatusPill status={status} isBluetoothOn={isBluetoothOn} />
          <ThemeToggle />
        </View>
      </View>

      {error ? <Notice message={error} onDismiss={onDismissError} /> : null}

      <PrimaryButton
        label={scanning ? 'Scanning…' : 'Scan for devices'}
        onPress={onScan}
        loading={scanning}
        disabled={connecting || !isBluetoothOn}
      />

      {reconnectTarget && !scanning ? (
        <PrimaryButton
          label={`Reconnect to ${reconnectTarget.name}`}
          variant="secondary"
          onPress={onReconnect}
          loading={connecting}
          disabled={scanning}
          style={styles.secondaryButton}
        />
      ) : null}

      <View style={styles.listHeader}>
        <Text style={styles.listTitle}>
          {devices.length > 0
            ? `${devices.length} device${devices.length === 1 ? '' : 's'} found`
            : 'Devices'}
        </Text>
        <Text style={styles.filterHint}>
          Filter: “{BLE_CONFIG.deviceNamePrefix}” or matching service UUID
        </Text>
      </View>

      <FlatList
        data={devices}
        keyExtractor={item => item.id}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          <View style={styles.empty}>
            {scanning || connecting ? (
              <>
                <ActivityIndicator color={theme.accent} />
                <Text style={styles.emptyText}>
                  {connecting ? 'Connecting…' : 'Looking for nearby controllers…'}
                </Text>
              </>
            ) : (
              <>
                <Text style={styles.emptyTitle}>No devices yet</Text>
                <Text style={styles.emptyText}>
                  Power on the ESP32, then tap “Scan for devices”.
                </Text>
              </>
            )}
          </View>
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() => onConnect(item)}
            disabled={connecting}
            accessibilityRole="button"
            accessibilityLabel={`Connect to ${item.name ?? item.id}`}
            style={({ pressed }) => [
              styles.deviceRow,
              pressed && styles.deviceRowPressed,
              connecting && styles.deviceRowDisabled,
            ]}
          >
            <View style={styles.deviceInfo}>
              <Text style={styles.deviceName} numberOfLines={1}>
                {item.name ?? item.localName ?? 'Unnamed device'}
              </Text>
              <Text style={styles.deviceId} numberOfLines={1}>
                {item.id}
              </Text>
            </View>
            <Text style={styles.rssi}>
              {typeof item.rssi === 'number' ? `${item.rssi} dBm` : ''}
            </Text>
          </Pressable>
        )}
      />

      <Text style={styles.footer}>
        Tip: the controller must be advertising. If it is already paired in
        Android settings, unpair it there first.
      </Text>
    </View>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    container: {
      flex: 1,
      paddingHorizontal: 20,
      paddingTop: 16,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      marginBottom: 20,
      gap: 12,
    },
    headerText: {
      flex: 1,
    },
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    title: {
      color: theme.text,
      fontSize: 30,
      fontWeight: '800',
      letterSpacing: -0.5,
    },
    subtitle: {
      color: theme.textMuted,
      fontSize: 13,
      lineHeight: 19,
      marginTop: 6,
    },
    secondaryButton: {
      marginTop: 10,
    },
    listHeader: {
      marginTop: 24,
      marginBottom: 10,
    },
    listTitle: {
      color: theme.text,
      fontSize: 15,
      fontWeight: '700',
    },
    filterHint: {
      color: theme.textMuted,
      fontSize: 11,
      marginTop: 4,
    },
    listContent: {
      flexGrow: 1,
      paddingBottom: 16,
    },
    deviceRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 14,
      paddingHorizontal: 16,
      borderRadius: theme.radius,
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.border,
      marginBottom: 10,
      gap: 12,
    },
    deviceRowPressed: {
      backgroundColor: theme.surfaceMuted,
    },
    deviceRowDisabled: {
      opacity: 0.5,
    },
    deviceInfo: {
      flex: 1,
    },
    deviceName: {
      color: theme.text,
      fontSize: 15,
      fontWeight: '700',
    },
    deviceId: {
      color: theme.textMuted,
      fontSize: 11,
      marginTop: 2,
    },
    rssi: {
      color: theme.textMuted,
      fontSize: 12,
      fontVariant: ['tabular-nums'],
    },
    empty: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 48,
      paddingHorizontal: 16,
      gap: 10,
    },
    emptyTitle: {
      color: theme.text,
      fontSize: 16,
      fontWeight: '700',
    },
    emptyText: {
      color: theme.textMuted,
      fontSize: 13,
      textAlign: 'center',
      lineHeight: 19,
    },
    footer: {
      color: theme.textMuted,
      fontSize: 11,
      lineHeight: 16,
      paddingVertical: 12,
    },
  });
