/** Colors, sizes and spacing used to draw a screen. The agent says what is there; the look belongs to the client. */
export interface PacaiTheme {
  dark: boolean;
  colors: {
    background: string;
    surface: string;
    text: string;
    muted: string;
    border: string;
    accent: string;
    accentText: string;
    danger: string;
    /** One color per `Chart` series (they repeat if there are more series). */
    series: string[];
  };
  gap: { none: number; small: number; medium: number; large: number };
  radius: number;
  fontSize: { body: number; title: number; subtitle: number; caption: number; metric: number };
  fontFamily?: string;
  monoFontFamily: string;
  /** Minimum width of each card in a `Stack direction=grid`. */
  gridMinWidth: number;
  /** Minimum width of each column of a `Table` (the table scrolls horizontally if it does not fit). */
  columnMinWidth: number;
}

const base = {
  gap: { none: 0, small: 6, medium: 12, large: 20 },
  radius: 10,
  fontSize: { body: 15, title: 19, subtitle: 16, caption: 13, metric: 24 },
  monoFontFamily: 'monospace',
  gridMinWidth: 140,
  columnMinWidth: 110,
};

/** The light theme, with the alfalfa green of the web demo. */
export const lightTheme: PacaiTheme = {
  ...base,
  dark: false,
  colors: {
    background: '#f6f5f1',
    surface: '#ffffff',
    text: '#1d1f1c',
    muted: '#6b6f67',
    border: '#dedcd4',
    accent: '#3f7d3a',
    accentText: '#ffffff',
    danger: '#b3412f',
    series: ['#3f7d3a', '#c48a2a', '#3d6fa8', '#a8506e', '#5d9a92', '#7d6aa8'],
  },
};

export const darkTheme: PacaiTheme = {
  ...base,
  dark: true,
  colors: {
    background: '#171916',
    surface: '#21241f',
    text: '#e8e9e4',
    muted: '#9ca096',
    border: '#353931',
    accent: '#79b56f',
    accentText: '#11140f',
    danger: '#e07b67',
    series: ['#79b56f', '#e0a94a', '#6f9fd6', '#d07c99', '#7fc2b8', '#a796d4'],
  },
};

/** What can be changed in a theme: any part, with colors one by one. */
export type PacaiThemeOverride = Partial<Omit<PacaiTheme, 'colors' | 'gap' | 'fontSize'>> & {
  colors?: Partial<PacaiTheme['colors']>;
  gap?: Partial<PacaiTheme['gap']>;
  fontSize?: Partial<PacaiTheme['fontSize']>;
};

/** A theme based on another one, with some values changed. */
export function createTheme(override: PacaiThemeOverride = {}, from: PacaiTheme = lightTheme): PacaiTheme {
  return {
    ...from,
    ...override,
    colors: { ...from.colors, ...override.colors },
    gap: { ...from.gap, ...override.gap },
    fontSize: { ...from.fontSize, ...override.fontSize },
  };
}

/** A `#rrggbb` color with transparency (0–1). Any other color format is returned as is. */
export function withAlpha(color: string, alpha: number): string {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return color;
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255).toString(16).padStart(2, '0');
  return color + a;
}

export { defaultStrings, englishStrings } from '@pacai-ui/lang-core';
export type { PacaiStrings } from '@pacai-ui/lang-core';
