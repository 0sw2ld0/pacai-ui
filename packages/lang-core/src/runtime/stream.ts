import { StreamParser, languageVersion } from '../lang/api.ts';
import type { Catalog } from '../lang/api.ts';
import type { Diagnostic, ReaderOptions, UINode } from '../types.ts';
import { fenceRepairs } from '../lang/fence-repair.ts';
import { separateLost, JSON_BLOCK, LOST_BLOCK, isJson } from '../lang/lost-blocks.ts';
import { extended, partials } from '../lang/partial.ts';
import { FenceSplitter } from './fence.ts';
import type { FenceEvent } from './fence.ts';

export interface PacaiStreamSnapshot {
  /** The screen's nodes so far, in order of arrival. Each publication is a valid tree that only grows. */
  nodes: UINode[];
  nodeMap: Readonly<Record<string, UINode>>;
  /** The lines that were not valid (only on close). */
  diagnostics: Diagnostic[];
  /** What the core fixed without changing what was asked. */
  repairs: string[];
  /** Already closed: `nodes` is the final snapshot. */
  done: boolean;
  /** With `fenced`: the model's text outside the block, and the fence's attributes (`view`…) once it opens. */
  text: string;
  attrs: Record<string, string | boolean> | null;
  /**
   * With `fenced`: whether the block came as JSON (```` ```pacai-ui ````): it is not read in chunks; use `parseMessage`
   * at the end.
   */
  json: boolean;
}

export interface PacaiStreamOptions extends ReaderOptions {
  /**
   * The input is the model's whole reply (text and a ```` ```pacai-ui-lang ```` fence), not just the block's body.
   * The first block is read in chunks; for a message with several screens, `parseMessage` at the end.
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
 * A screen that arrives in chunks, without React: wraps `StreamParser` and merges each publication into the screen (a
 * node with a known id replaces the previous one entirely). `usePacaiStream` is the same thing as a hook.
 */
export class PacaiStream {
  private parser: StreamParser;
  private splitter: FenceSplitter | null;
  private map = new Map<string, UINode>();
  private snap: PacaiStreamSnapshot = EMPTY;
  private listeners = new Set<() => void>();
  private opened = false;
  /** What a `pacai-ui` fence carries, which is not read in chunks. */
  private jsonBody = '';

  private readonly catalog: Catalog;

  constructor(catalog: Catalog, private readonly options: PacaiStreamOptions = {}) {
    this.catalog = catalog.paraCondiciones(extended(options.compat ?? '1.5'));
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

  /** One more chunk of what the model writes. Returns the new publications (each one, the nodes of a patch). */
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
      else if (event.type === 'body') this.jsonBody += event.text;
    }
    if (text !== this.snap.text || attrs !== this.snap.attrs || json !== this.snap.json || published.length) {
      const rest = { ...this.restOf(attrs), text, attrs, json };
      if (notify) this.update(rest);
      else this.snap = snapshotOf(this.map, rest);
    }
    return published;
  }

  /** The end: the snapshot that overrides what was built along the way, and the diagnostics. */
  close(): { nodes: UINode[]; diagnostics: Diagnostic[] } {
    if (this.snap.done) return { nodes: this.snap.nodes, diagnostics: this.snap.diagnostics };
    if (this.splitter) {
      // A lone header at the end keeps the historical behavior. The alias only opens with a body.
      this.consume(this.splitter.end().filter((event) => event.type !== 'open' || fenceRepairs(event.attrs).length), false);
    }
    const result = !this.splitter || (this.opened && !this.snap.json)
      ? this.parser.close({ cut: this.splitter?.cut })
      : { nodes: [] as UINode[], diagnostics: this.lost() };
    this.map = new Map(result.nodes.map((n) => [n.id, n]));
    this.update({ ...this.restOf(), diagnostics: result.diagnostics, done: true });
    return result;
  }

  /** 1.4: the notice that the text carries a screen whose header was not recognized. 1.5: or that it came as JSON. */
  private lost(): Diagnostic[] {
    const compat = this.options.compat ?? '1.5';
    if (this.snap.json) {
      return extended(compat) ? [{ line: null, id: null, message: isJson(this.jsonBody) ? JSON_BLOCK : LOST_BLOCK }] : [];
    }
    if (!partials(compat)) return [];
    return separateLost(this.snap.text, this.catalog).parts.some((p) => p.lost) ? [{ line: null, id: null, message: LOST_BLOCK }] : [];
  }

  /** The message asking the model to fix the lines that were not valid (only once). */
  retryRequest(): string {
    return this.parser.retryRequest(this.snap.diagnostics);
  }

  /** The model's fix: it replaces the screen. */
  retry(text: string): { nodes: UINode[]; diagnostics: Diagnostic[] } {
    const result = this.parser.retry(text);
    this.map = new Map(result.nodes.map((n) => [n.id, n]));
    this.update({ ...this.restOf(), diagnostics: result.diagnostics, done: true });
    return result;
  }

  /** Starts another screen from scratch. */
  reset(): void {
    this.parser = new StreamParser(this.catalog, this.options);
    this.splitter = this.makeSplitter();
    this.map = new Map();
    this.opened = false;
    this.jsonBody = '';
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
