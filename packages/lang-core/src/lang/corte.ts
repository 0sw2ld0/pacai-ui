/**
 * 1.5: un bloque que llegó sin su valla de cierre. La respuesta se cortó (límite de tokens, red, servidor) y puede faltar
 * parte de la pantalla: aquí se sabe qué se conserva, qué se le pide al modelo y cómo se junta lo que contesta.
 */
import type { CatalogCore } from './catalog.ts';
import { joinLines } from './partidas.ts';
import { splitlines, splitWs, strip } from './py.ts';
import { LineError, Flow, cards, readLine, looksLikeProse, normalizeId, indent, textOf } from './ui-lang.ts';
import type { ReaderCompatibility, UINode } from '../types.ts';

export const CUT_BLOCK = 'La respuesta se cortó antes de cerrar el bloque: puede faltar parte de la pantalla.';

export interface Cut {
  /** Las líneas que llegaron enteras. */
  settled: string[];
  /** La última, que pudo quedarse a medias. Se pide otra vez: es por donde sigue la respuesta. */
  last: string;
}

const CONTINUATION = /^\s*[[\]{}",]/;
const FENCE = /```|~~~|:::/;

/** El id con el que empieza una línea, también en un cambio (`-id`, `~id`, `tabla["fila"]`), o ''. */
function idDe(line: string): string {
  const word = (splitWs(line)[0] ?? '').replace(/^[-~]/, '').replace(/\[.*$/, '');
  return normalizeId(word) ?? word;
}

function seLeeSola(line: string): boolean {
  try {
    readLine(line);
    return true;
  } catch (exc) {
    if (exc instanceof LineError) return false;
    throw exc;
  }
}

/** Dónde se cortó un bloque sin cerrar. Null si lo último no es una línea de la pantalla: el modelo siguió con texto o cerró mal. */
export function cutOf(lines: string[], catalog: CatalogCore, isKnown?: (id: string) => boolean): Cut | null {
  const tabla = cards(catalog);
  const { lineas: logicalLines } = joinLines(lines.join('\n'), catalog, tabla, true, isKnown);
  const settled = logicalLines.filter((l) => strip(l));
  let last = settled.pop();
  // Un valor partido en varias líneas que no llegó a acabar se pide entero, desde su nodo.
  while (last !== undefined && CONTINUATION.test(last) && settled.length) last = `${settled.pop()!}\n${last}`;
  if (last === undefined || FENCE.test(splitlines(last).pop()!)) return null;
  // `late aft`: el principio de una línea de un cambio, no una frase.
  const starts = splitWs(last).length <= 2 && isKnown?.(idDe(last));
  if (!starts && looksLikeProse(last, tabla)) return null;
  return { settled, last };
}

/** Lo que se le pide al modelo, una vez: seguir desde la última línea o, si antes hay líneas que no valen, el bloque entero. */
export function cutRequest(cut: Cut, errors: string[] = []): string {
  if (errors.length) {
    return 'Your last answer was cut off before the end of its block, and some of its lines are not valid. Write the whole block again, '
      + `complete, with these lines corrected, and end it with \`\`\`.\n${errors.map((e) => `- ${e}`).join('\n')}`;
  }
  return 'Your last answer was cut off before the end of its block. The lines before the last one are kept: do not write them again. '
    + 'Start with the last line, written again in full, and go on with every line that is still missing, with the same indentation '
    + `they would have had. If nothing is missing, write only that line. End the block with \`\`\`. The last line was:\n${cut.last}`;
}

/** El bloque entero: lo que se conservó y lo que contestó el modelo. `firme: false` si no volvió a escribir la última línea: no se sabe si
 * la que hay está a medias. */
export function completeCut({ settled: fijas, last: ultima }: Cut, reply: string): { texto: string; certain: boolean } {
  const lines = splitlines(reply).filter((l) => strip(l) && !/^\s*(?:```|~~~|:::)/.test(l));
  if (!lines.length) return { texto: [...fijas, ultima].join('\n'), certain: false };
  // Lo escribió todo otra vez.
  if (fijas.length && idDe(lines[0]) === idDe(fijas[0]) && idDe(lines[0]) !== idDe(ultima)) return { texto: lines.join('\n'), certain: true };
  const id = idDe(ultima);
  const aMedias = splitWs(ultima).length === 1;        // se cortó en el propio id
  const isOwn = (l: string) => idDe(l) === id || (aMedias && idDe(l).startsWith(id));
  const k = lines.findIndex(isOwn);
  if (k < 0) return { texto: [...fijas, ...(seLeeSola(ultima) ? [ultima] : []), ...lines].join('\n'), certain: false };
  const ya = new Set(fijas.map(idDe));
  const nextLines = lines.slice(0, k).every((l) => ya.has(idDe(l))) ? lines.slice(k) : lines;
  // El modelo puede volver a empezar al margen: la línea repetida dice cuánto se movió.
  const shift = indent(ultima) - indent(lines[k]);
  const shifted = shift > 0 ? nextLines.map((l) => ' '.repeat(shift) + l)
    : shift < 0 ? nextLines.map((l) => l.replace(new RegExp(`^[ \\t]{0,${-shift}}`), '')) : nextLines;
  return { texto: [...fijas, ...shifted].join('\n'), certain: true };
}

function read(text: string, catalog: CatalogCore, compat: ReaderCompatibility): Flow {
  const stream = new Flow(catalog, compat);
  stream.feed(text + '\n');
  return stream;
}

/** Las líneas de una pantalla cortada que no valen y no son la del corte. Los hijos que faltan no cuentan: aún no habían llegado. */
export function cutErrors(cut: Cut, catalog: CatalogCore, compat: ReaderCompatibility): string[] {
  return cut.settled.length ? read(cut.settled.join('\n'), catalog, compat).cerrar()[1].filter((d) => d.line !== null).map(textOf) : [];
}

/** La pantalla con lo que faltaba, sin cerrar. */
export function readCompleted(cut: Cut, reply: string, catalog: CatalogCore, compat: ReaderCompatibility): Flow {
  return read(completeCut(cut, reply).texto, catalog, compat);
}

/** Si la pantalla completada es peor que la que ya se ve: no tiene nada, o le falta algo y no es otra versión entera. */
export function losesNodes(visibles: string[], nodes: UINode[], withErrors: boolean): boolean {
  const ids = new Set(nodes.map((n) => n.id));
  return !ids.size || (visibles.some((id) => !ids.has(id)) && (withErrors || ids.size < visibles.length));
}
