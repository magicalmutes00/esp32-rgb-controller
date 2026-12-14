import React, { useEffect, useMemo } from 'react';
import { BackHandler, StatusBar, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

/* eslint-disable no-void -- onPress handlers are intentionally fire-and-forget */

import { useBLEController } from './src/hooks/useBLEController';
import { ControlScreen } from './src/screens/ControlScreen';
import { ScanScreen } from './src/screens/ScanScreen';
import { ThemeProvider, useTheme } from './src/ThemeContext';
import type { Theme } from './src/theme';

/**
 * App shell.
 *
 * There is deliberately no navigation library: the app has exactly two screens
 * and the only thing that decides which one is visible is BLE connection state.
 */
function App() {
  return (
    <ThemeProvider>
      <SafeAreaProvider>
        <AppFrame />
      </SafeAreaProvider>
    </ThemeProvider>
  );
}

/** Paints the themed background and keeps the status bar in sync with the mode. */
function AppFrame() {
  const { theme, mode } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  return (
    <>
      <StatusBar barStyle={mode === 'dark' ? 'light-content' : 'dark-content'} />
      <View style={styles.root}>
        <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
          <AppShell />
        </SafeAreaView>
      </View>
    </>
  );
}

function AppShell() {
  const {
    status,
    devices,
    connectedDevice,
    error,
    isBluetoothOn,
    reconnectTarget,
    scanForDevices,
    connectToDevice,
    reconnect,
    sendLedState,
    disconnect,
    clearError,
  } = useBLEController();

  const isConnected = status === 'connected' && connectedDevice !== null;

  // Android hardware back: while controlling the strip, "back" means "go
  // home" (disconnect) instead of closing the app.
  useEffect(() => {
    if (!isConnected) {
      return;
    }

    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      void disconnect();
      return true;
    });

    return () => subscription.remove();
  }, [isConnected, disconnect]);

  if (isConnected) {
    const name =
      connectedDevice.name ??
      connectedDevice.localName ??
      reconnectTarget?.name ??
      'ESP32-RGB';

    return (
      <ControlScreen
        deviceName={name}
        error={error}
        sendLedState={sendLedState}
        onDisconnect={disconnect}
        onDismissError={clearError}
      />
    );
  }

  return (
    <ScanScreen
      status={status}
      devices={devices}
      error={error}
      isBluetoothOn={isBluetoothOn}
      reconnectTarget={reconnectTarget}
      onScan={() => {
        void scanForDevices();
      }}
      onConnect={device => {
        void connectToDevice(device);
      }}
      onReconnect={() => {
        void reconnect();
      }}
      onDismissError={clearError}
    />
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: theme.bg,
    },
    safe: {
      flex: 1,
    },
  });

export default App;
