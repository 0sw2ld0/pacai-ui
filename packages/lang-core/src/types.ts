/** Los tipos de `pacai.ui/1`: lo que recibe quien dibuja. El formato UI Lang sólo existe entre el modelo y el núcleo. */

export type Json = null | boolean | number | string | Json[] | { [clave: string]: Json };

/** Una referencia al estado de la pantalla: `$clave` en UI Lang. */
export interface Ref { $: string }

export type LanguageVersion = '1.0' | '1.1';
/** Revisión del lector. Es independiente de la sintaxis de la vista. */
export type ReaderCompatibility = '1.0' | '1.2' | '1.3' | '1.4' | '1.5';
export interface ReaderOptions {
  version?: LanguageVersion;
  compat?: ReaderCompatibility;
}
export type ToolSchema = boolean | Record<string, unknown>;
export type ToolSpec = { description: string; inputSchema: Record<string, unknown>; outputSchema: ToolSchema } & (
  | { kind: 'query' }
  | { kind: 'mutation'; invalidates?: readonly string[] }
);
export type ToolCall = { call: string; with?: string[] | Record<string, string>; fromItem?: Record<string, string> };
/** `field` (1.5): el campo del resultado que recibe la prop, si el resultado es un objeto. */
export type ToolQuery = { tool: string; args: Record<string, Json>; field?: string };

export type Action =
  | { send: string; with?: string[] }
  | { set: Record<string, Json> }
  | { open_url: string }
  | ToolCall;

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
  tools?: Record<string, ToolSpec>;
  limits?: { max_nodes?: number; max_depth?: number };
}

export interface ComponentSpec {
  description?: string;
  positional?: string;
  props: Record<string, unknown>;
  children?: boolean;
  events?: string[];
  inherit?: Record<string, string>;
  /** 1.5: las props de `props.properties` que pueden recibir el resultado de una consulta. */
  queries?: readonly string[];
  example?: UINode[];
}
