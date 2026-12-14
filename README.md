# ESP32 RGB — BLE LED strip controller

A bare React Native (no Expo, no navigation library, no state library) app that
finds an ESP32 over Bluetooth Low Energy and drives its RGB LED strip in real
time — solid color, blinking, a spectrum sweep, or a breathing fade, each with
an adjustable speed.

Two screens, swapped by connection state:

| Screen | What it does |
| --- | --- |
| **Scan** (`src/screens/ScanScreen.tsx`) | Scans for BLE devices, filters by advertised name prefix and/or service UUID, lists name + id + RSSI, connects on tap, shows scanning / connecting / connected / disconnected status, offers one-tap reconnect after a drop |
| **Control** (`src/screens/ControlScreen.tsx`) | Effect chips (Static, Blink, Chase, Breathe) + a speed slider, hue strip + saturation/value sliders + R/G/B sliders, live hex/`rgb()` preview, presets (Red, Green, Blue, White, Off), disconnect with automatic "connection lost" handling, and a **‹ Home** button in the header (Android's hardware back button does the same) |

All BLE logic lives in one hook, `src/hooks/useBLEController.ts`, so the screens
are pure UI. Both screens have a sun/moon switch in the header for light and dark
mode.

---

## Requirements

- Node **>= 22.11** (the RN 0.89 template requires it)
- A **physical** Android or iOS device — simulators/emulators have no Bluetooth
  radio, so the app cannot scan there
- Android: JDK 17, Android SDK, a device on Android 6+ (API 23+)
- iOS: macOS + Xcode, a device on iOS 13+
- An ESP32 that advertises the service/characteristic described below

## Install

```sh
npm install
```

iOS pods (run on macOS):

```sh
cd ios && bundle install && bundle exec pod install && cd ..
```

## Run

```sh
npm start            # Metro, in one terminal
npm run android      # or: npm run ios
```

### Expo?

This is a bare React Native project. **Expo Go will not work** — `react-native-ble-plx`
contains native code that Expo Go does not ship. If you want to keep Expo
tooling, use a [development build](https://docs.expo.dev/develop/development-builds/introduction/):

```sh
npx expo install react-native-ble-plx @react-native-community/slider
npx expo prebuild
npx expo run:android   # or: npx expo run:ios
```

Add the config plugin in `app.json` so permissions are injected during prebuild:

```json
{
  "plugins": [
    [
      "react-native-ble-plx",
      {
        "isBackgroundEnabled": false,
        "neverForLocation": true,
        "modes": ["central"],
        "bluetoothAlwaysPermission": "Allow $(PRODUCT_NAME) to connect to your LED controller."
      }
    ]
  ]
}
```

---

## The BLE contract (edit this first)

Everything the app expects from the firmware lives in **`src/config/ble.ts`**.
Change it there and nowhere else.

| Setting | Default | Notes |
| --- | --- | --- |
| `deviceNamePrefix` | `ESP32-RGB` | Scan matches devices whose name *starts with* this (case-insensitive) |
| `serviceUUID` | `4fafc201-1fb5-459e-8fcc-c5c9c331914b` | Also used as a second scan filter |
| `characteristicUUID` | `beb5483e-36e1-4688-b7f5-ea07361b26a8` | Must be **writable** |
| `payloadFormat` | `effect-bytes` | `'effect-bytes'`, `'rgb-bytes'` or `'csv-string'` |
| `scanDurationMs` | `12000` | Scan auto-stops after this |
| `connectTimeoutMs` | `10000` | Connection + service discovery timeout |
| `writeThrottleMs` | `120` | Minimum gap between writes (~8 writes/s) |

### Payload formats

- **`effect-bytes` (default):** 5 raw bytes,
  `[EFFECT, R, G, B, SPEED]`. `R/G/B` are `0–255`, `SPEED` is
  `round(speed / 100 * 255)`. Blink red at 50% = `01 FF 00 00 80`.
- **`rgb-bytes`:** 3 raw bytes, `[R, G, B]`, each `0–255`.
  Red = `FF 00 00`, white = `FF FF FF`, off = `00 00 00`.
  This is what most NeoPixel/ESP32 examples expect, but it carries **no effect
  or speed** — the app still shows the effect picker, yet the firmware only
  receives the static color.
- **`csv-string`:** ASCII `"R,G,B"`, e.g. `"255,0,0"` (9 bytes for the example).
  Use this if your sketch parses text with `String(value.c_str())`. Static color
  only, same as `rgb-bytes`.

Effect ids (byte 0), kept in sync with `EFFECTS` in `src/config/ble.ts`:

| Id | Name | Firmware behaviour |
| --- | --- | --- |
| `0` | Static | Steady color |
| `1` | Blink | Color on/off |
| `2` | Chase | Hue sweep seeded from the color (see the note below) |
| `3` | Breathe | Color fades in and out |

Writes are binary over the air but the JS bridge only moves strings, so
`react-native-ble-plx` requires **base64**. The app base64-encodes the payload
itself (`encodeLedState`) — the firmware receives normal raw bytes and needs no
decoding step.

> The phone sends mode + color + speed **once**. Blink/Chase/Breathe are
> animated on the ESP32 with `millis()`, so they keep running if the BLE link
> goes quiet or the phone walks away.

### Effects in the app

The control screen has a 2×2 grid of effect chips (Static / Blink / Chase /
Breathe) and a speed slider:

- Defaults are **Static**, speed **50** (`DEFAULT_EFFECT`, `DEFAULT_SPEED` in
  `src/config/ble.ts`).
- The speed slider is 0–100 and is disabled while Static is selected — speed has
  no meaning for a steady color. It is encoded as `round(speed / 100 * 255)`.
- Any change (color, effect, or speed) sends the full state through
  `sendLedState({ color, effect, speed })`, so the strip never runs a new color
  with an old effect.
- `sendColor(r, g, b)` still exists for callers that only want a static color;
  it resets the effect to Static.

### Firmware side (Arduino-ESP32 + `ledc`, 5-byte format)

The matching sketch lives at **`firmware/esp32_rgb_ble/esp32_rgb_ble.ino`** —
open it in the Arduino IDE and flash it. It is written for the 3-MOSFET analog
strip wiring (GPIO 25/26/27 → R/G/B gates) and implements all four effects
locally with `millis()`.

If you are writing your own instead, these are the parts that matter:

1. **Read the payload with `getData()` / `getLength()`, never
   `getValue() -> String`.** The payload is binary and legitimately contains
   `0x00` (`Static` starts with `0x00`; pure red has two zero bytes). Arduino
   `String` truncates at the first NUL, so a perfectly valid 5-byte write looks
   empty and gets ignored.
2. **Branch on length.** `len == 5` → `[EFFECT, R, G, B, SPEED]`; `len == 3` →
   legacy `[R, G, B]`; all digits plus a comma → legacy `"R,G,B"`.
3. **Animate in `loop()`, not in the BLE callback.** The callback runs in the
   Bluetooth task. Copy the target state into a small struct behind a `portMUX`
   critical section and let `loop()` do the PWM writes.
4. **Map the speed byte to a cycle length**, e.g.
   `periodMs = 3000 - (3000 - 200) * speed / 255`, then derive the channel
   values from the current phase.

```cpp
// The whole 5-byte handler (full sketch in firmware/esp32_rgb_ble).
void onWrite(BLECharacteristic* c) override {
  const uint8_t* data = c->getData();      // binary-safe
  const size_t   len  = c->getLength();    // true byte count, NULs included

  if (len != 5) return;                    // [EFFECT, R, G, B, SPEED]

  LedState next;
  next.effect = data[0];
  next.r      = data[1];
  next.g      = data[2];
  next.b      = data[3];
  next.speed  = data[4];

  portENTER_CRITICAL(&stateMux);
  gTarget     = next;
  gStateDirty = true;
  portEXIT_CRITICAL(&stateMux);
}

// Called every ~16 ms from loop().
void render(const LedState& s, uint32_t now) {
  const float periodMs =
      3000.0f - (3000.0f - 200.0f) * (s.speed / 255.0f);
  const float phase =
      fmodf((float)(now - gAnimStart), periodMs) / periodMs;

  uint8_t r = s.r, g = s.g, b = s.b;

  switch (s.effect) {
    case EFFECT_STATIC:
      break;                                     // steady colour
    case EFFECT_BLINK: {                         // hard on / hard off
      const float on = (phase < 0.5f) ? 1.0f : 0.0f;
      r *= on; g *= on; b *= on;
      break;
    }
    case EFFECT_BREATHE: {                       // smooth 0 -> 1 -> 0
      const float on = 0.5f - 0.5f * cosf(phase * 2.0f * PI);
      r *= on; g *= on; b *= on;
      break;
    }
    case EFFECT_CHASE:                           // hue sweep, see note below
      break;
  }

  ledcWrite(25, r);
  ledcWrite(26, g);
  ledcWrite(27, b);
}
```

> **Chase on a single-colour strip.** Three MOSFETs drive the whole strip at
> once, so there are no addressable segments and a true travelling segment is
> physically impossible on this hardware. The sketch implements Chase as a
> **hue sweep seeded from the picked colour** — the strip rolls through the
> spectrum, which reads as motion and is visually distinct from Blink and
> Breathe. For a real per-segment chase you need WS2812/SK6812 LEDs plus
> FastLED or `Adafruit_NeoPixel`; the 5-byte contract stays identical, only
> `render()` changes.

> `PROPERTY_WRITE_NR` is what enables the fast "write without response" path.
> If your firmware only declares `PROPERTY_WRITE`, the app detects that and
> falls back to write-with-response automatically.

> **Device name.** The sketch advertises as `ESP32-RGB`, matching
> `deviceNamePrefix`. If you keep your own name (`PC-desk-RGB`), scanning still
> works because the app also matches on `serviceUUID` — but either change the
> sketch name or the prefix so the two agree.

---

## How the BLE flow works

1. **Permission + radio check** — on Android 12+ the hook requests
   `BLUETOOTH_SCAN` + `BLUETOOTH_CONNECT`; on Android 6–11 it requests
   `ACCESS_FINE_LOCATION` (an LE scan counts as location there). iOS prompts via
   `Info.plist`. Then it checks `BleManager.state()` is `PoweredOn`.
2. **Scan** — `startDeviceScan(null, { allowDuplicates: false }, cb)`. A `null`
   service filter is deliberate: firmware variants advertise differently, so the
   app keeps a device if **either** its name starts with `deviceNamePrefix` **or**
   its advertised `serviceUUIDs` contains `serviceUUID`. Scans auto-stop after
   `scanDurationMs`.
3. **Connect** — `device.connect()`, then
   `discoverAllServicesAndCharacteristics()`, then look up the characteristic and
   verify it is writable. Missing service / non-writable characteristic produces
   a specific error instead of silently doing nothing.
4. **Write** — `writeCharacteristicWithoutResponseForDevice(id, svc, chr, base64)`.
   Falls back to `writeCharacteristicWithResponseForDevice` if the firmware
   declares the characteristic as response-only.
5. **Drop detection** — `device.onDisconnected(...)` marks the link as lost,
   surfaces "Connection lost…", and keeps the last device id so the Scan screen
   can offer **Reconnect**.

### Throttling (latest wins)

Dragging a slider can emit dozens of updates per second. The hook **does not
queue** writes — it stores the newest *complete* state (effect + color + speed)
and flushes at most once per `writeThrottleMs` (120 ms):

- no write in the last 120 ms → send immediately
- otherwise → schedule one flush and keep only the latest state
- identical payload back-to-back → skipped entirely

Replacing the whole state rather than just the color means a scheduled flush can
never pair a new color with an old effect or speed. This keeps the GATT queue
short and the LEDs responsive instead of lagging behind a backlog of stale
updates.

### Going back home

The Scan screen is the app's home screen. The **‹ Home** button on the control
screen — and Android's hardware back button — disconnect from the ESP32 and
return there. The Scan screen then offers a one-tap **Reconnect**. The LEDs keep
the last color the ESP32 received.

### Light and dark theme

The header on both screens has a sun/moon button. On first launch the app follows
the OS appearance (`useColorScheme`); tapping the button overrides it for the
rest of the session. There is no persistence layer, so a cold start goes back to
the OS setting.

- `src/theme.ts` holds two complete palettes (`darkTheme`, `lightTheme`) with the
  same token names.
- `src/ThemeContext.tsx` owns the active mode and exposes
  `useTheme() → { theme, mode, toggleTheme }`.
- Components never import a palette directly. They read `useTheme()` and rebuild
  their styles with `useMemo(() => createStyles(theme), [theme])`, which is what
  makes every screen repaint at once.
- `src/components/ThemeToggle.tsx` draws the sun and moon from plain `View`s, so
  no icon library is needed.

---

## Permissions

### Android (`android/app/src/main/AndroidManifest.xml`)

Already configured:

- `BLUETOOTH_SCAN` with `android:usesPermissionFlags="neverForLocation"`
- `BLUETOOTH_CONNECT`
- `BLUETOOTH` / `BLUETOOTH_ADMIN` / `ACCESS_FINE_LOCATION` capped at `maxSdkVersion="30"`
- `<uses-feature android:name="android.hardware.bluetooth_le" android:required="true" />`

### iOS (`ios/ESP32RGB/Info.plist`)

Already configured:

- `NSBluetoothAlwaysUsageDescription`
- `NSBluetoothPeripheralUsageDescription`
- `NSLocationWhenInUseUsageDescription` (kept for completeness; iOS does not
  require location for BLE)

### Native linking

Autolinking handles both `react-native-ble-plx` and
`@react-native-community/slider`. After adding native deps:

- Android: rebuild (`npm run android`) — no manual Gradle edits needed
- iOS: `cd ios && bundle exec pod install`, then rebuild

---

## Project structure

```
App.tsx                          app shell, Scan/Control switch, themed StatusBar
index.js                         RN entry point
firmware/
  esp32_rgb_ble/
    esp32_rgb_ble.ino            ESP32 sketch: BLE + ledc PWM + 4 effects
src/
  config/ble.ts                  UUIDs, name filter, effect ids, payload encoder
  hooks/useBLEController.ts      all BLE state + scan/connect/write/disconnect logic
  screens/ScanScreen.tsx         device discovery UI
  screens/ControlScreen.tsx      effect + color controls, presets, disconnect
  components/
    HueBar.tsx                   touch-draggable hue strip (PanResponder, plain Views)
    SliderRow.tsx                labelled slider row
    StatusPill.tsx               idle/scanning/connecting/connected/disconnected badge
    Notice.tsx                   inline error/warning bar
    PrimaryButton.tsx            button with spinner state
    ThemeToggle.tsx              sun/moon button (drawn with Views, no icon lib)
  utils/color.ts                 RGB↔HSV conversion, hex, clamping
  theme.ts                       light + dark palettes, spacing/radius tokens
  ThemeContext.tsx               ThemeProvider + useTheme() (theme, mode, toggle)
__tests__/
  App.test.tsx                   smoke + theme toggle + back-to-home + effect-selection tests
  payload.test.ts                base64 + payload format tests
```

No Redux, no React Navigation, no color-wheel/SVG library — only `useState`,
`useEffect`, `useRef`, `PanResponder`, and the community slider.

---

## Error handling

| Situation | What the UI shows |
| --- | --- |
| Bluetooth off / unauthorized | Notice bar + scan disabled, radio state tracked live via `onStateChange` |
| Permission denied | "Bluetooth permission denied…" with Settings hint |
| No matching device | "No \"ESP32-RGB\" device found…" after the scan window |
| Service/characteristic missing | Explicit UUID mismatch message (points at `BLE_CONFIG`) |
| Connection dropped | Returns to Scan screen, "Connection lost…", Reconnect button |
| Write rejected | "Could not send update: …" without dropping the connection |

---

## Tests & checks

```sh
npm test                 # Jest: render smoke, theme toggle, back-to-home, effects, payload/base64
npm run lint             # ESLint
npx tsc --noEmit         # TypeScript
```

## Troubleshooting

- **Device never appears** — confirm the sketch advertises `SERVICE_UUID`, the
  name starts with `ESP32-RGB`, and no phone/tablet is already connected to it.
  BLE peripherals usually accept one central at a time.
- **Android finds nothing** — check *Settings → Apps → ESP32RGB → Permissions*
  for Nearby devices (12+) or Location (11 and below). Also turn Location
  services on for Android 11 and below.
- **Connects, but colors do nothing** — check the serial log. `Ignoring N-byte
  payload` means the sketch rejects the write: with `effect-bytes` it must accept
  **5** bytes. If you see no log line at all, the characteristic is not writable
  or the UUID is wrong.
- **Colors work but effects don't move** — the sketch is parsing `rgb-bytes`
  (3 bytes) or `csv-string`. Switch `payloadFormat` to `'effect-bytes'` and
  handle bytes 0 (effect) and 4 (speed) as shown above.
- **Every write is ignored and the log says "unrecognized format"** — the sketch
  is probably built on `String value = c->getValue()`, which truncates binary
  payloads at the first `0x00`. Use `getData()` / `getLength()`.
- **Chase looks like a colour fade** — expected on a single-colour strip. Chase
  is a hue sweep here because three MOSFETs cannot produce a travelling segment;
  real chases need WS2812/SK6812 LEDs.
- **Colors lag while dragging** — lower `writeThrottleMs` (e.g. 60) if your
  firmware keeps up, or raise it if writes back up. Default 120 ms is a safe
  middle ground for ESP32.
- **iOS build fails after install** — rerun `bundle exec pod install`; wipe
  `ios/Pods` + `ios/Podfile.lock` only as a last resort.
- **Theme choice resets after restart** — expected: the toggle is a session
  override on top of the OS appearance. Add AsyncStorage or MMKV if you want it
  remembered.
