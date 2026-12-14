import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { HueBar } from '../components/HueBar';
import { Notice } from '../components/Notice';
import { PrimaryButton } from '../components/PrimaryButton';
import { SliderRow } from '../components/SliderRow';
import { ThemeToggle } from '../components/ThemeToggle';
import {
  BLE_CONFIG,
  DEFAULT_EFFECT,
  DEFAULT_SPEED,
  EFFECTS,
  MAX_SPEED,
  MIN_SPEED,
  type EffectId,
  type LedState,
} from '../config/ble';
import { useTheme } from '../ThemeContext';
import type { Theme } from '../theme';
import {
  hsvToRgb,
  rgbToHex,
  rgbToHsv,
  type HSV,
  type RGB,
} from '../utils/color';

type Preset = { name: string; color: RGB };

const PRESETS: Preset[] = [
  { name: 'Red', color: { r: 255, g: 0, b: 0 } },
  { name: 'Green', color: { r: 0, g: 255, b: 0 } },
  { name: 'Blue', color: { r: 0, g: 0, b: 255 } },
  { name: 'White', color: { r: 255, g: 255, b: 255 } },
  { name: 'Off', color: { r: 0, g: 0, b: 0 } },
];

type Props = {
  deviceName: string;
  error: string | null;
  sendLedState: (state: LedState) => void;
  onDisconnect: () => Promise<void>;
  onDismissError: () => void;
};

/**
 * Color control screen.
 *
 * HSV is the source of truth for the picker (hue strip + saturation/value),
 * and RGB is derived from it for the sliders, preview and BLE payload. Editing
 * a raw RGB slider converts back to HSV, keeping the current hue when the
 * result is a gray (where hue is mathematically undefined).
 */
export function ControlScreen({
  deviceName,
  error,
  sendLedState,
  onDisconnect,
  onDismissError,
}: Props) {
  const { theme } = useTheme();
  const styles = useMemo(() => createStyles(theme), [theme]);

  const [hsv, setHsv] = useState<HSV>({ h: 0, s: 1, v: 1 });
  const [effect, setEffect] = useState<EffectId>(DEFAULT_EFFECT);
  const [speed, setSpeed] = useState(DEFAULT_SPEED);
  const [disconnecting, setDisconnecting] = useState(false);

  const rgb = useMemo(
    () => hsvToRgb(hsv.h, hsv.s, hsv.v),
    [hsv.h, hsv.s, hsv.v],
  );
  const hex = rgbToHex(rgb);

  const activeEffect =
    EFFECTS.find(item => item.id === effect) ?? EFFECTS[DEFAULT_EFFECT];

  // Push the full state (effect + color + speed) on every change. The hook
  // throttles to one write per window with latest-wins semantics, so dragging a
  // slider can never leave the strip on a stale effect/speed combination.
  useEffect(() => {
    sendLedState({ color: rgb, effect, speed });
  }, [rgb, effect, speed, sendLedState]);

  const applyHsv = useCallback((patch: Partial<HSV>) => {
    setHsv(current => ({ ...current, ...patch }));
  }, []);

  const applyRgb = useCallback((next: RGB) => {
    const converted = rgbToHsv(next);
    setHsv(current => ({
      h: converted.s === 0 ? current.h : converted.h,
      s: converted.s,
      v: converted.v,
    }));
  }, []);

  const handleDisconnect = useCallback(async () => {
    setDisconnecting(true);
    try {
      await onDisconnect();
    } finally {
      setDisconnecting(false);
    }
  }, [onDisconnect]);

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {/*
        The app has exactly two screens and the Scan screen is "home". Going
        back therefore tears down the BLE link - the same action as
        Disconnect - so the header button simply reuses `handleDisconnect`.
      */}
      <View style={styles.topBar}>
        <Pressable
          onPress={handleDisconnect}
          disabled={disconnecting}
          accessibilityRole="button"
          accessibilityLabel="Back to home"
          accessibilityState={{ disabled: disconnecting, busy: disconnecting }}
          style={({ pressed }) => [
            styles.backButton,
            pressed && styles.backButtonPressed,
          ]}
        >
          {disconnecting ? (
            <ActivityIndicator size="small" color={theme.text} />
          ) : (
            <>
              <Text style={styles.backChevron}>‹</Text>
              <Text style={styles.backLabel}>Home</Text>
            </>
          )}
        </Pressable>

        <View style={styles.topActions}>
          <View style={styles.liveBadge}>
            <View style={styles.liveDot} />
            <Text style={styles.liveText}>Live</Text>
          </View>
          <ThemeToggle />
        </View>
      </View>

      <View style={styles.titleBlock}>
        <Text style={styles.title}>Color</Text>
        <Text style={styles.subtitle} numberOfLines={1}>
          {deviceName}
        </Text>
      </View>

      {error ? <Notice message={error} onDismiss={onDismissError} /> : null}

      {/* Live preview - exactly what the ESP32 is being told to show. */}
      <View style={[styles.preview, { backgroundColor: hex }]}>
        <View style={styles.previewOverlay}>
          <Text style={styles.previewHex}>{hex}</Text>
          <Text style={styles.previewRgb}>
            rgb({rgb.r}, {rgb.g}, {rgb.b})
          </Text>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Effect</Text>
        <View style={styles.effects}>
          {EFFECTS.map(item => {
            const active = item.id === effect;
            return (
              <Pressable
                key={item.id}
                onPress={() => setEffect(item.id)}
                accessibilityRole="button"
                accessibilityLabel={`Effect ${item.name}`}
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [
                  styles.effectChip,
                  active && styles.effectChipActive,
                  pressed && styles.effectChipPressed,
                ]}
              >
                <Text
                  style={[
                    styles.effectLabel,
                    active && styles.effectLabelActive,
                  ]}
                >
                  {item.name}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <Text style={styles.effectHint}>{activeEffect.description}</Text>

        <View style={styles.spacer} />

        <SliderRow
          label="Speed"
          value={speed}
          min={MIN_SPEED}
          max={MAX_SPEED}
          step={1}
          tint={theme.accent}
          disabled={effect === 0}
          format={value =>
            effect === 0 ? 'Static' : `${Math.round(value)}%`
          }
          onChange={value => setSpeed(value)}
        />
        <Text style={styles.effectHint}>
          {effect === 0
            ? 'Speed only applies to animated effects.'
            : 'Speed is sent once - the ESP32 animates locally.'}
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Hue</Text>
        <HueBar hue={hsv.h} onChange={hue => applyHsv({ h: hue })} />

        <View style={styles.spacer} />

        <SliderRow
          label="Saturation"
          value={hsv.s}
          min={0}
          max={1}
          step={0.01}
          tint={theme.accent}
          format={value => `${Math.round(value * 100)}%`}
          onChange={value => applyHsv({ s: value })}
        />
        <SliderRow
          label="Brightness"
          value={hsv.v}
          min={0}
          max={1}
          step={0.01}
          tint={theme.accent}
          format={value => `${Math.round(value * 100)}%`}
          onChange={value => applyHsv({ v: value })}
        />
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>RGB channels</Text>
        <SliderRow
          label="R"
          value={rgb.r}
          tint={theme.danger}
          onChange={value => applyRgb({ ...rgb, r: value })}
        />
        <SliderRow
          label="G"
          value={rgb.g}
          tint={theme.success}
          onChange={value => applyRgb({ ...rgb, g: value })}
        />
        <SliderRow
          label="B"
          value={rgb.b}
          tint={theme.accent}
          onChange={value => applyRgb({ ...rgb, b: value })}
        />
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Presets</Text>
        <View style={styles.presets}>
          {PRESETS.map(preset => (
            <Pressable
              key={preset.name}
              onPress={() => applyRgb(preset.color)}
              accessibilityRole="button"
              accessibilityLabel={`Set ${preset.name}`}
              style={({ pressed }) => [
                styles.preset,
                pressed && styles.presetPressed,
              ]}
            >
              <View
                style={[
                  styles.presetSwatch,
                  { backgroundColor: rgbToHex(preset.color) },
                ]}
              />
              <Text style={styles.presetLabel}>{preset.name}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <PrimaryButton
        label={disconnecting ? 'Disconnecting…' : 'Disconnect'}
        variant="danger"
        loading={disconnecting}
        onPress={handleDisconnect}
      />

      <Text style={styles.footer}>
        Sends mode + color + speed (5 bytes) to characteristic{' '}
        {BLE_CONFIG.characteristicUUID.slice(0, 8)}… at most every{' '}
        {BLE_CONFIG.writeThrottleMs} ms.
      </Text>
    </ScrollView>
  );
}

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    screen: {
      flex: 1,
    },
    content: {
      paddingHorizontal: 20,
      paddingTop: 16,
      paddingBottom: 32,
    },
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 14,
    },
    topActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    backButton: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      minHeight: 40,
      minWidth: 88,
      paddingHorizontal: 12,
      borderRadius: 999,
      backgroundColor: theme.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.border,
    },
    backButtonPressed: {
      opacity: 0.7,
    },
    backChevron: {
      color: theme.text,
      fontSize: 22,
      fontWeight: '800',
      marginRight: 4,
      marginTop: -2,
    },
    backLabel: {
      color: theme.text,
      fontSize: 14,
      fontWeight: '700',
    },
    titleBlock: {
      marginBottom: 18,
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
      marginTop: 4,
    },
    liveBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: theme.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.border,
    },
    liveDot: {
      width: 7,
      height: 7,
      borderRadius: 4,
      backgroundColor: theme.success,
      marginRight: 6,
    },
    liveText: {
      color: theme.success,
      fontSize: 12,
      fontWeight: '700',
      letterSpacing: 0.4,
    },
    preview: {
      height: 160,
      borderRadius: 24,
      borderWidth: 1,
      borderColor: theme.border,
      marginBottom: 16,
      justifyContent: 'flex-end',
      overflow: 'hidden',
    },
    previewOverlay: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingVertical: 12,
      backgroundColor: 'rgba(0, 0, 0, 0.35)',
    },
    previewHex: {
      color: '#FFFFFF',
      fontSize: 18,
      fontWeight: '800',
      letterSpacing: 1,
    },
    previewRgb: {
      color: 'rgba(255, 255, 255, 0.8)',
      fontSize: 12,
      fontVariant: ['tabular-nums'],
    },
    card: {
      backgroundColor: theme.surface,
      borderRadius: theme.radius,
      borderWidth: 1,
      borderColor: theme.border,
      padding: 16,
      marginBottom: 14,
    },
    sectionTitle: {
      color: theme.text,
      fontSize: 13,
      fontWeight: '700',
      textTransform: 'uppercase',
      letterSpacing: 1,
      marginBottom: 12,
    },
    spacer: {
      height: 12,
    },
    effects: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    effectChip: {
      flexGrow: 1,
      flexBasis: '46%',
      alignItems: 'center',
      paddingVertical: 12,
      borderRadius: 12,
      backgroundColor: theme.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.border,
    },
    effectChipActive: {
      backgroundColor: theme.accent,
      borderColor: theme.accent,
    },
    effectChipPressed: {
      opacity: 0.75,
    },
    effectLabel: {
      color: theme.text,
      fontSize: 13,
      fontWeight: '700',
      letterSpacing: 0.3,
    },
    effectLabelActive: {
      color: theme.onAccent,
    },
    effectHint: {
      color: theme.textMuted,
      fontSize: 12,
      lineHeight: 17,
      marginTop: 8,
    },
    presets: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      gap: 8,
    },
    preset: {
      flex: 1,
      alignItems: 'center',
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: theme.surfaceMuted,
      borderWidth: 1,
      borderColor: theme.border,
      gap: 6,
    },
    presetPressed: {
      opacity: 0.7,
    },
    presetSwatch: {
      width: 26,
      height: 26,
      borderRadius: 13,
      borderWidth: 1,
      borderColor: 'rgba(127, 127, 127, 0.45)',
    },
    presetLabel: {
      color: theme.textMuted,
      fontSize: 11,
      fontWeight: '600',
    },
    footer: {
      color: theme.textMuted,
      fontSize: 11,
      lineHeight: 16,
      textAlign: 'center',
      marginTop: 16,
    },
  });
