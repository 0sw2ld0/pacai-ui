import { Platform } from 'react-native';

/** Colores, tamaños y espaciados con los que se dibuja una pantalla. El agente dice qué hay; el aspecto es del cliente. */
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
    /** Un color por serie de `Chart` (se repiten si hay más series). */
    series: string[];
  };
  gap: { none: number; small: number; medium: number; large: number };
  radius: number;
  fontSize: { body: number; title: number; subtitle: number; caption: number; metric: number };
  fontFamily?: string;
  monoFontFamily: string;
  /** Ancho mínimo de cada tarjeta en un `Stack direction=grid`. */
  gridMinWidth: number;
  /** Ancho mínimo de cada columna de una `Table` (la tabla se desplaza en horizontal si no cabe). */
  columnMinWidth: number;
}

const mono = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }) ?? 'monospace';

const base = {
  gap: { none: 0, small: 6, medium: 12, large: 20 },
  radius: 10,
  fontSize: { body: 15, title: 19, subtitle: 16, caption: 13, metric: 24 },
  monoFontFamily: mono,
  gridMinWidth: 140,
  columnMinWidth: 110,
};

/** El tema claro, con el verde alfalfa de la demo web. */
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

/** Lo que se puede cambiar de un tema: cualquier parte, con los colores sueltos. */
export type PacaiThemeOverride = Partial<Omit<PacaiTheme, 'colors' | 'gap' | 'fontSize'>> & {
  colors?: Partial<PacaiTheme['colors']>;
  gap?: Partial<PacaiTheme['gap']>;
  fontSize?: Partial<PacaiTheme['fontSize']>;
};

/** Un tema a partir de otro con algunos valores cambiados. */
export function createTheme(override: PacaiThemeOverride = {}, from: PacaiTheme = lightTheme): PacaiTheme {
  return {
    ...from,
    ...override,
    colors: { ...from.colors, ...override.colors },
    gap: { ...from.gap, ...override.gap },
    fontSize: { ...from.fontSize, ...override.fontSize },
  };
}

/** Los textos que pone el cliente (no el agente). Por defecto, en español, como la demo web y la app de Mac. */
export interface PacaiStrings {
  showMore: string;
  showLess: string;
  noResults: string;
  submit: string;
  required: string;
  yes: string;
  no: string;
  /** Para el resumen legible de una acción («Pulsé «Guardar»», «Envié el formulario «Mandar»», «Elegí «T-1»»). */
  pressed: string;
  submitted: string;
  chose: string;
  /** Para la descripción accesible de un `Chart`. */
  chart: string;
}

export const defaultStrings: PacaiStrings = {
  showMore: 'Ver más',
  showLess: 'Ver menos',
  noResults: 'Sin resultados',
  submit: 'Enviar',
  required: 'obligatorio',
  yes: 'Sí',
  no: 'No',
  pressed: 'Pulsé',
  submitted: 'Envié el formulario',
  chose: 'Elegí',
  chart: 'Gráfico',
};

export const englishStrings: PacaiStrings = {
  showMore: 'Show more',
  showLess: 'Show less',
  noResults: 'No results',
  submit: 'Submit',
  required: 'required',
  yes: 'Yes',
  no: 'No',
  pressed: 'I pressed',
  submitted: 'I submitted the form',
  chose: 'I chose',
  chart: 'Chart',
};

/** Un color `#rrggbb` con transparencia (0–1). Otro formato de color se devuelve tal cual. */
export function withAlpha(color: string, alpha: number): string {
  if (!/^#[0-9a-f]{6}$/i.test(color)) return color;
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255).toString(16).padStart(2, '0');
  return color + a;
}
