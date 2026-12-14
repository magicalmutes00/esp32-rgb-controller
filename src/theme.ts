/**
 * Design tokens for both color schemes.
 *
 * Components never import a palette directly - they read the active one from
 * `useTheme()` (see `src/ThemeContext.tsx`) so the theme toggle can re-render
 * everything at once.
 */

export type ThemeMode = 'light' | 'dark';

export type Palette = {
  bg: string;
  surface: string;
  surfaceMuted: string;
  border: string;
  text: string;
  textMuted: string;
  accent: string;
  accentPressed: string;
  /** Text/icon color drawn on top of `accent`. */
  onAccent: string;
  success: string;
  warning: string;
  danger: string;
  /** Text/icon color drawn on top of `danger`. */
  onDanger: string;
  track: string;
};

const radius = 16;
const spacing = (multiplier: number) => multiplier * 8;

export const darkTheme = {
  mode: 'dark' as ThemeMode,
  bg: '#0B0F14',
  surface: '#141B23',
  surfaceMuted: '#1B2530',
  border: '#26313D',
  text: '#E9EEF4',
  textMuted: '#8B99A8',
  accent: '#4DA3FF',
  accentPressed: '#3B87DA',
  onAccent: '#04121F',
  success: '#3DDC97',
  warning: '#F5C451',
  danger: '#FF6B6B',
  onDanger: '#1A0909',
  track: '#2B3743',
  radius,
  spacing,
};

export const lightTheme: typeof darkTheme = {
  mode: 'light',
  bg: '#F3F6FA',
  surface: '#FFFFFF',
  surfaceMuted: '#E9EFF6',
  border: '#D5DFEA',
  text: '#0E1520',
  textMuted: '#5D6B7C',
  accent: '#2F7FE0',
  accentPressed: '#2568BC',
  onAccent: '#FFFFFF',
  success: '#1E9E6A',
  warning: '#B7791F',
  danger: '#D64545',
  onDanger: '#FFFFFF',
  track: '#D6DEE8',
  radius,
  spacing,
};

export type Theme = typeof darkTheme;

export const themes: Record<ThemeMode, Theme> = {
  dark: darkTheme,
  light: lightTheme,
};
