/**
 * Splits a model's reply, as it arrives, into its text and the body of the first ```` ```pacai-ui-lang ```` block,
 * to feed it to `StreamParser` in chunks. The same fences as `ui.partir`: ```, ~~~, ::: and *** attached to the name.
 * For the whole message, `splitMessage` (lang-core) is the reference.
 */

import type { ReaderCompatibility } from '../types.ts';
import type { CatalogCore } from '../lang/catalog.ts';
import { extended } from '../lang/partial.ts';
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

/** Whether a half-written line could still turn out to be the closing fence. */
function couldClose(partial: string, marker: string): boolean {
  const text = partial.trimStart();
  if (!text) return true;
  return [marker, '```'].some((m) => m.startsWith(text) || text.startsWith(m));
}

export class FenceSplitter {
  private line = '';
  private marker: string | null = null;
  private done = false;
  /** Whether the open block is PACAI UI Lang (`pacai-ui-lang`) and not JSON (`pacai-ui`). */
  lang = false;
  /** After `end`: whether the block was left without its closing fence. */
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
        // Inside the block: whatever cannot be the closing fence goes through now, to draw while it arrives.
        events.push({ type: 'body', text: this.line });
        this.line = '';
        this.flushingLine = true;
      }
    }
    return merge(events);
  }

  /** The end of the message: whatever was left half-written. */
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

  // The current line already started going into the body: whatever arrives up to the newline is body too.
  private flushingLine = false;

  private endLine(events: FenceEvent[], newline: boolean): void {
    if (this.alias && this.resolveAlias(events, true)) return;
    const line = this.line;
    this.line = '';
    const bare = newline ? line.slice(0, -1) : line;
    if (this.compat !== '1.0' && !this.done && this.marker === null) {
      // A canonical opening always wins: what was ignored before cannot swallow the screen that comes after.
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
