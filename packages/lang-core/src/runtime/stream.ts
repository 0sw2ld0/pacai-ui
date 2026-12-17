import { StreamParser, languageVersion } from '../lang/api.ts';
import type { Catalog } from '../lang/api.ts';
import type { Diagnostic, ReaderOptions, UINode } from '../types.ts';
import { fenceRepairs } from '../lang/fence-repair.ts';
import { apartarPerdidos, BLOQUE_JSON, BLOQUE_PERDIDO, esJson } from '../lang/perdidos.ts';
import { ampliada, parciales } from '../lang/parcial.ts';
import { FenceSplitter } from './fence.ts';
import type { FenceEvent } from './fence.ts';

export interface PacaiStreamSnapshot {
  /** Los nodos de la pantalla hasta ahora, en orden de llegada. Cada publicación es un árbol válido que sólo crece. */
  nodes: UINode[];
  nodeMap: Readonly<Record<string, UINode>>;
  /** Las líneas que no valieron (sólo al cerrar). */
  diagnostics: Diagnostic[];
  /** Lo que el núcleo arregló sin cambiar lo pedido. */
  repairs: string[];
  /** Ya se cerró: `nodes` es la foto final. */
  done: boolean;
  /** Con `fenced`: el texto del modelo fuera del bloque, y los atributos de la valla (`view`…) cuando se abre. */
  text: string;
  attrs: Record<string, string | boolean> | null;
  /** Con `fenced`: si el bloque llegó como JSON (```` ```pacai-ui ````): no se lee a trozos; usa `parseMessage` al final. */
  json: boolean;
}

export interface PacaiStreamOptions extends ReaderOptions {
  /**
   * La entrada es la respuesta entera del modelo (texto y una valla ```` ```pacai-ui-lang ````), no sólo el cuerpo del
   * bloque. Se lee a trozos el primer bloque; para un mensaje con varias pantallas, `parseMessage` al terminar.
   */
  fenced?: boolean;
}

const EMPTY: PacaiStreamSnapshot = {
  nodes: [], nodeMap: {}, diagnostics: [], repairs: [], done: false, text: '', attrs: null, json: false,
};

function snapshotOf(map: Map<string, UINode>, rest: Omit<PacaiStreamSnapshot, 'nodes' | 'nodeMap'>): PacaiStreamSnapshot {
  return { ...rest, nodes: [...map.values()], nodeMap: Object.fromEntries(map) };
}

/**
 * Una pantalla que llega por trozos, sin React: envuelve `StreamParser` y mezcla cada publicación en la pantalla (un
 * nodo con un id conocido sustituye al anterior entero). `usePacaiStream` es esto mismo como hook.
 */
export class PacaiStream {
  private parser: StreamParser;
  private splitter: FenceSplitter | null;
  private map = new Map<string, UINode>();
  private snap: PacaiStreamSnapshot = EMPTY;
  private listeners = new Set<() => void>();
  private opened = false;
  /** Lo que trae una valla `pacai-ui`, que no se lee a trozos. */
  private cuerpoJson = '';

  private readonly catalog: Catalog;

  constructor(catalog: Catalog, private readonly options: PacaiStreamOptions = {}) {
    this.catalog = catalog.paraCondiciones(ampliada(options.compat ?? '1.5'));
    this.parser = new StreamParser(catalog, options);
    this.splitter = this.makeSplitter();
  }

  get snapshot(): PacaiStreamSnapshot {
    return this.snap;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): PacaiStreamSnapshot => this.snap;

  /** Un trozo más de lo que escribe el modelo. Devuelve las publicaciones nuevas (cada una, los nodos de un patch). */
  push(chunk: string): UINode[][] {
    if (this.snap.done) return [];
    if (!this.splitter) return this.feed(chunk);
    return this.consume(this.splitter.push(chunk));
  }

  private consume(events: FenceEvent[], notify = true): UINode[][] {
    const published: UINode[][] = [];
    let text = this.snap.text;
    let attrs = this.snap.attrs;
    let json = this.snap.json;
    for (const event of events) {
      if (event.type === 'text') text += event.text;
      else if (event.type === 'open') {
        attrs = event.attrs;
        json = attrs.lang !== true;
        this.opened = true;
        this.parser = new StreamParser(this.catalog, { version: attrs.lang11 === true ? '1.1' : '1.0', compat: this.options.compat });
      } else if (event.type === 'body' && !json) published.push(...this.feed(event.text, false));
      else if (event.type === 'body') this.cuerpoJson += event.text;
    }
    if (text !== this.snap.text || attrs !== this.snap.attrs || json !== this.snap.json || published.length) {
      const rest = { ...this.restOf(attrs), text, attrs, json };
      if (notify) this.update(rest);
      else this.snap = snapshotOf(this.map, rest);
    }
    return published;
  }

  /** El final: la foto que gana a lo que se fue montando, y los diagnósticos. */
  close(): { nodes: UINode[]; diagnostics: Diagnostic[] } {
    if (this.snap.done) return { nodes: this.snap.nodes, diagnostics: this.snap.diagnostics };
    if (this.splitter) {
      // Un encabezado suelto al final conserva el comportamiento histórico. El alias sólo abre con cuerpo.
      this.consume(this.splitter.end().filter((event) => event.type !== 'open' || fenceRepairs(event.attrs).length), false);
    }
    const result = !this.splitter || (this.opened && !this.snap.json)
      ? this.parser.close({ cut: this.splitter?.cut })
      : { nodes: [] as UINode[], diagnostics: this.perdido() };
    this.map = new Map(result.nodes.map((n) => [n.id, n]));
    this.update({ ...this.restOf(), diagnostics: result.diagnostics, done: true });
    return result;
  }

  /** 1.4: el aviso de que el texto trae una pantalla cuya cabecera no se reconoció. 1.5: o de que vino en JSON. */
  private perdido(): Diagnostic[] {
    const compat = this.options.compat ?? '1.5';
    if (this.snap.json) {
      return ampliada(compat) ? [{ line: null, id: null, message: esJson(this.cuerpoJson) ? BLOQUE_JSON : BLOQUE_PERDIDO }] : [];
    }
    if (!parciales(compat)) return [];
    return apartarPerdidos(this.snap.text, this.catalog).partes.some((p) => p.perdido) ? [{ line: null, id: null, message: BLOQUE_PERDIDO }] : [];
  }

  /** El mensaje para pedirle al modelo que corrija las líneas que no valieron (una sola vez). */
  retryRequest(): string {
    return this.parser.retryRequest(this.snap.diagnostics);
  }

  /** La corrección del modelo: sustituye la pantalla. */
  retry(text: string): { nodes: UINode[]; diagnostics: Diagnostic[] } {
    const result = this.parser.retry(text);
    this.map = new Map(result.nodes.map((n) => [n.id, n]));
    this.update({ ...this.restOf(), diagnostics: result.diagnostics, done: true });
    return result;
  }

  /** Empieza otra pantalla desde cero. */
  reset(): void {
    this.parser = new StreamParser(this.catalog, this.options);
    this.splitter = this.makeSplitter();
    this.map = new Map();
    this.opened = false;
    this.cuerpoJson = '';
    this.update(EMPTY);
  }

  private makeSplitter(): FenceSplitter | null {
    return this.options.fenced ? new FenceSplitter((this.options.version ?? languageVersion(this.catalog)) === '1.1',
      this.catalog, this.options.compat) : null;
  }

  private feed(chunk: string, notify = true): UINode[][] {
    const publications = this.parser.push(chunk);
    for (const nodes of publications) for (const node of nodes) this.map.set(node.id, node);
    if (notify && publications.length) this.update(this.restOf());
    return publications;
  }

  private restOf(attrs = this.snap.attrs): Omit<PacaiStreamSnapshot, 'nodes' | 'nodeMap'> {
    const { nodes: _n, nodeMap: _m, ...rest } = this.snap;
    return { ...rest, repairs: [...fenceRepairs(attrs), ...this.parser.repairs] };
  }

  private update(rest: Omit<PacaiStreamSnapshot, 'nodes' | 'nodeMap'> | PacaiStreamSnapshot): void {
    this.snap = snapshotOf(this.map, rest);
    for (const listener of this.listeners) listener();
  }
}
