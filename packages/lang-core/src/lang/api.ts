/**
 * API pública de PACAI UI Lang sobre el catálogo, el lector, el generador de prompt y la sesión. Véase API.md.
 */
import type { CatalogDeclaration, Diagnostic, LanguageVersion, ScreenState, UINode } from '../types.ts';
import { Catalogo, erroresDe } from './catalog.ts';
import { CANONICAL_QUERY_NOTE, FENCE_11, FENCE_ALIAS_11, queryProp, toolPrompt } from './tools.ts';
import { manual } from './prompt.ts';
import { Vistas, partir } from './session.ts';
import type { Attrs, ScreenUpdate, Trozo } from './session.ts';
import { Flujo, aLangSangria, aplicarCambio, fichas } from './ui-lang.ts';

export type { ScreenUpdate };
export type MessagePart = Trozo;

/** El catálogo: los 12 componentes base (salvo `catalog: 'none'`) más los propios, con PACAI UI Lang. */
export class Catalog extends Catalogo {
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

/** Comprueba que el resultado JSON se pueda dibujar en el destino de una consulta. */
export function toolDestinationErrors(component: string, value: unknown): string[] {
  const prop = queryProp(component);
  if (!prop || !Array.isArray(value)) return ['La consulta debe devolver una lista para este componente.'];
  return erroresDe(`base_props/${component}/properties/${prop}`, value);
}

export interface ParseResult { nodes: UINode[]; diagnostics: Diagnostic[] }

/** `ui_lang.Flujo`: un alta que llega por trozos. */
export class StreamParser {
  private readonly flujo: Flujo;

  constructor(catalog: Catalogo, version: LanguageVersion = '1.0') {
    this.flujo = new Flujo(catalog.forVersion(version));
  }

  /** Las publicaciones nuevas que deja este trozo: cada una, la lista de nodos de un `patch`. */
  push(chunk: string): UINode[][] {
    return this.flujo.alimentar(chunk);
  }

  close(): ParseResult {
    const [nodes, diagnostics] = this.flujo.cerrar();
    return { nodes, diagnostics };
  }

  /** Lo que el motor arregló sin cambiar lo pedido. */
  get repairs(): string[] {
    return this.flujo.reparaciones;
  }

  /** Lo que se le pide al modelo para corregir los diagnósticos, una vez. */
  retryRequest(diagnostics: Diagnostic[]): string {
    return this.flujo.peticion(diagnostics);
  }

  /** Las líneas que manda el modelo tras `retryRequest` (una sola vez). */
  retry(text: string): ParseResult {
    const [nodes, diagnostics] = this.flujo.reintentar(text);
    return { nodes, diagnostics };
  }
}

/** `traducir`: un alta completa de una vez. */
export function parse(text: string, catalog: Catalogo, version: LanguageVersion = '1.0'): ParseResult & { repairs: string[] } {
  const parser = new StreamParser(catalog, version);
  parser.push(text.endsWith('\n') ? text : text + '\n');
  const { nodes, diagnostics } = parser.close();
  return { nodes, diagnostics, repairs: [...parser.repairs] };
}

export type ChangeResult =
  | { ok: true; nodes: UINode[]; updated: UINode[]; removed: string[]; notices: string[]; diagnostics: Diagnostic[] }
  | { ok: false; diagnostics: Diagnostic[] };

function comoMapa(screen: Record<string, UINode> | Map<string, UINode>): Map<string, UINode> {
  return screen instanceof Map ? screen : new Map(Object.entries(screen));
}

/** `aplicar_cambio`: un bloque de cambios contra una pantalla, entero o nada. La pantalla no se toca. */
export function applyChange(screen: Record<string, UINode> | Map<string, UINode>, text: string, catalog: Catalogo, version: LanguageVersion = '1.0'): ChangeResult {
  const [cambio, diagnostics] = aplicarCambio(comoMapa(screen), text, catalog.forVersion(version));
  if (cambio === null) return { ok: false, diagnostics };
  return { ok: true, nodes: [...cambio.nodos.values()], updated: cambio.actualizados, removed: cambio.borrados,
    notices: cambio.avisos, diagnostics };
}

/** `a_lang_sangria`: los nodos escritos con sangría desde `root`. */
export function toLang(nodes: UINode[], catalog: Catalogo): string {
  return aLangSangria(nodes, fichas(catalog));
}

export interface SystemPromptOptions {
  /** Texto que va delante del manual del formato. */
  preamble?: string;
  /** Reglas de la app que se añaden después del manual. */
  rules?: readonly string[];
  /** Pantallas completas en PACAI UI Lang. Se omiten si dan diagnósticos o requieren reparaciones. */
  examples?: readonly string[];
}

/** `Catalogo.manual()` con PACAI UI Lang y las instrucciones opcionales de la app. */
export function systemPrompt(catalog: Catalogo, options?: SystemPromptOptions): string {
  const fenceRule = Object.keys(catalog.tools).length
    ? `\nPACAI UI Lang 1.1 with tools: open the block exactly with \`\`\`${FENCE_11} view=name. `
      + `Do not use ${FENCE_ALIAS_11} or pacai-ui. Keep each view on its original version.\n`
    : '';
  const base = fenceRule + manual(catalog) + toolPrompt(catalog.tools);
  if (!options) return base;

  const preamble = options.preamble?.trim();
  const rules = options.rules?.map((rule) => rule.trim()).filter(Boolean) ?? [];
  const examples: string[] = [];
  for (const example of options.examples ?? []) {
    const parts = splitMessage(example, catalog);
    const block = parts.find((part) => part.type === 'ui');
    const fenced = block?.type === 'ui';
    if (fenced && (!block.attrs.lang || block.attrs.alias11 === true || block.attrs.fenceRepair || block.attrs.inlineNode ||
      parts.some((part) => part !== block &&
      (part.type === 'ui' || part.text.trim())))) continue;
    const version = fenced ? block.attrs.lang11 === true ? '1.1' : '1.0' : languageVersion(catalog);
    const { nodes, diagnostics, repairs } = parse(fenced ? block.lines.join('\n') : example, catalog, version);
    const invalidRepair = repairs.some((repair) => !repair.endsWith(`: ${CANONICAL_QUERY_NOTE}`));
    if (!nodes.length || diagnostics.length || invalidRepair) continue;
    const written = toLang(nodes, catalog);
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

export function languageVersion(catalogOrVersion?: Pick<Catalogo, 'tools'> | LanguageVersion): LanguageVersion {
  if (typeof catalogOrVersion === 'string') return catalogOrVersion;
  return catalogOrVersion && Object.keys(catalogOrVersion.tools).length ? '1.1' : '1.0';
}

export function splitMessage(text: string, catalogOrVersion?: Pick<Catalogo, 'tools'> | LanguageVersion,
  version = languageVersion(catalogOrVersion)): MessagePart[] {
  return partir(text, true, version === '1.1', catalogOrVersion instanceof Catalogo ? catalogOrVersion : undefined);
}

export interface ScreenSnapshot { version?: LanguageVersion; nodes: Record<string, UINode>; rev: number; state: ScreenState }

/** Las pantallas de una sesión, para guardarlas (`Screens.toJSON`) y recuperarlas (`Screens.fromJSON`). */
export interface ScreensJSON {
  views: Array<{ version?: LanguageVersion; view: string; rev: number; nodes: UINode[]; state: ScreenState }>;
  last: string | null;
}

// Las `Vistas` de cada `Screens`, para `PacaiConversation` (no forma parte de la API pública).
const VISTAS = new WeakMap<Screens, Vistas>();

/** @internal Las `Vistas` que hay detrás de un `Screens`. */
export function vistasDe(screens: Screens): Vistas {
  return VISTAS.get(screens)!;
}

/** @internal Aplica el bloque y, en conversación, guarda el plan de reintento si hace falta. */
export function aplicarBloque(screens: Screens, attrs: Attrs, lines: string[], retry = false) {
  if (attrs.lang11 === true && screens.language !== '1.1') return { data: null, errors: [], repairs: [] };
  const vistas = vistasDe(screens);
  const [data, errors] = vistas.aplicarLang(attrs, lines, retry);
  return { data, errors, repairs: [...vistas.reparaciones] };
}

function copia<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

/** `ui.Vistas`: las pantallas de una sesión. */
export class Screens {
  private readonly vistas: Vistas;

  constructor(catalog: Catalogo, readonly language: LanguageVersion = languageVersion(catalog)) {
    this.vistas = new Vistas(catalog);
    VISTAS.set(this, this.vistas);
  }

  get catalog(): Catalogo {
    return this.vistas.catalogo;
  }

  version(view: string): LanguageVersion | null {
    const vista = this.vistas.get(view);
    return vista ? vista.version ?? '1.0' : null;
  }

  /** `ultima`: la última vista que cambió, o null. */
  get last(): string | null {
    return this.vistas.ultima;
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
    return this.vistas.resumenLang(view);
  }

  /** Las vistas (nodos, revisión y estado) y la última que cambió, como JSON. */
  toJSON(): ScreensJSON {
    return copia({
      views: [...this.vistas.vistas].map(([view, v]) => ({ view, rev: v.rev, nodes: [...v.nodos.values()], state: v.estado, ...(v.version && { version: v.version }) })),
      last: this.vistas.ultima,
    });
  }

  /** Las pantallas que guardó `toJSON`, con este catálogo. */
  static fromJSON(catalog: Catalogo, json: ScreensJSON, language?: LanguageVersion): Screens {
    const screens = new Screens(catalog, language);
    const vistas = screens.vistas;
    for (const v of copia(json.views)) {
      vistas.vistas.set(v.view, { rev: v.rev, nodos: new Map(v.nodes.map((n) => [n.id, n])), estado: v.state ?? {}, ...(v.version && { version: v.version }) });
    }
    vistas.ultima = json.last ?? null;
    return screens;
  }

  /** `aplicar_lang`: el `data` del bloque (null si no quedó nada válido), los errores y las reparaciones. */
  apply(attrs: Attrs, lines: string[]): { data: ScreenUpdate | null; errors: string[]; repairs: string[] } {
    return aplicarBloque(this, attrs, lines);
  }

  get(view: string): ScreenSnapshot | undefined {
    const vista = this.vistas.get(view);
    if (vista === undefined) return undefined;
    return { nodes: Object.fromEntries(vista.nodos), rev: vista.rev, state: vista.estado, ...(vista.version && { version: vista.version }) };
  }
}
