/*
  ESP32 RGB LED strip controller over BLE
  =======================================

  Matches the React Native app in this repo. The protocol is defined in
  src/config/ble.ts - if you change one side, change the other.

  Wire protocol: 5 raw bytes, written by the phone:

      byte 0    byte 1   byte 2   byte 3   byte 4
      EFFECT    R        G        B        SPEED

      EFFECT : 0 = Static, 1 = Blink, 2 = Chase, 3 = Breathe
      R,G,B  : 0-255 per channel
      SPEED  : 0-255 (0 = slowest, 255 = fastest)

  The phone sends the state once per change; all animation happens on the
  ESP32. That means the strip keeps blinking/chasing even if the BLE link
  goes quiet or the phone sleeps.

  Accepted for backwards compatibility with older tooling:
      3 raw bytes [R, G, B]  -> static colour
      ASCII "R,G,B"          -> static colour

  !! IMPORTANT !!
  The payload is binary and legitimately contains 0x00 bytes (Static is
  [0x00, ...], pure red is [.., 0x00, 0x00, ..]). Always read it with
  getData() / getLength(). Never use getValue() -> String, which truncates
  at the first NUL and is why a 5-byte write can look like an empty one.

  Wiring
  ------
    GPIO 25 -> 220R -> MOSFET gate (R)     strip V+ -> 12V+ (not via ESP32)
    GPIO 26 -> 220R -> MOSFET gate (G)     MOSFET sources -> common GND
    GPIO 27 -> 220R -> MOSFET gate (B)     MOSFET drains -> strip R/G/B
    ESP32 GND, 12V GND and MOSFET sources must share one ground.

  On "Chase"
  ----------
  This strip is single-colour: three MOSFETs drive the whole strip at once,
  so there are no addressable segments and a true segment-by-segment chase
  is physically impossible here. Chase is implemented as a hue sweep seeded
  from the colour you picked - the strip rolls through the spectrum, which
  reads as motion and is clearly distinct from Blink and Breathe. For a real
  travelling segment you need an addressable strip (WS2812 / SK6812) plus
  FastLED or Adafruit_NeoPixel.

  Library: "ESP32 BLE Arduino" - ships with ESP32 Arduino core 2.x / 3.x.
  This sketch uses the core 3.x ledcAttach() API. On core 2.x replace the
  three ledcAttach() calls with ledcSetup()/ledcAttachPin() and remember
  ledcWrite() then takes the channel number instead of the pin.
*/

#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#include <math.h>

/* ---------------------------------------------------------------- config */

#define SERVICE_UUID        "4fafc201-1fb5-459e-8fcc-c5c9c331914b"
#define CHARACTERISTIC_UUID "beb5483e-36e1-4688-b7f5-ea07361b26a8"

// The app matches on the advertised service UUID as well as a name prefix, so
// this name is cosmetic - "PC-desk-RGB" works fine too.
#define DEVICE_NAME         "ESP32-RGB"

/* ------------------------------------------------------------------ pins */

const int PIN_R = 25;
const int PIN_G = 26;
const int PIN_B = 27;

/* ------------------------------------------------------------- PWM setup */

const int PWM_FREQ       = 5000;   // 5 kHz - well above visible flicker
const int PWM_RESOLUTION = 8;      // 8-bit -> duty 0-255

/* --------------------------------------------------------------- effects */

// Keep in sync with EFFECTS in src/config/ble.ts
enum EffectId : uint8_t {
  EFFECT_STATIC  = 0,
  EFFECT_BLINK   = 1,
  EFFECT_CHASE   = 2,
  EFFECT_BREATHE = 3,
};

// One full animation cycle, mapped from the 0-255 speed byte.
const float SLOWEST_PERIOD_MS = 3000.0f;
const float FASTEST_PERIOD_MS =  200.0f;

struct LedState {
  uint8_t effect;
  uint8_t r;
  uint8_t g;
  uint8_t b;
  uint8_t speed;
};

/* ---------------------------------------------------------- shared state */

// BLE callbacks run in their own FreeRTOS task, so the target state is
// published to the animation loop behind a small critical section.
portMUX_TYPE stateMux = portMUX_INITIALIZER_UNLOCKED;

LedState gTarget       = { EFFECT_STATIC, 0, 0, 0, 128 };
bool     gStateDirty   = false;

volatile bool     gRestartAdvertising = false;
volatile uint32_t gDisconnectedAt     = 0;

uint32_t gAnimStart   = 0;   // millis() when the current effect started
uint8_t  gLastEffect  = 0xFF;

/* ------------------------------------------------------- colour helpers */

static void rgbToHsv(uint8_t r8, uint8_t g8, uint8_t b8,
                     float& h, float& s, float& v) {
  const float r = r8 / 255.0f;
  const float g = g8 / 255.0f;
  const float b = b8 / 255.0f;

  const float maxc = fmaxf(r, fmaxf(g, b));
  const float minc = fminf(r, fminf(g, b));
  const float d    = maxc - minc;

  v = maxc;
  s = (maxc <= 0.0f) ? 0.0f : (d / maxc);

  if (d <= 0.0f) {
    h = 0.0f;                       // grey: hue is undefined
  } else if (maxc == r) {
    h = 60.0f * fmodf((g - b) / d, 6.0f);
  } else if (maxc == g) {
    h = 60.0f * (((b - r) / d) + 2.0f);
  } else {
    h = 60.0f * (((r - g) / d) + 4.0f);
  }

  if (h < 0.0f) {
    h += 360.0f;
  }
}

static uint8_t toByte(float x) {
  if (x <= 0.0f)   return 0;
  if (x >= 1.0f)   return 255;
  return (uint8_t)(x * 255.0f + 0.5f);
}

static void hsvToRgb(float h, float s, float v,
                     uint8_t& r, uint8_t& g, uint8_t& b) {
  h = fmodf(h, 360.0f);
  if (h < 0.0f) {
    h += 360.0f;
  }

  const float c = v * s;
  const float x = c * (1.0f - fabsf(fmodf(h / 60.0f, 2.0f) - 1.0f));
  const float m = v - c;

  float rr = 0.0f, gg = 0.0f, bb = 0.0f;

  if      (h <  60.0f) { rr = c; gg = x;              }
  else if (h < 120.0f) { rr = x; gg = c;              }
  else if (h < 180.0f) {          gg = c; bb = x;     }
  else if (h < 240.0f) {          gg = x; bb = c;     }
  else if (h < 300.0f) { rr = x;          bb = c;     }
  else                 { rr = c;          bb = x;     }

  r = toByte(rr + m);
  g = toByte(gg + m);
  b = toByte(bb + m);
}

/* ------------------------------------------------------------- apply PWM */

static void writeChannels(uint8_t r, uint8_t g, uint8_t b) {
  ledcWrite(PIN_R, r);
  ledcWrite(PIN_G, g);
  ledcWrite(PIN_B, b);
}

/* ------------------------------------------------------- payload parsing */

// "R,G,B" is the only format where every byte is a digit or a comma, so this
// test is safe even when a 3- or 5-byte binary payload happens to be ASCII.
static bool looksLikeCsv(const uint8_t* data, size_t len) {
  bool hasComma = false;

  for (size_t i = 0; i < len; i++) {
    const char c = (char)data[i];
    if (c == ',') {
      hasComma = true;
    } else if (c < '0' || c > '9') {
      return false;
    }
  }

  return hasComma;
}

static void handleIncoming(const uint8_t* data, size_t len) {
  if (data == nullptr || len == 0) {
    return;
  }

  // Copy the current target so a 3-byte or CSV write keeps the active effect
  // and speed instead of resetting them to defaults.
  LedState next;
  portENTER_CRITICAL(&stateMux);
  next = gTarget;
  portEXIT_CRITICAL(&stateMux);

  if (looksLikeCsv(data, len)) {
    char buf[32];
    const size_t n = (len < sizeof(buf) - 1) ? len : sizeof(buf) - 1;
    memcpy(buf, data, n);
    buf[n] = '\0';

    int r = 0, g = 0, b = 0;
    if (sscanf(buf, "%d,%d,%d", &r, &g, &b) != 3) {
      Serial.println("CSV payload did not parse, ignoring.");
      return;
    }

    next.r      = (uint8_t)constrain(r, 0, 255);
    next.g      = (uint8_t)constrain(g, 0, 255);
    next.b      = (uint8_t)constrain(b, 0, 255);
    next.effect = EFFECT_STATIC;

  } else if (len == 5) {
    // The real protocol: [effect, R, G, B, speed]
    next.effect = (data[0] <= EFFECT_BREATHE) ? data[0] : (uint8_t)EFFECT_STATIC;
    next.r      = data[1];
    next.g      = data[2];
    next.b      = data[3];
    next.speed  = data[4];

  } else if (len == 3) {
    // Legacy: [R, G, B]
    next.effect = EFFECT_STATIC;
    next.r      = data[0];
    next.g      = data[1];
    next.b      = data[2];

  } else {
    Serial.printf("Ignoring %u-byte payload (expected 5).\n", (unsigned)len);
    return;
  }

  portENTER_CRITICAL(&stateMux);
  gTarget     = next;
  gStateDirty = true;
  portEXIT_CRITICAL(&stateMux);

  Serial.printf("State -> effect:%u R:%u G:%u B:%u speed:%u\n",
                next.effect, next.r, next.g, next.b, next.speed);
}

/* ------------------------------------------------------------- callbacks */

class ServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* server) override {
    Serial.println("App connected.");
  }

  void onDisconnect(BLEServer* server) override {
    Serial.println("App disconnected - will restart advertising.");
    // Do not restart advertising inside the callback: give the stack a moment,
    // then do it from loop() so nothing blocks here.
    gDisconnectedAt     = millis();
    gRestartAdvertising = true;
  }
};

class CharacteristicCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* characteristic) override {
    // Binary-safe: getLength() is the true byte count, even with NULs.
    handleIncoming(characteristic->getData(), characteristic->getLength());
  }

  void onRead(BLECharacteristic* characteristic) override {
    LedState s;
    portENTER_CRITICAL(&stateMux);
    s = gTarget;
    portEXIT_CRITICAL(&stateMux);

    const uint8_t snapshot[5] = { s.effect, s.r, s.g, s.b, s.speed };
    characteristic->setValue((uint8_t*)snapshot, sizeof(snapshot));
  }
};

/* ------------------------------------------------------------------ setup */

void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println("\nBooting BLE RGB controller...");

  // --- PWM ---
  ledcAttach(PIN_R, PWM_FREQ, PWM_RESOLUTION);
  ledcAttach(PIN_G, PWM_FREQ, PWM_RESOLUTION);
  ledcAttach(PIN_B, PWM_FREQ, PWM_RESOLUTION);
  writeChannels(0, 0, 0);

  // --- BLE ---
  BLEDevice::init(DEVICE_NAME);

  BLEServer* server = BLEDevice::createServer();
  server->setCallbacks(new ServerCallbacks());

  BLEService* service = server->createService(SERVICE_UUID);

  BLECharacteristic* characteristic = service->createCharacteristic(
      CHARACTERISTIC_UUID,
      BLECharacteristic::PROPERTY_READ   |
      BLECharacteristic::PROPERTY_WRITE  |
      BLECharacteristic::PROPERTY_WRITE_NR);

  characteristic->setCallbacks(new CharacteristicCallbacks());
  characteristic->addDescriptor(new BLE2902());

  // Initial value: Static, black, mid speed.
  const uint8_t initial[5] = { EFFECT_STATIC, 0, 0, 0, 128 };
  characteristic->setValue((uint8_t*)initial, sizeof(initial));

  service->start();

  // --- advertising ---
  BLEAdvertising* advertising = BLEDevice::getAdvertising();
  advertising->addServiceUUID(SERVICE_UUID);
  advertising->setScanResponse(true);
  // One range, not two setMinPreferred() calls (the second would overwrite
  // the first). 0x06-0x12 helps Android and iOS connect reliably.
  advertising->setMinPreferred(0x06);
  advertising->setMaxPreferred(0x12);
  BLEDevice::startAdvertising();

  gAnimStart = millis();

  Serial.println("Ready. Advertising as: " DEVICE_NAME);
}

/* ------------------------------------------------------------------- loop */

void loop() {
  const uint32_t now = millis();

  // Deferred advertising restart after a disconnect.
  if (gRestartAdvertising && (now - gDisconnectedAt) > 300) {
    gRestartAdvertising = false;
    BLEDevice::startAdvertising();
    Serial.println("Advertising restarted.");
  }

  LedState s;
  bool dirty = false;

  portENTER_CRITICAL(&stateMux);
  s     = gTarget;
  dirty = gStateDirty;
  gStateDirty = false;
  portEXIT_CRITICAL(&stateMux);

  // Restart the cycle only when the effect itself changes, so dragging a
  // slider (which rewrites the same effect with a new colour) does not make
  // the animation stutter.
  if (dirty && s.effect != gLastEffect) {
    gAnimStart  = now;
    gLastEffect = s.effect;
  }

  const float periodMs =
      SLOWEST_PERIOD_MS + (FASTEST_PERIOD_MS - SLOWEST_PERIOD_MS) * (s.speed / 255.0f);

  float phase = 0.0f;
  if (periodMs > 0.0f) {
    phase = fmodf((float)(now - gAnimStart), periodMs) / periodMs;
  }

  uint8_t r = s.r;
  uint8_t g = s.g;
  uint8_t b = s.b;

  switch (s.effect) {
    case EFFECT_BLINK: {
      // Square wave: hard on / hard off.
      const float level = (phase < 0.5f) ? 1.0f : 0.0f;
      r = (uint8_t)(s.r * level);
      g = (uint8_t)(s.g * level);
      b = (uint8_t)(s.b * level);
      break;
    }

    case EFFECT_BREATHE: {
      // 0 -> 1 -> 0, smooth.
      const float level = 0.5f - 0.5f * cosf(phase * 2.0f * PI);
      r = (uint8_t)(s.r * level);
      g = (uint8_t)(s.g * level);
      b = (uint8_t)(s.b * level);
      break;
    }

    case EFFECT_CHASE: {
      // Hue sweep seeded from the picked colour. If the picked colour is
      // black there is no hue to seed from, so sweep at full brightness
      // instead of staying dark.
      float h, sat, val;
      rgbToHsv(s.r, s.g, s.b, h, sat, val);

      if (sat <= 0.01f && val <= 0.01f) {
        sat = 1.0f;
        val = 1.0f;
      }

      h = fmodf(h + phase * 360.0f, 360.0f);
      hsvToRgb(h, sat, val, r, g, b);
      break;
    }

    case EFFECT_STATIC:
    default:
      // Solid colour: r/g/b already hold the target values.
      break;
  }

  writeChannels(r, g, b);

  delay(16);   // ~60 fps animation
}
