/** Los tipos de `pacai.ui/1`: lo que recibe quien dibuja. El formato UI Lang sólo existe entre el modelo y el núcleo. */

export type Json = null | boolean | number | string | Json[] | { [clave: string]: Json };

/** Una referencia al estado de la pantalla: `$clave` en UI Lang. */
export interface Ref { $: string }

export type Action =
  | { send: string; with?: string[] }
  | { set: Record<string, Json> }
  | { open_url: string };

/** Un nodo de `pacai.ui/1`. */
export interface UINode {
  id: string;
  component: string;
  props?: Record<string, Json>;
  children?: string[];
  events?: Record<string, Action | Action[]>;
}

/** Un problema de una línea: la línea (desde 1) si se sabe, el id si se sabe y el motivo, en español. */
export interface Diagnostic { line: number | null; id: string | null; message: string }

/** El estado de una pantalla: lo que guardan los Input y Select por su `name`, y lo que pone `set`. */
export type ScreenState = Record<string, Json>;

/** Lo que una app declara que sabe dibujar (`hello.payload.render.ui` en PACAI). */
export interface CatalogDeclaration {
  /** `base` (los 12 componentes base) o `none`. Por defecto, `base`. */
  catalog?: 'base' | 'none';
  /** Componentes propios: nombre → `{description, positional, props (JSON Schema), children, events, example}`. */
  components?: Record<string, ComponentSpec>;
  /** Acciones que ejecuta la app. Por defecto, send, set y open_url. */
  actions?: Array<'send' | 'set' | 'open_url'>;
  limits?: { max_nodes?: number; max_depth?: number };
}

export interface ComponentSpec {
  description?: string;
  positional?: string;
  props: Record<string, unknown>;
  children?: boolean;
  events?: string[];
  inherit?: Record<string, string>;
  example?: UINode[];
}
