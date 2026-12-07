/**
 * La API pública de PACAI UI Lang (ver API.md): nombres en inglés sobre el port del motor (`catalog.ts`,
 * `ui-lang.ts`, `prompt.ts`, `session.ts`).
 */
import type { CatalogDeclaration, Diagnostic, ScreenState, UINode } from '../types';
import { Catalogo } from './catalog';
import { manual } from './prompt';
import { Vistas, partir } from './session';
import type { Attrs, ScreenUpdate, Trozo } from './session';
import { Flujo, aLangSangria, aplicarCambio, fichas } from './ui-lang';

export type { ScreenUpdate };
export type MessagePart = Trozo;

/** El catálogo: los 12 componentes base (salvo `catalog: 'none'`) más los propios, con PACAI UI Lang. */
export class Catalog extends Catalogo {
  components(): string[] {
    return this.componentes();
  }

  /** `errores_del_nodo`: los errores de un nodo `pacai.ui/1` en este catálogo. */
  nodeErrors(node: unknown): string[] {
    return this.erroresDelNodo(node);
  }

  examples(): UINode[] {
    return this.ejemplos();
  }
}

/** `Catalogo.de(declaracion, entorno={})`. */
export function createCatalog(declaration?: CatalogDeclaration): Catalog {
  return new Catalog(declaration);
}

export interface ParseResult { nodes: UINode[]; diagnostics: Diagnostic[] }

/** `ui_lang.Flujo`: un alta que llega por trozos. */
export class StreamParser {
  private readonly flujo: Flujo;

  constructor(catalog: Catalogo) {
    this.flujo = new Flujo(catalog);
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
export function parse(text: string, catalog: Catalogo): ParseResult & { repairs: string[] } {
  const parser = new StreamParser(catalog);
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
export function applyChange(screen: Record<string, UINode> | Map<string, UINode>, text: string, catalog: Catalogo): ChangeResult {
  const [cambio, diagnostics] = aplicarCambio(comoMapa(screen), text, catalog);
  if (cambio === null) return { ok: false, diagnostics };
  return { ok: true, nodes: [...cambio.nodos.values()], updated: cambio.actualizados, removed: cambio.borrados,
    notices: cambio.avisos, diagnostics };
}

/** `a_lang_sangria`: los nodos escritos con sangría desde `root`. */
export function toLang(nodes: UINode[], catalog: Catalogo): string {
  return aLangSangria(nodes, fichas(catalog));
}

/** `Catalogo.manual()` con PACAI UI Lang, sin búsqueda web y con ejemplos. */
export function systemPrompt(catalog: Catalogo): string {
  return manual(catalog);
}

/** `ui.partir(texto, lang=True)`. */
export function splitMessage(text: string): MessagePart[] {
  return partir(text, true);
}

export interface ScreenSnapshot { nodes: Record<string, UINode>; rev: number; state: ScreenState }

/** `ui.Vistas`: las pantallas de una sesión. */
export class Screens {
  private readonly vistas: Vistas;

  constructor(catalog: Catalogo) {
    this.vistas = new Vistas(catalog);
  }

  /** `aplicar_lang`: el `data` del bloque (null si no quedó nada válido), los errores y las reparaciones. */
  apply(attrs: Attrs, lines: string[]): { data: ScreenUpdate | null; errors: string[]; repairs: string[] } {
    const [data, errors] = this.vistas.aplicarLang(attrs, lines);
    return { data, errors, repairs: [...this.vistas.reparaciones] };
  }

  get(view: string): ScreenSnapshot | undefined {
    const vista = this.vistas.get(view);
    if (vista === undefined) return undefined;
    return { nodes: Object.fromEntries(vista.nodos), rev: vista.rev, state: vista.estado };
  }
}
