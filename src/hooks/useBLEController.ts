import { useCallback, useEffect, useRef, useState } from 'react';
import { PermissionsAndroid, Platform } from 'react-native';
import {
  BleErrorCode,
  BleManager,
  State,
  type BleError,
  type Characteristic,
  type Device,
  type Subscription,
} from 'react-native-ble-plx';
/* eslint-disable no-void -- async GATT calls are fired without awaiting the UI */
import {
  BLE_CONFIG,
  DEFAULT_EFFECT,
  DEFAULT_SPEED,
  encodeLedState,
  type LedState,
} from '../config/ble';
import { clampByte, type RGB } from '../utils/color';

export type ConnectionStatus =
  | 'idle' // nothing going on
  | 'scanning' // looking for devices
  | 'connecting' // linking + discovering services
  | 'connected' // ready to write colors
  | 'disconnected'; // was connected, link dropped / user disconnected

export interface BLEController {
  status: ConnectionStatus;
  devices: Device[];
  connectedDevice: Device | null;
  error: string | null;
  isBluetoothOn: boolean;
  reconnectTarget: { id: string; name: string } | null;
  scanForDevices: () => Promise<void>;
  connectToDevice: (device: Device) => Promise<void>;
  reconnect: () => Promise<void>;
  /** Convenience for static colors: sends `{ color, effect: 0, speed: 50 }`. */
  sendColor: (r: number, g: number, b: number) => void;
  /** Send a full LED state (effect + color + speed) in one BLE write. */
  sendLedState: (state: LedState) => void;
  disconnect: () => Promise<void>;
  clearError: () => void;
}

/* -------------------------------------------------------------------------- */
/* Platform helpers                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Android needs runtime permission before it will hand over scan results.
 *
 * - Android 12+ (API 31+): BLUETOOTH_SCAN + BLUETOOTH_CONNECT
 * - Android 6-11:          ACCESS_FINE_LOCATION (BLE scans count as location)
 *
 * iOS shows its own prompt driven by Info.plist, so there is nothing to ask.
 */
async function requestAndroidPermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') {
    return true;
  }

  const apiLevel = Number(Platform.Version);
  const permissions =
    apiLevel >= 31
      ? [
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
        ]
      : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];

  const results = await PermissionsAndroid.requestMultiple(
    permissions as Parameters<typeof PermissionsAndroid.requestMultiple>[0],
  );

  return permissions.every(
    permission => results[permission] === PermissionsAndroid.RESULTS.GRANTED,
  );
}

/** Turn the library's numeric error codes into messages a human can act on. */
function describeBleError(error: unknown): string {
  const bleError = error as (Partial<BleError> & { message?: string }) | null;

  switch (bleError?.errorCode) {
    case BleErrorCode.BluetoothUnauthorized:
      return 'Bluetooth permission was denied. Allow it in Settings and try again.';
    case BleErrorCode.BluetoothPoweredOff:
      return 'Bluetooth is turned off. Turn it on, then scan again.';
    case BleErrorCode.BluetoothUnsupported:
      return 'This device does not support Bluetooth Low Energy.';
    case BleErrorCode.BluetoothInUnknownState:
      return 'Bluetooth is not ready yet. Wait a moment and try again.';
    case BleErrorCode.DeviceNotFound:
      return 'Device not found. Make sure the ESP32 is powered on and nearby.';
    case BleErrorCode.DeviceDisconnected:
      return 'The connection was lost. Move closer and reconnect.';
    case BleErrorCode.DeviceAlreadyConnected:
      return 'That device is already connected.';
    case BleErrorCode.CharacteristicWriteFailed:
      return 'The controller rejected the write. Check the characteristic UUID and that it is writable.';
    case BleErrorCode.OperationTimedOut:
      return 'The Bluetooth operation timed out. Try again.';
    default:
      return (
        bleError?.message?.trim() ||
        'Something went wrong while talking to the Bluetooth device.'
      );
  }
}

/* -------------------------------------------------------------------------- */
/* Hook                                                                       */
/* -------------------------------------------------------------------------- */

export function useBLEController(): BLEController {
  const [status, setStatus] = useState<ConnectionStatus>('idle');
  const [devices, setDevices] = useState<Device[]>([]);
  const [connectedDevice, setConnectedDevice] = useState<Device | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isBluetoothOn, setIsBluetoothOn] = useState(true);
  const [reconnectTarget, setReconnectTarget] = useState<{
    id: string;
    name: string;
  } | null>(null);

  // One BleManager per hook instance, created lazily (constructing it touches
  // the native module, so it must not happen at import/render time).
  const managerRef = useRef<BleManager | null>(null);
  const connectedRef = useRef<Device | null>(null);
  const characteristicRef = useRef<Characteristic | null>(null);
  const reconnectTargetRef = useRef<{ id: string; name: string } | null>(null);
  const disconnectSubscriptionRef = useRef<Subscription | null>(null);
  const stateSubscriptionRef = useRef<Subscription | null>(null);
  const scanTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const manualDisconnectRef = useRef(false);
  const isMountedRef = useRef(true);

  // --- Throttling state for LED writes -------------------------------------
  const pendingStateRef = useRef<LedState | null>(null);
  const writeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastWriteAtRef = useRef(0);
  const lastPayloadRef = useRef<string | null>(null);

  const getManager = useCallback((): BleManager => {
    if (!managerRef.current) {
      managerRef.current = new BleManager();
    }
    return managerRef.current;
  }, []);

  const stopScan = useCallback(async () => {
    if (scanTimeoutRef.current) {
      clearTimeout(scanTimeoutRef.current);
      scanTimeoutRef.current = null;
    }

    try {
      // 3.2.0+ returns a promise; it rejects if no scan is running on some
      // platforms, which is not an error we care about here.
      await managerRef.current?.stopDeviceScan();
    } catch {
      // ignore
    }
  }, []);

  /* ---------------------------------------------------------------------- */
  /* Writing LED state                                                       */
  /* ---------------------------------------------------------------------- */

  /**
   * Actually push the payload over BLE.
   *
   * `writeCharacteristicWithoutResponseForDevice` is preferred: it returns as
   * soon as the packet is queued, which keeps the UI smooth while dragging.
   * Some firmware declares the characteristic as write-with-response only, so
   * we fall back to that when necessary.
   */
  const performWrite = useCallback(async (state: LedState) => {
    const device = connectedRef.current;
    const manager = managerRef.current;

    if (!device || !manager) {
      return;
    }

    const payload = encodeLedState(state);

    // Dragging can produce the same value twice; skip redundant radio traffic.
    if (payload === lastPayloadRef.current) {
      return;
    }

    const characteristic = characteristicRef.current;
    const needsResponse =
      characteristic !== null &&
      !characteristic.isWritableWithoutResponse &&
      characteristic.isWritableWithResponse;

    try {
      if (needsResponse) {
        await manager.writeCharacteristicWithResponseForDevice(
          device.id,
          BLE_CONFIG.serviceUUID,
          BLE_CONFIG.characteristicUUID,
          payload,
        );
      } else {
        await manager.writeCharacteristicWithoutResponseForDevice(
          device.id,
          BLE_CONFIG.serviceUUID,
          BLE_CONFIG.characteristicUUID,
          payload,
        );
      }
      lastPayloadRef.current = payload;
    } catch (writeError) {
      if (isMountedRef.current) {
        setError(`Could not send update: ${describeBleError(writeError)}`);
      }
    }
  }, []);

  /**
   * Throttled "latest wins" writer. The full state is replaced on every call,
   * so an in-flight flush can never send a stale effect with a fresh color.
   *
   * - if the last write was long enough ago, send right now;
   * - otherwise schedule one flush for the remaining window, and keep only the
   *   newest state. Intermediate values are dropped on purpose.
   */
  const queueLedState = useCallback(
    (state: LedState) => {
      pendingStateRef.current = state;

      const elapsed = Date.now() - lastWriteAtRef.current;
      const wait = Math.max(0, BLE_CONFIG.writeThrottleMs - elapsed);

      if (wait === 0) {
        lastWriteAtRef.current = Date.now();
        void performWrite(state);
        return;
      }

      if (writeTimerRef.current) {
        // A flush is already scheduled and will pick up `pendingStateRef`.
        return;
      }

      writeTimerRef.current = setTimeout(() => {
        writeTimerRef.current = null;
        lastWriteAtRef.current = Date.now();
        const pending = pendingStateRef.current;
        if (pending) {
          void performWrite(pending);
        }
      }, wait);
    },
    [performWrite],
  );

  /** Public entry point for animated effects (and anything else that needs speed). */
  const sendLedState = useCallback(
    (state: LedState) => queueLedState(state),
    [queueLedState],
  );

  /** Static color shortcut; keeps the original `sendColor(r, g, b)` contract. */
  const sendColor = useCallback(
    (r: number, g: number, b: number) => {
      const color: RGB = {
        r: clampByte(r),
        g: clampByte(g),
        b: clampByte(b),
      };
      queueLedState({
        color,
        effect: DEFAULT_EFFECT,
        speed: DEFAULT_SPEED,
      });
    },
    [queueLedState],
  );

  /* ---------------------------------------------------------------------- */
  /* Connecting                                                             */
  /* ---------------------------------------------------------------------- */

  /** Runs after `connect()` resolves: discover services and validate the characteristic. */
  const finishConnection = useCallback(async (device: Device) => {
    const discovered = await device.discoverAllServicesAndCharacteristics();
    const characteristics = await discovered.characteristicsForService(
      BLE_CONFIG.serviceUUID,
    );

    const target = characteristics.find(
      characteristic =>
        characteristic.uuid.toLowerCase() ===
        BLE_CONFIG.characteristicUUID.toLowerCase(),
    );

    if (!target) {
      throw new Error(
        `Service found, but characteristic ${BLE_CONFIG.characteristicUUID} is missing. Check BLE_CONFIG.`,
      );
    }

    if (!target.isWritableWithResponse && !target.isWritableWithoutResponse) {
      throw new Error(
        `Characteristic ${BLE_CONFIG.characteristicUUID} is not writable. Mark it as WRITE in the firmware.`,
      );
    }

    characteristicRef.current = target;
    connectedRef.current = discovered;
    lastPayloadRef.current = null;
    pendingStateRef.current = null;

    // Watch for drops that we did not ask for (out of range, ESP32 reboot...).
    disconnectSubscriptionRef.current?.remove();
    disconnectSubscriptionRef.current = discovered.onDisconnected(
      (disconnectError, droppedDevice) => {
        disconnectSubscriptionRef.current?.remove();
        disconnectSubscriptionRef.current = null;
        connectedRef.current = null;
        characteristicRef.current = null;
        pendingStateRef.current = null;

        if (!isMountedRef.current) {
          return;
        }

        setConnectedDevice(null);
        setStatus('disconnected');

        if (!manualDisconnectRef.current) {
          setError(
            disconnectError?.message
              ? `Connection lost: ${disconnectError.message}`
              : 'Connection lost. The LED controller went out of range.',
          );
        }

        // Keep `reconnectTarget` so the scan screen can offer one-tap retry.
        void droppedDevice;
      },
    );

    const name = discovered.name ?? discovered.localName ?? 'ESP32-RGB';
    const targetDevice = { id: discovered.id, name };
    reconnectTargetRef.current = targetDevice;
    setReconnectTarget(targetDevice);
    setConnectedDevice(discovered);
    setError(null);
    setStatus('connected');
  }, []);

  /** Shared pre-flight: permissions, Bluetooth state, and scan shutdown. */
  const ensureReady = useCallback(async (): Promise<boolean> => {
    const permitted = await requestAndroidPermissions();
    if (!permitted) {
      setError(
        'Bluetooth permission denied. Enable Nearby devices / Location for this app in Settings.',
      );
      return false;
    }

    const radioState = await getManager().state();
    if (radioState !== State.PoweredOn) {
      setError(
        radioState === State.Unauthorized
          ? 'Bluetooth permission was denied. Allow Bluetooth access in Settings.'
          : 'Bluetooth is off. Turn it on, then try again.',
      );
      return false;
    }

    return true;
  }, [getManager]);

  const connectToDevice = useCallback(
    async (device: Device) => {
      setError(null);
      setStatus('connecting');
      await stopScan();

      if (!(await ensureReady())) {
        setStatus('idle');
        return;
      }

      manualDisconnectRef.current = false;

      try {
        // connect() opens the GATT link; discoverAllServicesAndCharacteristics()
        // then populates the service/characteristic tree we can write to.
        const connected = await device.connect({
          timeout: BLE_CONFIG.connectTimeoutMs,
        });
        await finishConnection(connected);
      } catch (connectError) {
        connectedRef.current = null;
        characteristicRef.current = null;
        setConnectedDevice(null);
        setStatus('disconnected');
        setError(describeBleError(connectError));
        try {
          await device.cancelConnection();
        } catch {
          // already gone
        }
      }
    },
    [ensureReady, finishConnection, stopScan],
  );

  /** Retry the last successfully connected device by id. */
  const reconnect = useCallback(async () => {
    const target = reconnectTargetRef.current;
    if (!target) {
      setError('No previous device. Scan for your controller first.');
      return;
    }

    setError(null);
    setStatus('connecting');
    await stopScan();

    if (!(await ensureReady())) {
      setStatus('idle');
      return;
    }

    manualDisconnectRef.current = false;

    try {
      const device = await getManager().connectToDevice(target.id, {
        timeout: BLE_CONFIG.connectTimeoutMs,
      });
      await finishConnection(device);
    } catch (connectError) {
      connectedRef.current = null;
      characteristicRef.current = null;
      setConnectedDevice(null);
      setStatus('disconnected');
      setError(describeBleError(connectError));
    }
  }, [ensureReady, finishConnection, getManager, stopScan]);

  /* ---------------------------------------------------------------------- */
  /* Scanning                                                               */
  /* ---------------------------------------------------------------------- */

  const scanForDevices = useCallback(async () => {
    setError(null);
    setDevices([]);
    setStatus('scanning');

    if (!(await ensureReady())) {
      setStatus('idle');
      return;
    }

    // Restart cleanly if a previous scan is still running.
    await stopScan();

    const manager = getManager();
    let found = 0;

    try {
      // A null service filter means "everything"; we filter ourselves so a
      // device is matched by name OR by advertised service UUID (firmware
      // variants differ in what they put in the advertising packet).
      await manager.startDeviceScan(
        null,
        { allowDuplicates: false },
        (scanError, device) => {
          if (scanError) {
            if (isMountedRef.current) {
              setError(describeBleError(scanError));
              setStatus('idle');
            }
            void stopScan();
            return;
          }

          if (!device) {
            return;
          }

          const nameMatches =
            !!device.name &&
            device.name
              .toLowerCase()
              .startsWith(BLE_CONFIG.deviceNamePrefix.toLowerCase());
          const serviceMatches =
            device.serviceUUIDs?.some(
              uuid =>
                uuid.toLowerCase() === BLE_CONFIG.serviceUUID.toLowerCase(),
            ) ?? false;

          if (!nameMatches && !serviceMatches) {
            return; // not our controller
          }

          found += 1;
          setDevices(previous => {
            const index = previous.findIndex(item => item.id === device.id);
            if (index === -1) {
              return [...previous, device];
            }
            // Refresh RSSI / name for devices we already listed.
            const next = previous.slice();
            next[index] = device;
            return next;
          });
        },
      );
    } catch (scanError) {
      setError(describeBleError(scanError));
      setStatus('idle');
      return;
    }

    // Auto-stop so the scan does not run forever if the user walks away.
    scanTimeoutRef.current = setTimeout(() => {
      scanTimeoutRef.current = null;
      void stopScan();
      if (!isMountedRef.current) {
        return;
      }
      setStatus(current => (current === 'scanning' ? 'idle' : current));
      if (found === 0) {
        setError(
          `No "${BLE_CONFIG.deviceNamePrefix}" device found. Check that the ESP32 is powered on and advertising.`,
        );
      }
    }, BLE_CONFIG.scanDurationMs);
  }, [ensureReady, getManager, stopScan]);

  /* ---------------------------------------------------------------------- */
  /* Disconnecting & lifecycle                                              */
  /* ---------------------------------------------------------------------- */

  const disconnect = useCallback(async () => {
    manualDisconnectRef.current = true;

    if (writeTimerRef.current) {
      clearTimeout(writeTimerRef.current);
      writeTimerRef.current = null;
    }
    pendingStateRef.current = null;
    lastPayloadRef.current = null;

    // Remove the listener first so the intentional disconnect does not surface
    // as a "connection lost" error.
    disconnectSubscriptionRef.current?.remove();
    disconnectSubscriptionRef.current = null;

    const device = connectedRef.current;
    connectedRef.current = null;
    characteristicRef.current = null;
    setConnectedDevice(null);
    setStatus('disconnected');

    if (device) {
      try {
        await getManager().cancelDeviceConnection(device.id);
      } catch {
        // Link was already down - nothing to do.
      }
    }
  }, [getManager]);

  const clearError = useCallback(() => setError(null), []);

  useEffect(() => {
    isMountedRef.current = true;
    const manager = getManager();

    // Track the radio state so the UI can nag about Bluetooth being off.
    // Passing `true` emits the current state immediately.
    stateSubscriptionRef.current = manager.onStateChange(state => {
      if (!isMountedRef.current) {
        return;
      }

      const poweredOn = state === State.PoweredOn;
      setIsBluetoothOn(poweredOn);

      if (state === State.PoweredOff || state === State.Unauthorized) {
        // A dropped radio tears the connection down underneath us.
        setStatus(current =>
          current === 'connected' || current === 'scanning' ? 'idle' : current,
        );
        setError(
          state === State.PoweredOff
            ? 'Bluetooth was turned off. Turn it back on to control the LEDs.'
            : 'Bluetooth access is not authorized for this app.',
        );
      }
    }, true);

    return () => {
      isMountedRef.current = false;

      if (scanTimeoutRef.current) {
        clearTimeout(scanTimeoutRef.current);
        scanTimeoutRef.current = null;
      }
      if (writeTimerRef.current) {
        clearTimeout(writeTimerRef.current);
        writeTimerRef.current = null;
      }

      disconnectSubscriptionRef.current?.remove();
      disconnectSubscriptionRef.current = null;
      stateSubscriptionRef.current?.remove();
      stateSubscriptionRef.current = null;

      const device = connectedRef.current;
      connectedRef.current = null;
      characteristicRef.current = null;

      // Teardown is async (and may reject when the native side is already
      // gone); fire and forget with explicit catch handlers.
      void (async () => {
        try {
          if (device) {
            await manager.cancelDeviceConnection(device.id);
          }
        } catch {
          // ignore
        }
        try {
          await manager.stopDeviceScan();
        } catch {
          // ignore
        }
        try {
          await manager.destroy();
        } catch {
          // ignore
        }
      })();
    };
  }, [getManager]);

  return {
    status,
    devices,
    connectedDevice,
    error,
    isBluetoothOn,
    reconnectTarget,
    scanForDevices,
    connectToDevice,
    reconnect,
    sendColor,
    sendLedState,
    disconnect,
    clearError,
  };
}
