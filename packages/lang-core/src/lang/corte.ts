/**
 * 1.5: a block that arrived without its closing fence. The reply was cut (token limit, network, server) and part of
 * the screen may be missing: this decides what is kept, what is asked of the model and how its answer is joined.
 */
import type { CatalogCore } from './catalog.ts';
import { joinLines } from './partidas.ts';
import { splitlines, splitWs, strip } from './py.ts';
import { LineError, Flow, cards, readLine, looksLikeProse, normalizeId, indent, textOf } from './ui-lang.ts';
import type { ReaderCompatibility, UINode } from '../types.ts';

export const CUT_BLOCK = 'La respuesta se cortó antes de cerrar el bloque: puede faltar parte de la pantalla.';

export interface Cut {
  /** The lines that arrived whole. */
  settled: string[];
  /** The last one, which may be half-written. It is asked for again: it is where the reply continues. */
  last: string;
}

const CONTINUATION = /^\s*[[\]{}",]/;
const FENCE = /```|~~~|:::/;

/** The id a line starts with, also in a change (`-id`, `~id`, `tabla["fila"]`), or ''. */
function idOf(line: string): string {
  const word = (splitWs(line)[0] ?? '').replace(/^[-~]/, '').replace(/\[.*$/, '');
  return normalizeId(word) ?? word;
}

function readsAlone(line: string): boolean {
  try {
    readLine(line);
    return true;
  } catch (exc) {
    if (exc instanceof LineError) return false;
    throw exc;
  }
}

/** Where an unclosed block was cut. Null if the end is not a screen line: the model went on with text or closed badly. */
export function cutOf(lines: string[], catalog: CatalogCore, isKnown?: (id: string) => boolean): Cut | null {
  const tabla = cards(catalog);
  const { lineas: logicalLines } = joinLines(lines.join('\n'), catalog, tabla, true, isKnown);
  const settled = logicalLines.filter((l) => strip(l));
  let last = settled.pop();
  // A value split across several lines that never finished is asked for whole, from its node.
  while (last !== undefined && CONTINUATION.test(last) && settled.length) last = `${settled.pop()!}\n${last}`;
  if (last === undefined || FENCE.test(splitlines(last).pop()!)) return null;
  // `late aft`: the start of a change line, not a sentence.
  const starts = splitWs(last).length <= 2 && isKnown?.(idOf(last));
  if (!starts && looksLikeProse(last, tabla)) return null;
  return { settled, last };
}

/** What the model is asked, once: to continue from the last line or, if earlier lines are invalid, the whole block. */
export function cutRequest(cut: Cut, errors: string[] = []): string {
  if (errors.length) {
    return 'Your last answer was cut off before the end of its block, and some of its lines are not valid. Write the whole block again, '
      + `complete, with these lines corrected, and end it with \`\`\`.\n${errors.map((e) => `- ${e}`).join('\n')}`;
  }
  return 'Your last answer was cut off before the end of its block. The lines before the last one are kept: do not write them again. '
    + 'Start with the last line, written again in full, and go on with every line that is still missing, with the same indentation '
    + `they would have had. If nothing is missing, write only that line. End the block with \`\`\`. The last line was:\n${cut.last}`;
}

/** The whole block: what was kept and what the model answered. `certain: false` if it did not rewrite the last line:
 * there is no way to know whether the one there is half-written. */
export function completeCut({ settled: settled, last: last }: Cut, reply: string): { texto: string; certain: boolean } {
  const lines = splitlines(reply).filter((l) => strip(l) && !/^\s*(?:```|~~~|:::)/.test(l));
  if (!lines.length) return { texto: [...settled, last].join('\n'), certain: false };
  // It wrote everything again.
  if (settled.length && idOf(lines[0]) === idOf(settled[0]) && idOf(lines[0]) !== idOf(last)) return { texto: lines.join('\n'), certain: true };
  const id = idOf(last);
  const cutMidId = splitWs(last).length === 1;        // it was cut inside the id itself
  const isOwn = (l: string) => idOf(l) === id || (cutMidId && idOf(l).startsWith(id));
  const k = lines.findIndex(isOwn);
  if (k < 0) return { texto: [...settled, ...(readsAlone(last) ? [last] : []), ...lines].join('\n'), certain: false };
  const ya = new Set(settled.map(idOf));
  const nextLines = lines.slice(0, k).every((l) => ya.has(idOf(l))) ? lines.slice(k) : lines;
  // The model may start over at the margin: the repeated line tells how far it shifted.
  const shift = indent(last) - indent(lines[k]);
  const shifted = shift > 0 ? nextLines.map((l) => ' '.repeat(shift) + l)
    : shift < 0 ? nextLines.map((l) => l.replace(new RegExp(`^[ \\t]{0,${-shift}}`), '')) : nextLines;
  return { texto: [...settled, ...shifted].join('\n'), certain: true };
}

function read(text: string, catalog: CatalogCore, compat: ReaderCompatibility): Flow {
  const stream = new Flow(catalog, compat);
  stream.feed(text + '\n');
  return stream;
}

/** A cut screen's invalid lines, other than the cut one. Missing children do not count: they had not arrived yet. */
export function cutErrors(cut: Cut, catalog: CatalogCore, compat: ReaderCompatibility): string[] {
  return cut.settled.length ? read(cut.settled.join('\n'), catalog, compat).close()[1].filter((d) => d.line !== null).map(textOf) : [];
}

/** The screen with what was missing, not yet closed. */
export function readCompleted(cut: Cut, reply: string, catalog: CatalogCore, compat: ReaderCompatibility): Flow {
  return read(completeCut(cut, reply).texto, catalog, compat);
}

/** Whether the completed screen is worse than the one already shown: it is empty, or it lacks something and is not
 * another whole version. */
export function losesNodes(visibles: string[], nodes: UINode[], withErrors: boolean): boolean {
  const ids = new Set(nodes.map((n) => n.id));
  return !ids.size || (visibles.some((id) => !ids.has(id)) && (withErrors || ids.size < visibles.length));
}
