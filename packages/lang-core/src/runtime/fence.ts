/**
 * Separa, mientras llega, la respuesta de un modelo en su texto y el cuerpo del primer bloque ```` ```pacai-ui-lang ````,
 * para dárselo a `StreamParser` a trozos. Las mismas vallas que `ui.partir`: ```, ~~~, ::: y *** pegada al nombre.
 * Para el mensaje ya entero, `splitMessage` (lang-core) es la referencia.
 */

import type { ReaderCompatibility } from '../types.ts';
import type { CatalogCore } from '../lang/catalog.ts';
import { extended } from '../lang/parcial.ts';
import { closesLong, isFenceNode, plainView, tolerantOpening } from '../lang/fence-repair.ts';
import type { RepairedFence } from '../lang/fence-repair.ts';

export type FenceEvent =
  | { type: 'text'; text: string }
  | { type: 'open'; attrs: Record<string, string | boolean> }
  | { type: 'body'; text: string }
  | { type: 'close' };

const OPEN = /^\s*(```|~~~|:::|\*\*\*)pacai-ui(?:(-lang)(-1[.]1)?|(-1[.]1))?((?:\s+[a-z_]+=\S+)*)\s*$/;

function closes(line: string, marker: string): boolean {
  const text = line.trim();
  if (marker === '***') return text === '***' || text === '```';
  return marker === '```' ? text === marker : closesLong(text, marker) || text.startsWith(marker);
}

/** Si una línea a medias todavía podría acabar siendo la valla que cierra. */
function couldClose(partial: string, marker: string): boolean {
  const text = partial.trimStart();
  if (!text) return true;
  return [marker, '```'].some((m) => m.startsWith(text) || text.startsWith(m));
}

export class FenceSplitter {
  private line = '';
  private marker: string | null = null;
  private done = false;
  /** Si el bloque abierto es PACAI UI Lang (`pacai-ui-lang`) y no JSON (`pacai-ui`). */
  lang = false;
  /** Tras `end`: si el bloque se quedó sin su valla de cierre. */
  cut = false;
  private ignoredMarker: string | null = null;
  private alias: { open: RegExpExecArray; text: string } | null = null;
  private repaired: { fence: RepairedFence; text: string } | null = null;
  private otherCode = false;

  private readonly catalog?: CatalogCore;

  constructor(private readonly allow11 = false, catalog?: CatalogCore, private readonly compat: ReaderCompatibility = '1.5') {
    this.catalog = catalog?.paraCondiciones(extended(compat));
  }

  push(chunk: string): FenceEvent[] {
    const events: FenceEvent[] = [];
    for (const ch of chunk) {
      this.line += ch;
      if (this.alias && ch !== '\n' && !couldClose(this.line, this.alias.open[1])) this.resolveAlias(events, false);
      if (ch === '\n') {
        this.endLine(events, true);
      } else if (this.marker !== null && !couldClose(this.line, this.marker)) {
        // Dentro del bloque: lo que no puede ser la valla de cierre pasa ya, para dibujar mientras llega.
        events.push({ type: 'body', text: this.line });
        this.line = '';
        this.flushingLine = true;
      }
    }
    return merge(events);
  }

  /** El final del mensaje: lo que quedaba a medias. */
  end(): FenceEvent[] {
    const events: FenceEvent[] = [];
    if (this.line) this.endLine(events, false);
    if (this.alias) {
      events.push({ type: 'text', text: this.alias.text });
      this.alias = null;
    }
    if (this.repaired) {
      events.push({ type: 'text', text: this.repaired.text });
      this.repaired = null;
    }
    if (this.marker !== null) {
      events.push({ type: 'close' });
      this.marker = null;
      this.cut = true;
    }
    return merge(events);
  }

  // La línea en curso ya empezó a pasar al cuerpo: lo que llegue hasta el salto de línea también es cuerpo.
  private flushingLine = false;

  private endLine(events: FenceEvent[], newline: boolean): void {
    if (this.alias && this.resolveAlias(events, true)) return;
    const line = this.line;
    this.line = '';
    const bare = newline ? line.slice(0, -1) : line;
    if (this.compat !== '1.0' && !this.done && this.marker === null) {
      // Una apertura canónica manda siempre: lo ignorado antes no puede tragarse la pantalla que viene después.
      const canonical = OPEN.exec(bare);
      if (canonical && !canonical[4] && (!canonical[3] || this.allow11)) {
        if (this.repaired) events.push({ type: 'text', text: this.repaired.text });
        this.repaired = null;
        this.ignoredMarker = null;
      }
    }
    if (this.repaired) {
      const { fence, text } = this.repaired;
      if (!bare.trim()) {
        this.repaired.text += line;
      } else {
        this.repaired = null;
        if (isFenceNode(bare, fence.version, this.catalog)) this.startRepaired(events, fence, line);
        else {
          events.push({ type: 'text', text: text + line });
          if (!closes(bare, fence.marker)) this.ignoredMarker = fence.marker;
        }
      }
      return;
    }
    if (this.marker !== null) {
      if (!this.flushingLine && closes(bare, this.marker)) {
        events.push({ type: 'close' });
        this.marker = null;
        this.done = true;
      } else {
        events.push({ type: 'body', text: line });
      }
      this.flushingLine = false;
      return;
    }
    const open = this.done ? null : OPEN.exec(bare);
    if (this.ignoredMarker !== null) {
      if (closes(bare, this.ignoredMarker)) this.ignoredMarker = null;
      events.push({ type: 'text', text: line });
      return;
    }
    if ((open?.[3] || (open?.[4] && this.compat === '1.0')) && !this.allow11) {
      this.ignoredMarker = open[1];
      events.push({ type: 'text', text: line });
      return;
    }
    if (open?.[4] && this.compat === '1.0') this.alias = { open, text: line };
    else if (open && !open[4]) this.start(events, open);
    else {
      const found = !this.done && !this.otherCode ? tolerantOpening(bare, this.catalog, this.allow11, this.compat) : null;
      if (found?.mode === 'wait') this.repaired = { fence: found.fence, text: line };
      else if (found?.mode === 'inline') this.startRepaired(events, found.fence, found.fence.inline + '\n');
      else if (found) this.startRepaired(events, found.fence, '');
      else {
        if (bare.trimStart().startsWith('```')) this.otherCode = !this.otherCode;
        events.push({ type: 'text', text: line });
      }
    }
  }

  private startRepaired(events: FenceEvent[], fence: RepairedFence, line: string): void {
    this.marker = fence.marker;
    this.lang = true;
    events.push({ type: 'open', attrs: fence.attrs });
    if (line) events.push({ type: 'body', text: line });
  }

  private resolveAlias(events: FenceEvent[], endLine: boolean): boolean {
    const { open, text } = this.alias!;
    const content = this.line.trimStart();
    if (!content) {
      this.alias!.text += this.line;
      this.line = '';
      return true;
    }
    this.alias = null;
    if (endLine && closes(this.line, open[1])) {
      events.push({ type: 'text', text: text + this.line });
      this.line = '';
      return true;
    }
    if (content.startsWith('{') || content.startsWith('[')) {
      events.push({ type: 'text', text });
      this.ignoredMarker = open[1];
    } else this.start(events, open);
    return false;
  }

  private start(events: FenceEvent[], open: RegExpExecArray): void {
    this.marker = open[1];
    this.lang = Boolean(open[2] || open[4]);
    const attrs: Record<string, string | boolean> = {};
    for (const pair of open[5].trim().split(/\s+/).filter(Boolean)) {
      const i = pair.indexOf('=');
      attrs[pair.slice(0, i)] = pair.slice(i + 1);
    }
    if (this.lang) attrs.lang = true;
    if (open[3] || open[4]) attrs.lang11 = true;
    if (open[4]) attrs.alias11 = true;
    events.push({ type: 'open', attrs: this.lang ? plainView(attrs, this.compat) : attrs });
  }
}

function merge(events: FenceEvent[]): FenceEvent[] {
  const out: FenceEvent[] = [];
  for (const e of events) {
    const last = out[out.length - 1];
    if (last && (e.type === 'text' || e.type === 'body') && last.type === e.type) {
      (last as { text: string }).text += e.text;
    } else {
      out.push({ ...e });
    }
  }
  return out;
}
