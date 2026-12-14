/**
 * @format
 */

import React from 'react';
import ReactTestRenderer from 'react-test-renderer';

// ---------------------------------------------------------------------------
// Native module mocks
// ---------------------------------------------------------------------------

// The SafeArea context package ships an official Jest mock.
jest.mock('react-native-safe-area-context', () =>
  require('react-native-safe-area-context/jest/mock').default,
);

// The Slider is a native host view; a placeholder component is enough here.
jest.mock('@react-native-community/slider', () => 'Slider');

// Constructing a real BleManager immediately talks to the native BLE module,
// which does not exist in Jest. Everything the hook touches is stubbed below.
jest.mock('react-native-ble-plx', () => {
  const State = {
    Unknown: 'Unknown',
    Resetting: 'Resetting',
    Unsupported: 'Unsupported',
    Unauthorized: 'Unauthorized',
    PoweredOff: 'PoweredOff',
    PoweredOn: 'PoweredOn',
  };

  const BleErrorCode = {
    UnknownError: 0,
    BluetoothUnauthorized: 102,
    BluetoothPoweredOff: 103,
    BluetoothInUnknownState: 104,
    BluetoothResetting: 105,
    BluetoothUnsupported: 106,
    DeviceAlreadyConnected: 203,
    DeviceNotFound: 205,
    DeviceDisconnected: 206,
    CharacteristicWriteFailed: 601,
    OperationTimedOut: 900,
  };

  class BleManager {
    state = jest.fn(() => Promise.resolve(State.PoweredOn));

    onStateChange = jest.fn(
      (listener: (state: string) => void) => {
        listener(State.PoweredOn);
        return { remove: jest.fn() };
      },
    );

    startDeviceScan = jest.fn(() => Promise.resolve());

    stopDeviceScan = jest.fn(() => Promise.resolve());

    connectToDevice = jest.fn(() => Promise.reject(new Error('not mocked')));

    cancelDeviceConnection = jest.fn(() => Promise.resolve(null));

    writeCharacteristicWithoutResponseForDevice = jest.fn(() =>
      Promise.resolve(null),
    );

    writeCharacteristicWithResponseForDevice = jest.fn(() =>
      Promise.resolve(null),
    );

    destroy = jest.fn(() => Promise.resolve());
  }

  return { BleManager, State, BleErrorCode };
});

// Imported after the mocks so the module graph picks them up.
import App from '../App';
import { ControlScreen } from '../src/screens/ControlScreen';
import { ThemeProvider } from '../src/ThemeContext';

test('renders the scan screen by default', async () => {
  let renderer: ReactTestRenderer.ReactTestRenderer | undefined;

  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });

  expect(renderer).toBeDefined();

  const text = collectText(renderer!.toJSON());
  expect(text).toContain('ESP32 RGB');
  expect(text.join(' ')).toContain('Connect to your LED controller');

  await ReactTestRenderer.act(async () => {
    renderer!.unmount();
  });
});

test('theme toggle switches between light and dark', async () => {
  let renderer: ReactTestRenderer.ReactTestRenderer | undefined;

  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<App />);
  });

  const findToggle = () =>
    renderer!.root.findAll(
      node =>
        typeof node.props.accessibilityLabel === 'string' &&
        node.props.accessibilityLabel.startsWith('Switch to ') &&
        typeof node.props.onPress === 'function',
    )[0];

  const toggle = findToggle();
  expect(toggle).toBeTruthy();

  const before = toggle!.props.accessibilityLabel;
  expect(['Switch to light theme', 'Switch to dark theme']).toContain(before);

  await ReactTestRenderer.act(async () => {
    toggle!.props.onPress();
  });

  const after = findToggle()!.props.accessibilityLabel;
  expect(after).not.toBe(before);
  expect(['Switch to light theme', 'Switch to dark theme']).toContain(after);

  await ReactTestRenderer.act(async () => {
    renderer!.unmount();
  });
});

test('control screen offers a back-to-home action that disconnects', async () => {
  const onDisconnect = jest.fn(() => Promise.resolve());
  const sendLedState = jest.fn();
  let renderer: ReactTestRenderer.ReactTestRenderer | undefined;

  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(
      <ThemeProvider>
        <ControlScreen
          deviceName="ESP32-RGB"
          error={null}
          sendLedState={sendLedState}
          onDisconnect={onDisconnect}
          onDismissError={jest.fn()}
        />
      </ThemeProvider>,
    );
  });

  const text = collectText(renderer!.toJSON());
  expect(text).toContain('Color');
  expect(text).toContain('Home');

  // `Pressable` is a memo-wrapped component, so match on props rather than type.
  const backButton = renderer!.root.findAll(
    node =>
      node.props.accessibilityLabel === 'Back to home' &&
      typeof node.props.onPress === 'function',
  )[0];

  expect(backButton).toBeTruthy();

  await ReactTestRenderer.act(async () => {
    backButton!.props.onPress();
  });

  expect(onDisconnect).toHaveBeenCalledTimes(1);

  await ReactTestRenderer.act(async () => {
    renderer!.unmount();
  });
});

test('selecting an effect sends one combined LED state', async () => {
  const sendLedState = jest.fn();
  let renderer: ReactTestRenderer.ReactTestRenderer | undefined;

  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(
      <ThemeProvider>
        <ControlScreen
          deviceName="ESP32-RGB"
          error={null}
          sendLedState={sendLedState}
          onDisconnect={jest.fn(() => Promise.resolve())}
          onDismissError={jest.fn()}
        />
      </ThemeProvider>,
    );
  });

  const findEffect = (name: string) =>
    renderer!.root.findAll(
      node =>
        node.props.accessibilityLabel === `Effect ${name}` &&
        typeof node.props.onPress === 'function',
    )[0];

  // All four modes are offered.
  expect(collectText(renderer!.toJSON())).toEqual(
    expect.arrayContaining(['Static', 'Blink', 'Chase', 'Breathe']),
  );

  // Mount sends the default state: static, red, 50%.
  expect(sendLedState).toHaveBeenCalled();
  expect(lastLedState(sendLedState)).toMatchObject({
    effect: 0,
    speed: 50,
  });

  const blink = findEffect('Blink');
  expect(blink).toBeTruthy();

  await ReactTestRenderer.act(async () => {
    blink!.props.onPress();
  });

  expect(lastLedState(sendLedState)).toMatchObject({
    effect: 1,
    speed: 50,
    color: { r: 255, g: 0, b: 0 },
  });
  expect(findEffect('Blink')!.props.accessibilityState).toMatchObject({
    selected: true,
  });

  await ReactTestRenderer.act(async () => {
    renderer!.unmount();
  });
});

/** Last `LedState` passed to a `sendLedState` mock. */
function lastLedState(mock: jest.Mock) {
  return mock.mock.calls[mock.mock.calls.length - 1][0];
}

/** Flatten every string rendered anywhere in the tree. */
function collectText(node: unknown): string[] {
  if (node == null) {
    return [];
  }
  if (typeof node === 'string') {
    return [node];
  }
  if (Array.isArray(node)) {
    return node.flatMap(collectText);
  }
  if (typeof node === 'object' && 'children' in node) {
    return collectText((node as { children?: unknown }).children);
  }
  return [];
}
