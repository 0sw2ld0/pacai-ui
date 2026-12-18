/**
 * Líneas de nodo que llegan partidas en varias (lectura 1.2).
 *
 * Una cadena o un JSON abiertos siguen en las líneas de después, estén al margen o con sangría, hasta que se cierran o
 * empieza otro nodo. Una línea que sólo trae props, un texto o la lista de hijos completa la anterior. Lo que no se
 * puede unir queda como una sola línea rechazada, para que la corrección la sustituya entera.
 */
import type { CatalogCore } from './catalog.ts';
import { splitWs, splitlines, strip } from './py.ts';
import { LineError, closeTail, readLine, nodeFromLine, normalizeId } from './ui-lang.ts';
import type { ComponentCard } from './ui-lang.ts';
import { classify, seLee } from './parcial.ts';

/** Una línea de nodo con las líneas escritas que ocupa. */
export interface LogicalLine {
  raw: string;
  n: number;
  /** Completa la línea lógica anterior, que deja de contar. */
  replaces: boolean;
  /** Se unió y se lee. */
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
/** Si lo que queda abierto es una cadena, y no sólo una lista o un objeto. */
const inString = (text: string): boolean => /^\\?"/.test(closeTail(text).slice(text.length));

/** Une un trozo a lo que va delante. Dentro de una cadena, el corte es un espacio; en código, una viñeta o tras una línea
 * en blanco es un salto de línea. */
function glue(before: string, chunk: string, blanks: number): string {
  const left = before.trimEnd();
  if (!inString(before)) return left + ' ' + strip(chunk);
  if (splitWs(before)[1] === 'Code') return left + '\\n'.repeat(blanks + 1) + chunk.trimEnd();
  const right = strip(chunk);
  if (blanks || BULLET.test(right)) return left + '\\n'.repeat(blanks + 1) + right;
  const junto = right.startsWith('"') || (left.endsWith('"') && !left.endsWith('\\"'));
  return left + (junto ? '' : ' ') + right;
}

export class LineAssembler {
  private previous: LogicalLine | null = null;
  private pending: Pending | null = null;

  /** `conocido`: los ids de la pantalla, si se leen las líneas parciales de un cambio (1.4). */
  constructor(private readonly catalog: CatalogCore, private readonly tabla: Map<string, ComponentCard>, private readonly withRemovals = false,
    private readonly isKnown?: (id: string) => boolean) {}

  /** La línea que todavía no se ha cerrado, con lo que lleva. */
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
        const strayLines = this.cerrar();
        return [...strayLines, ...this.put(line)];
      }
      const { pending: espera } = this;
      espera.raw = glue(espera.raw, line, espera.gaps);
      espera.trozos.push(line);
      espera.blanks.push(espera.gaps);
      espera.gaps = 0;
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

  /** Suelta lo que esperaba sin haberse cerrado. */
  cerrar(): LogicalLine[] {
    const { pending: espera, previous: previa } = this;
    this.pending = null;
    if (!espera) return [];
    const { onPrevious: sobre, trozos: chunks, blanks: vacias } = espera;
    if (sobre && this.lee(previa!.raw, true)) return chunks.map((chunk) => this.emit(chunk));
    let raw = sobre ? previa!.raw : chunks[0];
    let k = sobre ? 0 : 1;
    while (k < chunks.length && !this.maybeNode(chunks[k])) {
      raw = glue(raw, chunks[k], vacias[k]);
      k++;
    }
    const firstLine = k ? [this.emit(raw, (sobre ? previa!.n : 0) + k, sobre)] : [];
    return [...firstLine, ...chunks.slice(k).map((chunk) => this.emit(chunk))];
  }

  private resolver(): LogicalLine[] {
    const { raw, onPrevious: sobre, trozos: chunks } = this.pending!;
    if (open(raw)) return [];
    // Completar una línea que ya valía no puede estropearla.
    if (!this.lee(raw, sobre && this.lee(this.previous!.raw, true))) return this.cerrar();
    const n = (sobre ? this.previous!.n : 0) + chunks.length;
    this.pending = null;
    return [this.emit(raw, n, sobre, true)];
  }

  private emit(raw: string, n = 1, replaces = false, joined = false): LogicalLine {
    this.previous = { raw, n, replaces, joined };
    return this.previous;
  }

  private lee(raw: string, withCatalog: boolean): boolean {
    if (this.isKnown && classify(raw, this.isKnown)) return seLee(raw, this.isKnown, this.catalog);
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

  /** Una línea que abre otro nodo, aunque tenga errores. Un trozo de texto no lo parece. */
  private starts(line: string): boolean {
    const text = strip(line);
    if (/^(?:~[a-z]|root(?:\s+[A-Z]|$))/.test(text) || (this.withRemovals && REMOVALS.test(text))) return true;
    if (this.isKnown) {
      const partial = classify(text, this.isKnown);
      if (partial?.tipo === 'fila' || partial?.tipo === 'undo' || (partial?.tipo === 'nodo' && partial.rest)) return true;
    }
    const [id, component = ''] = splitWs(text);
    const rest = text.slice(id.length).trimStart();
    if (this.tabla.has(id) && /^["$]/.test(rest)) return true;         // un componente sin id
    if (normalizeId(id) === null) return false;
    if (NO_COMPONENT.test(text)) return true;
    const tail = rest.slice(component.length);
    if (!AFTER_COMPONENT.test(tail)) return false;
    return this.tabla.has(component) || (strip(tail) !== '' && (COMPONENT.test(component) || this.isComponent(component)));
  }

  /** Un trozo que no se unió y puede ser un nodo mal escrito: se queda con su propio diagnóstico. */
  private maybeNode(line: string): boolean {
    const [id, component = '', ...rest] = splitWs(line);
    return normalizeId(id) !== null && (this.isComponent(component) || (!rest.length && COMPONENT.test(component)));
  }
}

export function joinNote(line: LogicalLine, numero: number): string {
  return `Línea ${numero} (${normalizeId(splitWs(line.raw)[0]) ?? '?'}): iba partida en ${line.n} líneas; se lee entera.`;
}

/** Las líneas de un texto entero, ya unidas. */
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
  save(assembler.cerrar());
  return { lineas: logicalLines.map(({ raw }) => raw),
    notes: logicalLines.flatMap((line, i) => (line.joined ? [joinNote(line, i + 1)] : [])) };
}
