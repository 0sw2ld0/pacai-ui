/**
 * API pública de PACAI UI Lang sobre el catálogo, el lector, el generador de prompt y la sesión. Véase API.md.
 */
import type { CatalogDeclaration, Diagnostic, LanguageVersion, ReaderCompatibility, ReaderOptions, ScreenState, UINode } from '../types.ts';
import { CatalogCore, targetErrors } from './catalog.ts';
import { pyEq, splitlines } from './py.ts';
import { CUT_BLOCK, cutOf, cutErrors, readCompleted, cutRequest, losesNodes } from './corte.ts';
import type { Cut } from './corte.ts';
import { extended, partials } from './parcial.ts';
import { CANONICAL_QUERY_NOTE, FENCE_11, FENCE_ALIAS_11, toolPrompt } from './tools.ts';
import { manual } from './prompt.ts';
import { Vistas, split } from './session.ts';
import type { Attrs, ScreenUpdate, Chunk, View } from './session.ts';
import { Flow, toIndentedLang, applyChangeBlock, cards } from './ui-lang.ts';

export type { ScreenUpdate };
export type MessagePart = Chunk;

/** El catálogo: los 12 componentes base (salvo `catalog: 'none'`) más los propios, con PACAI UI Lang. */
export class Catalog extends CatalogCore {
  components(): string[] {
    return this.componentes();
  }

  /** `errores_del_nodo`: los errores de un nodo `pacai.ui/1` en este catálogo. */
  nodeErrors(node: unknown, version: LanguageVersion = '1.0'): string[] {
    return this.forVersion(version).erroresDelNodo(node);
  }

  examples(): UINode[] {
    return this.ejemplos();
  }
}

/** `Catalogo.de(declaracion, entorno={})`. */
export function createCatalog(declaration?: CatalogDeclaration): Catalog {
  return new Catalog(declaration);
}

/** Comprueba que el resultado JSON se pueda dibujar en el destino de una consulta de un componente base. */
export function toolDestinationErrors(component: string, value: unknown): string[] {
  return targetErrors(component, value);
}

export interface ParseResult { nodes: UINode[]; diagnostics: Diagnostic[] }

function readerOptions(input?: LanguageVersion | ReaderOptions, fallback: LanguageVersion = '1.0'): Required<ReaderOptions> {
  if (typeof input === 'string') return { version: input, compat: '1.5' };
  return { version: input?.version ?? fallback, compat: input?.compat ?? '1.5' };
}

/** `ui_lang.Flujo`: un alta que llega por trozos. */
export class StreamParser {
  private stream: Flow;
  private texto = '';
  private cut: Cut | null = null;

  constructor(catalog: CatalogCore, options?: LanguageVersion | ReaderOptions) {
    const { version, compat } = readerOptions(options);
    this.stream = new Flow(catalog.forVersion(version, extended(compat)), compat);
  }

  /** Las publicaciones nuevas que deja este trozo: cada una, la lista de nodos de un `patch`. */
  push(chunk: string): UINode[][] {
    this.texto += chunk;
    return this.stream.feed(chunk);
  }

  /** `cut: true`: el texto se acabó sin la valla de cierre. Se avisa, y `retryRequest` y `retry` piden y añaden lo que falta. */
  close(options?: { cut?: boolean }): ParseResult {
    const [nodes, diagnostics] = this.stream.cerrar();
    this.cut = options?.cut && extended(this.stream.compat) ? cutOf(splitlines(this.texto), this.stream.catalogo) : null;
    if (this.cut) return { nodes, diagnostics: [...diagnostics, { line: null, id: null, message: CUT_BLOCK }] };
    return { nodes, diagnostics };
  }

  /** Lo que el motor arregló sin cambiar lo pedido. */
  get repairs(): string[] {
    return this.stream.reparaciones;
  }

  /** Lo que se le pide al modelo para corregir los diagnósticos, una vez. */
  retryRequest(diagnostics: Diagnostic[]): string {
    return this.cut ? cutRequest(this.cut, cutErrors(this.cut, this.stream.catalogo, this.stream.compat)) : this.stream.peticion(diagnostics);
  }

  /** Las líneas que manda el modelo tras `retryRequest` (una sola vez). */
  retry(text: string): ParseResult {
    if (this.cut) {
      const before = this.stream.cerrar();
      const stream = readCompleted(this.cut, text, this.stream.catalogo, this.stream.compat);
      const [nodes, diagnostics] = stream.cerrar();
      this.cut = null;
      const notice = { line: null, id: null, message: CUT_BLOCK };
      if (losesNodes(before[0].map((n) => n.id), nodes, diagnostics.length > 0)) return { nodes: before[0], diagnostics: [...diagnostics, notice] };
      this.stream = stream;
      return { nodes, diagnostics };
    }
    const [nodes, diagnostics] = this.stream.retry(text);
    return { nodes, diagnostics };
  }
}

/** `traducir`: un alta completa de una vez. */
export function parse(text: string, catalog: CatalogCore, options?: LanguageVersion | ReaderOptions): ParseResult & { repairs: string[] } {
  const { version, compat } = readerOptions(options);
  return readWhole(text, new Flow(catalog.forVersion(version, extended(compat)), compat));
}

function readWhole(text: string, stream: Flow): ParseResult & { repairs: string[] } {
  stream.feed(text.endsWith('\n') ? text : text + '\n');
  const [nodes, diagnostics] = stream.cerrar();
  return { nodes, diagnostics, repairs: [...stream.reparaciones] };
}

export type ChangeResult =
  | { ok: true; nodes: UINode[]; updated: UINode[]; removed: string[]; notices: string[]; diagnostics: Diagnostic[] }
  | { ok: false; diagnostics: Diagnostic[] };

function asMap(screen: Record<string, UINode> | Map<string, UINode>): Map<string, UINode> {
  return screen instanceof Map ? screen : new Map(Object.entries(screen));
}

/** `aplicar_cambio`: un bloque de cambios contra una pantalla, entero o nada. La pantalla no se toca. */
export function applyChange(screen: Record<string, UINode> | Map<string, UINode>, text: string, catalog: CatalogCore,
  options?: LanguageVersion | ReaderOptions): ChangeResult {
  const { version, compat } = readerOptions(options);
  const [change, diagnostics] = applyChangeBlock(asMap(screen), text, catalog.forVersion(version, extended(compat)), compat);
  if (change === null) return { ok: false, diagnostics };
  return { ok: true, nodes: [...change.nodos.values()], updated: change.actualizados, removed: change.borrados,
    notices: change.avisos, diagnostics };
}

/** `a_lang_sangria`: los nodos escritos con sangría desde `root`. `compat`: la lectura que los va a leer. */
export function toLang(nodes: UINode[], catalog: CatalogCore, compat: ReaderCompatibility = '1.5'): string {
  return toIndentedLang(nodes, cards(catalog.paraCondiciones(extended(compat))));
}

export interface SystemPromptOptions {
  /** Texto que va delante del manual del formato. */
  preamble?: string;
  /** Reglas de la app que se añaden después del manual. */
  rules?: readonly string[];
  /** Pantallas completas en PACAI UI Lang. Se omiten si dan diagnósticos o requieren reparaciones. */
  examples?: readonly string[];
  /** La revisión de lectura: con `1.0` o `1.2` sale el manual que tenían esos paquetes. `PacaiConversation` pasa la suya. */
  compat?: ReaderCompatibility;
}

/** `Catalogo.manual()` con PACAI UI Lang y las instrucciones opcionales de la app. */
export function systemPrompt(catalog: CatalogCore, options?: SystemPromptOptions): string {
  const fenceRule = Object.keys(catalog.tools).length
    ? `\nPACAI UI Lang 1.1 with tools: open the block exactly with \`\`\`${FENCE_11} view=name. `
      + `Do not use ${FENCE_ALIAS_11} or pacai-ui. Keep each view on its original version.\n`
    : '';
  const withQueries = extended(options?.compat ?? '1.5');
  const base = fenceRule + manual(catalog, options?.compat) + toolPrompt(catalog.tools, withQueries ? catalog.consultasDeclaradas() : undefined);
  if (!options) return base;

  const preamble = options.preamble?.trim();
  const rules = options.rules?.map((rule) => rule.trim()).filter(Boolean) ?? [];
  const examples: string[] = [];
  for (const example of options.examples ?? []) {
    const parts = splitMessage(example, catalog, { compat: '1.0' });
    const block = parts.find((part) => part.type === 'ui');
    const fenced = block?.type === 'ui';
    if (fenced && (!block.attrs.lang || block.attrs.alias11 === true || parts.some((part) => part !== block &&
      (part.type === 'ui' || part.text.trim())))) continue;
    const version = fenced ? block.attrs.lang11 === true ? '1.1' : '1.0' : languageVersion(catalog);
    // La lectura 1.0 es la más estricta. Con la 1.5 también valen los ejemplos que usan sus condiciones.
    const revisions: ReaderCompatibility[] = withQueries ? ['1.0', '1.5'] : ['1.0'];
    const read = revisions.map((compat) => readWhole(fenced ? block.lines.join('\n') : example,
      new Flow(catalog.forVersion(version, withQueries), compat)))
      .find(({ nodes, diagnostics, repairs }) => nodes.length && !diagnostics.length
        && repairs.every((repair) => repair.endsWith(`: ${CANONICAL_QUERY_NOTE}`)));
    if (!read) continue;
    const { nodes } = read;
    const written = toLang(nodes, catalog, options.compat);
    if (version === '1.0') examples.push(written);
    else {
      const view = fenced && typeof block.attrs.view === 'string' ? block.attrs.view : 'example';
      examples.push(['```' + FENCE_11 + ' view=' + view, written, '```'].join('\n'));
    }
  }

  let prompt = preamble ? preamble + '\n\n' + base.trimStart() : base;
  if (rules.length) prompt += '\nApplication rules:\n' + rules.map((rule) => '- ' + rule).join('\n') + '\n';
  if (examples.length) prompt += '\nApplication screen examples:\n' + examples.join('\n\n') + '\n';
  return prompt;
}

export function languageVersion(catalogOrVersion?: Pick<CatalogCore, 'tools'> | LanguageVersion): LanguageVersion {
  if (typeof catalogOrVersion === 'string') return catalogOrVersion;
  return catalogOrVersion && Object.keys(catalogOrVersion.tools).length ? '1.1' : '1.0';
}

export interface SplitMessageOptions extends ReaderOptions { catalog?: CatalogCore }

export function splitMessage(text: string, input?: Pick<CatalogCore, 'tools'> | LanguageVersion | SplitMessageOptions,
  options?: LanguageVersion | ReaderOptions): MessagePart[] {
  const inline = typeof input === 'object' && !('tools' in input) ? input : undefined;
  const catalog = typeof input === 'object' && 'tools' in input ? input : inline?.catalog;
  const fallback = languageVersion(typeof input === 'string' ? input : catalog);
  const { version, compat } = readerOptions(options ?? inline, fallback);
  return split(text, true, version === '1.1', catalog instanceof CatalogCore ? catalog : undefined, compat);
}

export interface ScreenSnapshot { version?: LanguageVersion; nodes: Record<string, UINode>; rev: number; state: ScreenState }

/** Las pantallas de una sesión, para guardarlas (`Screens.toJSON`) y recuperarlas (`Screens.fromJSON`). */
export interface ScreensJSON {
  views: Array<{ version?: LanguageVersion; view: string; rev: number; nodes: UINode[]; state: ScreenState; history?: ScreenHistoryJSON }>;
  last: string | null;
}

/** Lo que hace falta para deshacer los últimos cambios de una vista, del más viejo al más nuevo: los ids que tenía, en su
 * orden, y sólo los nodos que no son iguales en el paso siguiente. */
export type ScreenHistoryJSON = Array<{ ids: string[]; nodes: UINode[] }>;

function historyToJSON(entry: View): ScreenHistoryJSON {
  return entry.historial.map((nodes, k) => {
    const after = entry.historial[k + 1] ?? entry.nodos;
    return { ids: [...nodes.keys()], nodes: [...nodes.values()].filter((node) => !pyEq(after.get(node.id) ?? null, node)) };
  });
}

function historyFromJSON(json: ScreenHistoryJSON, nodes: Map<string, UINode>): View['historial'] {
  const output: View['historial'] = [];
  let after = nodes;
  for (const { ids, nodes } of [...json].reverse()) {
    const owned = new Map(nodes.map((node) => [node.id, node]));
    after = new Map(ids.flatMap((id): Array<[string, UINode]> => {
      const node = owned.get(id) ?? after.get(id);
      return node ? [[id, node]] : [];
    }));
    output.unshift(after);
  }
  return output;
}

// Las `Vistas` de cada `Screens`, para `PacaiConversation` (no forma parte de la API pública).
const VISTAS = new WeakMap<Screens, Vistas>();

/** @internal Las `Vistas` que hay detrás de un `Screens`. */
export function vistasDe(screens: Screens): Vistas {
  return VISTAS.get(screens)!;
}

/** @internal Aplica el bloque y, en conversación, guarda el plan de reintento si hace falta. */
export function applyBlock(screens: Screens, attrs: Attrs, lines: string[], retry = false, unclosed = false) {
  if (attrs.lang11 === true && screens.language !== '1.1') return { data: null, errors: [], repairs: [] };
  const vistas = vistasDe(screens);
  const [data, errors] = vistas.applyLang(attrs, lines, retry, unclosed);
  return { data, errors, repairs: [...vistas.reparaciones] };
}

function copy<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

/** `ui.Vistas`: las pantallas de una sesión. */
export class Screens {
  private readonly vistas: Vistas;
  readonly language: LanguageVersion;
  readonly compat: ReaderCompatibility;

  constructor(catalog: CatalogCore, options?: LanguageVersion | ReaderOptions) {
    const { version, compat } = readerOptions(options, languageVersion(catalog));
    this.language = version;
    this.compat = compat;
    this.vistas = new Vistas(catalog, compat);
    VISTAS.set(this, this.vistas);
  }

  get catalog(): CatalogCore {
    return this.vistas.catalogo;
  }

  version(view: string): LanguageVersion | null {
    const entry = this.vistas.get(view);
    return entry ? entry.version ?? '1.0' : null;
  }

  /** `ultima`: la última vista que cambió, o null. */
  get last(): string | null {
    return this.vistas.last;
  }

  /** Los nombres de las vistas, en el orden en que se crearon. */
  views(): string[] {
    return [...this.vistas.vistas.keys()];
  }

  /** La revisión de una vista, o null si no existe. */
  rev(view: string): number | null {
    return this.vistas.rev(view);
  }

  /** `resumen_lang`: las líneas planas de la vista en PACAI UI Lang (con `> hijos`), lo que lee el modelo para
   * cambiarla. Lanza un error si la vista no existe. */
  lines(view: string): string {
    return this.vistas.langSummary(view);
  }

  /** Las vistas (nodos, revisión y estado) y la última que cambió, como JSON. */
  toJSON(): ScreensJSON {
    return copy({
      views: [...this.vistas.vistas].map(([view, v]) => ({ view, rev: v.rev, nodes: [...v.nodos.values()], state: v.estado, ...(v.version && { version: v.version }),
        ...(v.historial.length && { history: historyToJSON(v) }) })),
      last: this.vistas.last,
    });
  }

  /** Las pantallas que guardó `toJSON`, con este catálogo. */
  static fromJSON(catalog: CatalogCore, json: ScreensJSON, options?: LanguageVersion | ReaderOptions): Screens {
    const screens = new Screens(catalog, options);
    const vistas = screens.vistas;
    for (const v of copy(json.views)) {
      const nodes = new Map(v.nodes.map((n) => [n.id, n]));
      vistas.vistas.set(v.view, { rev: v.rev, nodos: nodes, estado: v.state ?? {}, turn: null, ...(v.version && { version: v.version }),
        historial: partials(screens.compat) && v.history ? historyFromJSON(v.history, nodes) : [] });
    }
    vistas.last = json.last ?? null;
    return screens;
  }

  /** `aplicar_lang`: el `data` del bloque (null si no quedó nada válido), los errores y las reparaciones. */
  apply(attrs: Attrs, lines: string[]): { data: ScreenUpdate | null; errors: string[]; repairs: string[] } {
    return applyBlock(this, attrs, lines);
  }

  /** Si `undo` tiene algo que deshacer en esa vista (por defecto, la última que cambió). */
  canUndo(view: string | null = this.last): boolean {
    return view !== null && (this.vistas.get(view)?.historial.length ?? 0) > 0;
  }

  /** Deja la vista como estaba antes de su último cambio, con una revisión más. Null si no hay nada que deshacer. */
  undo(view: string | null = this.last): ScreenUpdate | null {
    return view === null ? null : this.vistas.deshacer(view);
  }

  get(view: string): ScreenSnapshot | undefined {
    const entry = this.vistas.get(view);
    if (entry === undefined) return undefined;
    return { nodes: Object.fromEntries(entry.nodos), rev: entry.rev, state: entry.estado, ...(entry.version && { version: entry.version }) };
  }
}
