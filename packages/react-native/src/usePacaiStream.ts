import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react';
import { StreamParser } from '@pacai-ui/lang-core';
import type { Catalog, Diagnostic, UINode } from '@pacai-ui/lang-core';
import { FenceSplitter } from './fence.ts';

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

export interface PacaiStreamOptions {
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

  constructor(private readonly catalog: Catalog, private readonly options: PacaiStreamOptions = {}) {
    this.parser = new StreamParser(catalog);
    this.splitter = options.fenced ? new FenceSplitter() : null;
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
    const published: UINode[][] = [];
    let text = this.snap.text;
    let attrs = this.snap.attrs;
    let json = this.snap.json;
    for (const event of this.splitter.push(chunk)) {
      if (event.type === 'text') text += event.text;
      else if (event.type === 'open') {
        attrs = event.attrs;
        json = !this.splitter.lang;
        this.opened = true;
      } else if (event.type === 'body' && !json) published.push(...this.feed(event.text, false));
    }
    if (text !== this.snap.text || attrs !== this.snap.attrs || json !== this.snap.json || published.length) {
      this.update({ ...this.restOf(), text, attrs, json });
    }
    return published;
  }

  /** El final: la foto que gana a lo que se fue montando, y los diagnósticos. */
  close(): { nodes: UINode[]; diagnostics: Diagnostic[] } {
    if (this.snap.done) return { nodes: this.snap.nodes, diagnostics: this.snap.diagnostics };
    let text = this.snap.text;
    if (this.splitter) {
      for (const event of this.splitter.end()) {
        if (event.type === 'text') text += event.text;
        else if (event.type === 'body' && !this.snap.json) this.feed(event.text, false);
      }
    }
    const result = !this.splitter || (this.opened && !this.snap.json)
      ? this.parser.close()
      : { nodes: [] as UINode[], diagnostics: [] as Diagnostic[] };
    this.map = new Map(result.nodes.map((n) => [n.id, n]));
    this.update({ ...this.restOf(), text, diagnostics: result.diagnostics, repairs: [...this.parser.repairs], done: true });
    return result;
  }

  /** El mensaje para pedirle al modelo que corrija las líneas que no valieron (una sola vez). */
  retryRequest(): string {
    return this.parser.retryRequest(this.snap.diagnostics);
  }

  /** La corrección del modelo: sustituye la pantalla. */
  retry(text: string): { nodes: UINode[]; diagnostics: Diagnostic[] } {
    const result = this.parser.retry(text);
    this.map = new Map(result.nodes.map((n) => [n.id, n]));
    this.update({ ...this.restOf(), diagnostics: result.diagnostics, repairs: [...this.parser.repairs], done: true });
    return result;
  }

  /** Empieza otra pantalla desde cero. */
  reset(): void {
    this.parser = new StreamParser(this.catalog);
    this.splitter = this.options.fenced ? new FenceSplitter() : null;
    this.map = new Map();
    this.opened = false;
    this.update(EMPTY);
  }

  private feed(chunk: string, notify = true): UINode[][] {
    const publications = this.parser.push(chunk);
    for (const nodes of publications) for (const node of nodes) this.map.set(node.id, node);
    if (notify && publications.length) this.update(this.restOf());
    return publications;
  }

  private restOf(): Omit<PacaiStreamSnapshot, 'nodes' | 'nodeMap'> {
    const { nodes: _n, nodeMap: _m, ...rest } = this.snap;
    return { ...rest, repairs: [...this.parser.repairs] };
  }

  private update(rest: Omit<PacaiStreamSnapshot, 'nodes' | 'nodeMap'> | PacaiStreamSnapshot): void {
    this.snap = snapshotOf(this.map, rest);
    for (const listener of this.listeners) listener();
  }
}

/**
 * La pantalla que escribe un modelo, mientras llega: `push(trozo)` con lo que va llegando, `close()` al terminar.
 * Devuelve los nodos de ahora (para `<PacaiScreen nodes={…} />`), los diagnósticos y las reparaciones.
 *
 * ```tsx
 * const stream = usePacaiStream(catalog);
 * for await (const chunk of answer) stream.push(chunk);
 * stream.close();
 * return <PacaiScreen nodes={stream.nodes} onAction={send} />;
 * ```
 */
export function usePacaiStream(catalog: Catalog, options: PacaiStreamOptions = {}) {
  const ref = useRef<PacaiStream | null>(null);
  const fenced = options.fenced ?? false;
  if (ref.current === null) ref.current = new PacaiStream(catalog, { fenced });
  const stream = ref.current;
  const snapshot = useSyncExternalStore(stream.subscribe, stream.getSnapshot, stream.getSnapshot);
  const push = useCallback((chunk: string) => stream.push(chunk), [stream]);
  const close = useCallback(() => stream.close(), [stream]);
  const reset = useCallback(() => stream.reset(), [stream]);
  const retryRequest = useCallback(() => stream.retryRequest(), [stream]);
  const retry = useCallback((text: string) => stream.retry(text), [stream]);
  return useMemo(() => ({ ...snapshot, push, close, reset, retryRequest, retry, stream }),
    [snapshot, push, close, reset, retryRequest, retry, stream]);
}
