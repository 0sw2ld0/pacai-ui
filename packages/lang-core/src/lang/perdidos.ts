/**
 * 1.4: a screen the model wrote that never opened as a block: its header is not recognized, it is in another fence
 * or has none. Here it is set apart from the text to notify the app and ask for it again, instead of showing it raw.
 */
import type { CatalogCore } from './catalog.ts';
import { isFenceNode } from './fence-repair.ts';
import { isPartial, isReadable } from './parcial.ts';
import { splitlines, strip } from './py.ts';

export const LOST_BLOCK = 'La respuesta trae una pantalla, pero no se reconoce la cabecera de su bloque '
  + '(se esperaba ```pacai-ui-lang view=nombre).';

/** 1.5: a `pacai-ui` fence with JSON. No reader in this package draws it. */
export const JSON_BLOCK = 'La respuesta trae una pantalla en JSON y no se puede mostrar '
  + '(se esperaba ```pacai-ui-lang view=nombre).';

/** Whether the body of a `pacai-ui` fence is JSON, even if it arrives cut. */
export const isJson = (body: string): boolean => /^\s*[{[]/.test(body);

/** The reply already brings another screen: the stray one is usually a copy, and it is not requested. */
export const LOST_COPY = 'La respuesta repite una pantalla fuera de su bloque; se descarta.';

const HEADER = /^\s*(?:`{1,}|~{3,}|:{3,}|\*{3})?\s*pacai(?:[-_. ]?ui)?(?:[-_. ]?lang)?(?:[-_. ]?1[.]1)?(?=[\s:,;{([]|$)[^`]*$/i;
const CANONICAL = /^\s*(?:```|~~~|:::|\*\*\*)pacai-ui(?:-lang)?(?:-1[.]1)?(?:\s+[a-z_]+=\S+)*\s*$/;
const CODE = /^\s*```[^`]*$/;
// A text or Markdown block is a quote and is shown. With the canonical header, the app chose not to open it.
const QUOTE = /^\s*```\s*(?:text|txt|plaintext|markdown|md)\b/i;
const CLOSING = /^\s*(?:`{1,}|~{3,}|:{3,}|\*{3})\s*$/;
const ROOT = /^\s*root\s/;

export type TextPart = { lost: boolean; texto: string };

/**
 * Separates the lost screens in a text. With `final: false`, what may still turn out to be one (`pending`) is not in the
 * parts: whoever reads as it arrives holds it back.
 */
export function separateLost(text: string, catalog: CatalogCore, isKnown: (id: string) => boolean = () => false,
  final = true): { parts: TextPart[]; pending: boolean } {
  const lines = splitlines(text, true);
  const parts: TextPart[] = [];
  const put = (lost: boolean, chunk: string[]) => {
    const prior = parts[parts.length - 1];
    if (!chunk.length) return;
    if (prior && prior.lost === lost && !lost) prior.texto += chunk.join('');
    else parts.push({ lost, texto: chunk.join('') });
  };
  const hasTools = Object.keys(catalog.tools).length > 0;
  const node = (line: string) => isFenceNode(line, '1.0', catalog) || (hasTools && isFenceNode(line, '1.1', catalog));
  // The first line with text from each one. Back to front: a model may leave thousands of blank lines in a row.
  const utiles = new Array<number>(lines.length + 1).fill(lines.length);
  for (let k = lines.length - 1; k >= 0; k--) utiles[k] = strip(lines[k]) ? k : utiles[k + 1];
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    const next = utiles[i + 1];
    const missing = next >= lines.length;
    if (HEADER.test(line) && !CANONICAL.test(line)) {
      let end = i + 1;
      while (end < lines.length && !CLOSING.test(lines[end])) end++;
      const body = lines.slice(i + 1, end);
      if (body.some((l) => node(l) || (isPartial(l, isKnown, catalog) && isReadable(l, isKnown, catalog)))) {
        const closed = end < lines.length;
        put(true, lines.slice(i, closed ? end + 1 : end));
        i = closed ? end + 1 : end;
        continue;
      }
      if (!final && end >= lines.length) return { parts, pending: true };
    } else if (CODE.test(line) || CANONICAL.test(line)) {
      const quoted = QUOTE.test(line) || CANONICAL.test(line);
      if (!final && missing && !quoted) return { parts, pending: true };
      let end = i + 1;
      while (end < lines.length && !CLOSING.test(lines[end])) end++;
      const sliceEnd = Math.min(end + 1, lines.length);
      const isOwn = !quoted && !missing && next < end && ROOT.test(lines[next]) && node(lines[next]);
      put(isOwn, lines.slice(i, sliceEnd));
      i = sliceEnd;
      continue;
    } else if (ROOT.test(line) && node(line)) {
      if (!final && missing) return { parts, pending: true };
      if (!missing && node(lines[next])) {
        let end = next + 1;
        // The prose that follows is at the margin; the lines of the screen are indented or shaped like a node.
        while (end < lines.length && (!strip(lines[end]) || /^\s/.test(lines[end]) || CLOSING.test(lines[end]) || node(lines[end]))) end++;
        put(true, lines.slice(i, end));
        i = end;
        continue;
      }
    }
    put(false, [line]);
    i++;
  }
  return { parts, pending: false };
}

/** Whether a half-written line may end up opening a screen without a recognizable header. */
export function canOpen(cutMidId: string): boolean {
  const text = cutMidId.trimStart().replace(/^`+\s*/, '');
  return text !== '' && ['root ', 'pacai'].some((start) => start.startsWith(text.toLowerCase()) || text.toLowerCase().startsWith(start));
}
