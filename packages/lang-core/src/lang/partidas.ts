/**
 * Node lines that arrive split across several lines (1.2 reader).
 *
 * An open string or JSON goes on in the following lines, at the margin or indented, until it is closed or another node
 * starts. A line that only brings props, a text or the child list completes the previous one. What cannot be joined
 * stays as a single rejected line, so that the fix replaces it whole.
 */
import type { CatalogCore } from './catalog.ts';
import { splitWs, splitlines, strip } from './py.ts';
import { LineError, closeTail, readLine, nodeFromLine, normalizeId } from './ui-lang.ts';
import type { ComponentCard } from './ui-lang.ts';
import { classify, isReadable } from './parcial.ts';

/** A node line with the written lines it takes up. */
export interface LogicalLine {
  raw: string;
  n: number;
  /** Completes the previous logical line, which no longer counts. */
  replaces: boolean;
  /** It was joined and can be read. */
  joined: boolean;
}

interface Pending { onPrevious: boolean; raw: string; trozos: string[]; blanks: number[]; gaps: number }

const COMPONENT = /^[A-Z][A-Za-z0-9]*$/;
const AFTER_COMPONENT = /^\s*(?:$|["$>]|@?[\p{L}_][\p{L}\p{N}_]*=)/u;
const CONTINUATION = /^\s*(?:@?[A-Za-z_][A-Za-z0-9_]*=|"|>\s*(?:[a-z]|$))/;
const OPEN_LIST = /\s>(?:[^"{}[\]=]*,)?\s*$/;
const IDS = /^\s*[a-z][a-z0-9_]*(?:\s*,\s*[a-z][a-z0-9_]*)*\s*,?\s*$/;
const REMOVALS = /^-\s*[a-z][a-z0-9_]*(?:\s*,\s*-?\s*[a-z][a-z0-9_]*)*$/;
const NO_COMPONENT = /^[a-z][a-z0-9_]*\s+"(?:[^"\\]|\\.)*"/;
const BULLET = /^(?:[-*•]|\d+[.)])\s/;

const TRAILING_COMMA = /\s>[^"{}[\]=]*,\s*$/;
const open = (text: string): boolean => closeTail(text) !== text || TRAILING_COMMA.test(text);
/** Whether what is left open is a string, and not just a list or an object. */
const inString = (text: string): boolean => /^\\?"/.test(closeTail(text).slice(text.length));

/** Joins a chunk to what comes before. Inside a string, the cut is a space; in code, a bullet or after a blank line it
 * is a line break. */
function glue(before: string, chunk: string, blanks: number): string {
  const left = before.trimEnd();
  if (!inString(before)) return left + ' ' + strip(chunk);
  if (splitWs(before)[1] === 'Code') return left + '\\n'.repeat(blanks + 1) + chunk.trimEnd();
  const right = strip(chunk);
  if (blanks || BULLET.test(right)) return left + '\\n'.repeat(blanks + 1) + right;
  const glued = right.startsWith('"') || (left.endsWith('"') && !left.endsWith('\\"'));
  return left + (glued ? '' : ' ') + right;
}

export class LineAssembler {
  private previous: LogicalLine | null = null;
  private pending: Pending | null = null;

  /** `isKnown`: the ids of the screen, if the partial lines of a change are being read (1.4). */
  constructor(private readonly catalog: CatalogCore, private readonly tabla: Map<string, ComponentCard>, private readonly withRemovals = false,
    private readonly isKnown?: (id: string) => boolean) {}

  /** The line that is not closed yet, with what it has so far. */
  get open(): string | null {
    return this.pending?.raw ?? null;
  }

  put(line: string): LogicalLine[] {
    if (!strip(line)) {
      if (this.pending) this.pending.gaps++;
      else this.previous = null;
      return [];
    }
    if (this.pending) {
      if (this.starts(line)) {
        const strayLines = this.close();
        return [...strayLines, ...this.put(line)];
      }
      const { pending: pending } = this;
      pending.raw = glue(pending.raw, line, pending.gaps);
      pending.trozos.push(line);
      pending.blanks.push(pending.gaps);
      pending.gaps = 0;
      return this.resolver();
    }
    if (this.previous && (CONTINUATION.test(line) || (OPEN_LIST.test(this.previous.raw) && IDS.test(line))) && this.starts(this.previous.raw)) {
      this.pending = { onPrevious: true, raw: glue(this.previous.raw, line, 0), trozos: [line], blanks: [0], gaps: 0 };
      return this.resolver();
    }
    if (this.starts(line) && open(line)) {
      this.pending = { onPrevious: false, raw: line, trozos: [line], blanks: [0], gaps: 0 };
      return [];
    }
    return [this.emit(line)];
  }

  /** Releases what was waiting without being closed. */
  close(): LogicalLine[] {
    const { pending: pending, previous: previous } = this;
    this.pending = null;
    if (!pending) return [];
    const { onPrevious: onPrevious, trozos: chunks, blanks: blanks } = pending;
    if (onPrevious && this.read(previous!.raw, true)) return chunks.map((chunk) => this.emit(chunk));
    let raw = onPrevious ? previous!.raw : chunks[0];
    let k = onPrevious ? 0 : 1;
    while (k < chunks.length && !this.maybeNode(chunks[k])) {
      raw = glue(raw, chunks[k], blanks[k]);
      k++;
    }
    const firstLine = k ? [this.emit(raw, (onPrevious ? previous!.n : 0) + k, onPrevious)] : [];
    return [...firstLine, ...chunks.slice(k).map((chunk) => this.emit(chunk))];
  }

  private resolver(): LogicalLine[] {
    const { raw, onPrevious: onPrevious, trozos: chunks } = this.pending!;
    if (open(raw)) return [];
    // Completing a line that was already valid cannot break it.
    if (!this.read(raw, onPrevious && this.read(this.previous!.raw, true))) return this.close();
    const n = (onPrevious ? this.previous!.n : 0) + chunks.length;
    this.pending = null;
    return [this.emit(raw, n, onPrevious, true)];
  }

  private emit(raw: string, n = 1, replaces = false, joined = false): LogicalLine {
    this.previous = { raw, n, replaces, joined };
    return this.previous;
  }

  private read(raw: string, withCatalog: boolean): boolean {
    if (this.isKnown && classify(raw, this.isKnown)) return isReadable(raw, this.isKnown, this.catalog);
    try {
      const line = readLine(raw);
      if (withCatalog) nodeFromLine(line, this.catalog, this.tabla, { reparaciones: [] });
      return true;
    } catch (error) {
      if (error instanceof LineError) return false;
      throw error;
    }
  }

  private isComponent(word: string): boolean {
    return this.tabla.has(word) || [...this.tabla.keys()].some((name) => name.toLowerCase() === word);
  }

  /** A line that opens another node, even if it has errors. A chunk of text does not look like one. */
  private starts(line: string): boolean {
    const text = strip(line);
    if (/^(?:~[a-z]|root(?:\s+[A-Z]|$))/.test(text) || (this.withRemovals && REMOVALS.test(text))) return true;
    if (this.isKnown) {
      const partial = classify(text, this.isKnown);
      if (partial?.tipo === 'fila' || partial?.tipo === 'undo' || (partial?.tipo === 'nodo' && partial.rest)) return true;
    }
    const [id, component = ''] = splitWs(text);
    const rest = text.slice(id.length).trimStart();
    if (this.tabla.has(id) && /^["$]/.test(rest)) return true;         // a component without an id
    if (normalizeId(id) === null) return false;
    if (NO_COMPONENT.test(text)) return true;
    const tail = rest.slice(component.length);
    if (!AFTER_COMPONENT.test(tail)) return false;
    return this.tabla.has(component) || (strip(tail) !== '' && (COMPONENT.test(component) || this.isComponent(component)));
  }

  /** A chunk that was not joined and may be a misspelled node: it keeps its own diagnostic. */
  private maybeNode(line: string): boolean {
    const [id, component = '', ...rest] = splitWs(line);
    return normalizeId(id) !== null && (this.isComponent(component) || (!rest.length && COMPONENT.test(component)));
  }
}

export function joinNote(line: LogicalLine, number: number): string {
  return `Línea ${number} (${normalizeId(splitWs(line.raw)[0]) ?? '?'}): iba partida en ${line.n} líneas; se lee entera.`;
}

/** The lines of a whole text, already joined. */
export function joinLines(text: string, catalog: CatalogCore, tabla: Map<string, ComponentCard>, withRemovals = false,
  isKnown?: (id: string) => boolean): { lineas: string[]; notes: string[] } {
  const assembler = new LineAssembler(catalog, tabla, withRemovals, isKnown);
  const logicalLines: LogicalLine[] = [];
  const save = (added: LogicalLine[]) => {
    for (const line of added) {
      if (line.replaces) logicalLines.pop();
      logicalLines.push(line);
    }
  };
  for (const line of splitlines(text)) save(assembler.put(line));
  save(assembler.close());
  return { lineas: logicalLines.map(({ raw }) => raw),
    notes: logicalLines.flatMap((line, i) => (line.joined ? [joinNote(line, i + 1)] : [])) };
}
