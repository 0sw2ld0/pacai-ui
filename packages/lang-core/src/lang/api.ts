/**
 * Public PACAI UI Lang API over the catalog, the reader, the prompt generator and the session. See API.md.
 */
import type { CatalogDeclaration, Diagnostic, LanguageVersion, ReaderCompatibility, ReaderOptions, ScreenState, UINode } from '../types.ts';
import { CatalogCore, targetErrors } from './catalog.ts';
import { pyEq, splitlines } from './py.ts';
import { CUT_BLOCK, cutOf, cutErrors, readCompleted, cutRequest, losesNodes } from './corte.ts';
import type { Cut } from './corte.ts';
import { extended, partials } from './parcial.ts';
import { CANONICAL_QUERY_NOTE, FENCE_11, FENCE_ALIAS_11, toolPrompt } from './tools.ts';
import { manual } from './prompt.ts';
import { Views, split } from './session.ts';
import type { Attrs, ScreenUpdate, Chunk, View } from './session.ts';
import { Flow, toIndentedLang, applyChangeBlock, cards } from './ui-lang.ts';

export type { ScreenUpdate };
export type MessagePart = Chunk;

/** The catalog: the 12 base components (except with `catalog: 'none'`) plus the custom ones, with PACAI UI Lang. */
export class Catalog extends CatalogCore {
  components(): string[] {
    return this.componentes();
  }

  /** `errores_del_nodo`: the errors of a `pacai.ui/1` node in this catalog. */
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

/** Checks that the JSON result can be drawn in the target of a base component's query. */
export function toolDestinationErrors(component: string, value: unknown): string[] {
  return targetErrors(component, value);
}

export interface ParseResult { nodes: UINode[]; diagnostics: Diagnostic[] }

function readerOptions(input?: LanguageVersion | ReaderOptions, fallback: LanguageVersion = '1.0'): Required<ReaderOptions> {
  if (typeof input === 'string') return { version: input, compat: '1.5' };
  return { version: input?.version ?? fallback, compat: input?.compat ?? '1.5' };
}

/** `ui_lang.Flujo`: a creation that arrives in chunks. */
export class StreamParser {
  private stream: Flow;
  private text = '';
  private cut: Cut | null = null;

  constructor(catalog: CatalogCore, options?: LanguageVersion | ReaderOptions) {
    const { version, compat } = readerOptions(options);
    this.stream = new Flow(catalog.forVersion(version, extended(compat)), compat);
  }

  /** The new publications this chunk produces: each one is the node list of a `patch`. */
  push(chunk: string): UINode[][] {
    this.text += chunk;
    return this.stream.feed(chunk);
  }

  /** `cut: true`: the text ended without the closing fence. A notice is given, and `retryRequest` and `retry` ask for
   * and append what is missing. */
  close(options?: { cut?: boolean }): ParseResult {
    const [nodes, diagnostics] = this.stream.close();
    this.cut = options?.cut && extended(this.stream.compat) ? cutOf(splitlines(this.text), this.stream.catalog) : null;
    if (this.cut) return { nodes, diagnostics: [...diagnostics, { line: null, id: null, message: CUT_BLOCK }] };
    return { nodes, diagnostics };
  }

  /** What the engine repaired without changing what was asked for. */
  get repairs(): string[] {
    return this.stream.repairs;
  }

  /** What the model is asked, once, to fix the diagnostics. */
  retryRequest(diagnostics: Diagnostic[]): string {
    return this.cut ? cutRequest(this.cut, cutErrors(this.cut, this.stream.catalog, this.stream.compat)) : this.stream.request(diagnostics);
  }

  /** The lines the model sends after `retryRequest` (only once). */
  retry(text: string): ParseResult {
    if (this.cut) {
      const before = this.stream.close();
      const stream = readCompleted(this.cut, text, this.stream.catalog, this.stream.compat);
      const [nodes, diagnostics] = stream.close();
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

/** `traducir`: a whole creation at once. */
export function parse(text: string, catalog: CatalogCore, options?: LanguageVersion | ReaderOptions): ParseResult & { repairs: string[] } {
  const { version, compat } = readerOptions(options);
  return readWhole(text, new Flow(catalog.forVersion(version, extended(compat)), compat));
}

function readWhole(text: string, stream: Flow): ParseResult & { repairs: string[] } {
  stream.feed(text.endsWith('\n') ? text : text + '\n');
  const [nodes, diagnostics] = stream.close();
  return { nodes, diagnostics, repairs: [...stream.repairs] };
}

export type ChangeResult =
  | { ok: true; nodes: UINode[]; updated: UINode[]; removed: string[]; notices: string[]; diagnostics: Diagnostic[] }
  | { ok: false; diagnostics: Diagnostic[] };

function asMap(screen: Record<string, UINode> | Map<string, UINode>): Map<string, UINode> {
  return screen instanceof Map ? screen : new Map(Object.entries(screen));
}

/** `aplicar_cambio`: a block of changes against a screen, all or nothing. The screen itself is not modified. */
export function applyChange(screen: Record<string, UINode> | Map<string, UINode>, text: string, catalog: CatalogCore,
  options?: LanguageVersion | ReaderOptions): ChangeResult {
  const { version, compat } = readerOptions(options);
  const [change, diagnostics] = applyChangeBlock(asMap(screen), text, catalog.forVersion(version, extended(compat)), compat);
  if (change === null) return { ok: false, diagnostics };
  return { ok: true, nodes: [...change.nodes.values()], updated: change.updated, removed: change.removed,
    notices: change.notices, diagnostics };
}

/** `a_lang_sangria`: the nodes written with indent from `root`. `compat`: the reader revision that will read them. */
export function toLang(nodes: UINode[], catalog: CatalogCore, compat: ReaderCompatibility = '1.5'): string {
  return toIndentedLang(nodes, cards(catalog.paraCondiciones(extended(compat))));
}

export interface SystemPromptOptions {
  /** Text placed before the format manual. */
  preamble?: string;
  /** App rules appended after the manual. */
  rules?: readonly string[];
  /** Full screens in PACAI UI Lang. They are skipped if they produce diagnostics or need repairs. */
  examples?: readonly string[];
  /** The reader revision: `1.0` or `1.2` gives the manual those packages had. `PacaiConversation` passes its own. */
  compat?: ReaderCompatibility;
}

/** `Catalogo.manual()` with PACAI UI Lang and the app's optional instructions. */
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
    // The 1.0 reader is the strictest. With 1.5, examples that use its conditions are valid too.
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

/** The screens of a session, to save them (`Screens.toJSON`) and restore them (`Screens.fromJSON`). */
export interface ScreensJSON {
  views: Array<{ version?: LanguageVersion; view: string; rev: number; nodes: UINode[]; state: ScreenState; history?: ScreenHistoryJSON }>;
  last: string | null;
}

/** What is needed to undo the last changes of a view, from oldest to newest: the ids it had, in their order, and only
 * the nodes that are not equal in the next step. */
export type ScreenHistoryJSON = Array<{ ids: string[]; nodes: UINode[] }>;

function historyToJSON(entry: View): ScreenHistoryJSON {
  return entry.historial.map((nodes, k) => {
    const after = entry.historial[k + 1] ?? entry.nodes;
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

// The `Views` of each `Screens`, for `PacaiConversation` (not part of the public API).
const VIEWS = new WeakMap<Screens, Views>();

/** @internal The `Views` behind a `Screens`. */
export function viewsOf(screens: Screens): Views {
  return VIEWS.get(screens)!;
}

/** @internal Applies the block and, in a conversation, saves the retry plan if needed. */
export function applyBlock(screens: Screens, attrs: Attrs, lines: string[], retry = false, unclosed = false) {
  if (attrs.lang11 === true && screens.language !== '1.1') return { data: null, errors: [], repairs: [] };
  const viewSet = viewsOf(screens);
  const [data, errors] = viewSet.applyLang(attrs, lines, retry, unclosed);
  return { data, errors, repairs: [...viewSet.repairs] };
}

function copy<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

/** `ui.Vistas`: the screens of a session. */
export class Screens {
  private readonly viewSet: Views;
  readonly language: LanguageVersion;
  readonly compat: ReaderCompatibility;

  constructor(catalog: CatalogCore, options?: LanguageVersion | ReaderOptions) {
    const { version, compat } = readerOptions(options, languageVersion(catalog));
    this.language = version;
    this.compat = compat;
    this.viewSet = new Views(catalog, compat);
    VIEWS.set(this, this.viewSet);
  }

  get catalog(): CatalogCore {
    return this.viewSet.catalog;
  }

  version(view: string): LanguageVersion | null {
    const entry = this.viewSet.get(view);
    return entry ? entry.version ?? '1.0' : null;
  }

  /** `ultima`: the last view that changed, or null. */
  get last(): string | null {
    return this.viewSet.last;
  }

  /** The names of the views, in the order they were created. */
  views(): string[] {
    return [...this.viewSet.views.keys()];
  }

  /** The revision of a view, or null if it does not exist. */
  rev(view: string): number | null {
    return this.viewSet.rev(view);
  }

  /** `resumen_lang`: the flat lines of the view in PACAI UI Lang (with `> hijos`), which the model reads to change
   * it. Throws an error if the view does not exist. */
  lines(view: string): string {
    return this.viewSet.langSummary(view);
  }

  /** The views (nodes, revision and state) and the last one that changed, as JSON. */
  toJSON(): ScreensJSON {
    return copy({
      views: [...this.viewSet.views].map(([view, v]) => ({ view, rev: v.rev, nodes: [...v.nodes.values()], state: v.state, ...(v.version && { version: v.version }),
        ...(v.historial.length && { history: historyToJSON(v) }) })),
      last: this.viewSet.last,
    });
  }

  /** The screens saved by `toJSON`, with this catalog. */
  static fromJSON(catalog: CatalogCore, json: ScreensJSON, options?: LanguageVersion | ReaderOptions): Screens {
    const screens = new Screens(catalog, options);
    const viewSet = screens.viewSet;
    for (const v of copy(json.views)) {
      const nodes = new Map(v.nodes.map((n) => [n.id, n]));
      viewSet.views.set(v.view, { rev: v.rev, nodes, state: v.state ?? {}, turn: null, ...(v.version && { version: v.version }),
        historial: partials(screens.compat) && v.history ? historyFromJSON(v.history, nodes) : [] });
    }
    viewSet.last = json.last ?? null;
    return screens;
  }

  /** `aplicar_lang`: the block's `data` (null if nothing valid was left), the errors and the repairs. */
  apply(attrs: Attrs, lines: string[]): { data: ScreenUpdate | null; errors: string[]; repairs: string[] } {
    return applyBlock(this, attrs, lines);
  }

  /** Whether `undo` has something to undo in that view (by default, the last one that changed). */
  canUndo(view: string | null = this.last): boolean {
    return view !== null && (this.viewSet.get(view)?.historial.length ?? 0) > 0;
  }

  /** Restores the view to its state before its last change, with one more revision. Null if there is nothing to undo. */
  undo(view: string | null = this.last): ScreenUpdate | null {
    return view === null ? null : this.viewSet.undo(view);
  }

  get(view: string): ScreenSnapshot | undefined {
    const entry = this.viewSet.get(view);
    if (entry === undefined) return undefined;
    return { nodes: Object.fromEntries(entry.nodes), rev: entry.rev, state: entry.state, ...(entry.version && { version: entry.version }) };
  }
}
