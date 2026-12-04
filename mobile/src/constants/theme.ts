/**
 * Design tokens. Every colour, size and font weight used by the UI comes from
 * here, so the app has one consistent, high-contrast look that stays readable
 * on a sunny sideline in both light and dark mode.
 */
import { Platform, type TextStyle } from 'react-native';

export interface Palette {
  /** Screen background. */
  bg: string;
  /** Cards, sheets and bars that sit on the background. */
  surface: string;
  /** Inset areas inside a surface (inputs, unselected tiles). */
  surfaceAlt: string;
  /** Pressed state of a surface. */
  surfacePressed: string;
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textTertiary: string;
  /** Brand / selection colour ("on the field"). */
  primary: string;
  primaryPressed: string;
  /** Text and icons drawn on top of `primary`. */
  onPrimary: string;
  primarySoft: string;
  /** Text drawn on `primarySoft`. */
  primaryStrong: string;
  /** Minimum reached. */
  success: string;
  successSoft: string;
  successStrong: string;
  /** Close to the minimum / needs attention. */
  warning: string;
  warningSoft: string;
  warningStrong: string;
  /** Short of the minimum / destructive actions. */
  danger: string;
  dangerSoft: string;
  dangerStrong: string;
  onDanger: string;
  /** Dimmed backdrop behind dialogs. */
  scrim: string;
  /** Drop shadow colour. */
  shadow: string;
}

export const LightPalette: Palette = {
  bg: '#F3F5F9',
  surface: '#FFFFFF',
  surfaceAlt: '#EDF0F5',
  surfacePressed: '#E3E7EE',
  border: '#DADFE8',
  borderStrong: '#B9C1CF',
  text: '#0D1626',
  textSecondary: '#4D586B',
  textTertiary: '#6F7A8C',
  primary: '#1B4FD8',
  primaryPressed: '#163FB0',
  onPrimary: '#FFFFFF',
  primarySoft: '#E2EAFF',
  primaryStrong: '#1740B4',
  success: '#15803D',
  successSoft: '#DDF7E5',
  successStrong: '#0F6630',
  warning: '#B45309',
  warningSoft: '#FDF0CC',
  warningStrong: '#8A3F06',
  danger: '#C02626',
  dangerSoft: '#FDE3E3',
  dangerStrong: '#9B1C1C',
  onDanger: '#FFFFFF',
  scrim: 'rgba(8, 15, 30, 0.55)',
  shadow: '#0B1730',
};

export const DarkPalette: Palette = {
  bg: '#0A111E',
  surface: '#131C2D',
  surfaceAlt: '#1B263B',
  surfacePressed: '#243149',
  border: '#28354D',
  borderStrong: '#3C4C69',
  text: '#F2F5FA',
  textSecondary: '#AEB8CA',
  textTertiary: '#8490A6',
  primary: '#6C98FF',
  primaryPressed: '#8AAEFF',
  onPrimary: '#061130',
  primarySoft: '#1A2B57',
  primaryStrong: '#A9C3FF',
  success: '#4ADE80',
  successSoft: '#0F3320',
  successStrong: '#86EFAC',
  warning: '#FBBF24',
  warningSoft: '#3A2B08',
  warningStrong: '#FCD34D',
  danger: '#F87171',
  dangerSoft: '#3D1414',
  dangerStrong: '#FCA5A5',
  onDanger: '#2B0808',
  scrim: 'rgba(0, 0, 0, 0.65)',
  shadow: '#000000',
};

export type Tone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger';

/** Foreground / background pair for a status pill, tile badge, banner ... */
export function toneColors(p: Palette, tone: Tone): { fg: string; bg: string; solid: string; onSolid: string } {
  switch (tone) {
    case 'primary':
      return { fg: p.primaryStrong, bg: p.primarySoft, solid: p.primary, onSolid: p.onPrimary };
    case 'success':
      return { fg: p.successStrong, bg: p.successSoft, solid: p.success, onSolid: p.onPrimary };
    case 'warning':
      return { fg: p.warningStrong, bg: p.warningSoft, solid: p.warning, onSolid: p.onPrimary };
    case 'danger':
      return { fg: p.dangerStrong, bg: p.dangerSoft, solid: p.danger, onSolid: p.onDanger };
    default:
      return { fg: p.textSecondary, bg: p.surfaceAlt, solid: p.textSecondary, onSolid: p.surface };
  }
}

export const Spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

export const Radius = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 22,
  pill: 999,
} as const;

/** Smallest comfortable tap target (points). */
export const MIN_TOUCH = 48;

/** Content never grows wider than this on tablets / web. */
export const MAX_CONTENT_WIDTH = 720;

const ROUNDED = Platform.select({ ios: 'ui-rounded', default: undefined });

export type TextVariant =
  | 'display'
  | 'title'
  | 'heading'
  | 'subheading'
  | 'body'
  | 'bodyStrong'
  | 'label'
  | 'caption'
  | 'overline'
  | 'number';

export const Typography: Record<TextVariant, TextStyle> = {
  display: { fontSize: 32, lineHeight: 38, fontWeight: '800', letterSpacing: -0.5 },
  title: { fontSize: 24, lineHeight: 30, fontWeight: '800', letterSpacing: -0.3 },
  heading: { fontSize: 19, lineHeight: 24, fontWeight: '700' },
  subheading: { fontSize: 16, lineHeight: 22, fontWeight: '700' },
  body: { fontSize: 16, lineHeight: 23, fontWeight: '400' },
  bodyStrong: { fontSize: 16, lineHeight: 23, fontWeight: '600' },
  label: { fontSize: 14, lineHeight: 19, fontWeight: '600' },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '500' },
  overline: { fontSize: 12, lineHeight: 16, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase' },
  /** Big jersey numbers and counters: rounded on iOS, fixed-width digits everywhere. */
  number: { fontSize: 22, lineHeight: 26, fontWeight: '800', fontFamily: ROUNDED, fontVariant: ['tabular-nums'] },
};

/**
 * A window shorter than this is a phone on its side (or a small split-screen window):
 * there is no room for bars pinned above and below the content.
 */
export const SHORT_WINDOW_HEIGHT = 480;

/** Colours offered for team badges. All have enough contrast for white text. */
export const TEAM_COLORS = [
  '#1B4FD8', // blue
  '#C02626', // red
  '#15803D', // green
  '#B45309', // orange
  '#7C3AED', // purple
  '#0E7490', // teal
  '#BE185D', // pink
  '#1F2937', // black
  '#92400E', // brown
  '#4D7C0F', // olive
  '#0F4C81', // navy
  '#A16207', // gold
] as const;

export function shadow(p: Palette, level: 1 | 2 = 1) {
  if (Platform.OS === 'android') return { elevation: level === 1 ? 2 : 6 };
  return {
    shadowColor: p.shadow,
    shadowOpacity: level === 1 ? 0.08 : 0.16,
    shadowRadius: level === 1 ? 6 : 16,
    shadowOffset: { width: 0, height: level === 1 ? 2 : 6 },
  };
}
