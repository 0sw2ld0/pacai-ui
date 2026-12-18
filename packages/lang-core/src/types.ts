/** The types of `pacai.ui/1`: what the renderer receives. The UI Lang format only exists between the model and the core. */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** A reference to the screen state: `$clave` in UI Lang. */
export interface Ref { $: string }

export type LanguageVersion = '1.0' | '1.1';
/** Reader revision. It is independent of the syntax of the view. */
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
/** `field` (1.5): the field of the result that the prop receives, if the result is an object. */
export type ToolQuery = { tool: string; args: Record<string, Json>; field?: string };

export type Action =
  | { send: string; with?: string[] }
  | { set: Record<string, Json> }
  | { open_url: string }
  | ToolCall;

/** A node of `pacai.ui/1`. */
export interface UINode {
  id: string;
  component: string;
  props?: Record<string, Json>;
  children?: string[];
  events?: Record<string, Action | Action[]>;
}

/** A problem in a line: the line (from 1) if known, the id if known, and the reason, in Spanish. */
export interface Diagnostic { line: number | null; id: string | null; message: string }

/** The state of a screen: what the Inputs and Selects store under their `name`, and what `set` puts in. */
export type ScreenState = Record<string, Json>;

/** What an app declares it can draw (`hello.payload.render.ui` in PACAI). */
export interface CatalogDeclaration {
  /** `base` (the 12 base components) or `none`. Defaults to `base`. */
  catalog?: 'base' | 'none';
  /** Custom components: name → `{description, positional, props (JSON Schema), children, events, example}`. */
  components?: Record<string, ComponentSpec>;
  /** Actions the app runs. Defaults to send, set and open_url. */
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
  /** 1.5: the props in `props.properties` that can receive the result of a query. */
  queries?: readonly string[];
  example?: UINode[];
}
