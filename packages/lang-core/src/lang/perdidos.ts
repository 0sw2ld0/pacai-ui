/**
 * 1.4: una pantalla que el modelo escribió y que no llegó a abrirse como bloque: la cabecera no se reconoce, va en otra
 * valla o no lleva ninguna. Aquí se aparta del texto para avisar a la app y pedirla de nuevo, en vez de enseñarla cruda.
 */
import type { CatalogCore } from './catalog.ts';
import { isFenceNode } from './fence-repair.ts';
import { isPartial, seLee } from './parcial.ts';
import { splitlines, strip } from './py.ts';

export const LOST_BLOCK = 'La respuesta trae una pantalla, pero no se reconoce la cabecera de su bloque '
  + '(se esperaba ```pacai-ui-lang view=nombre).';

/** 1.5: una valla `pacai-ui` con JSON. Ningún lector de este paquete la dibuja. */
export const JSON_BLOCK = 'La respuesta trae una pantalla en JSON y no se puede mostrar '
  + '(se esperaba ```pacai-ui-lang view=nombre).';

/** Si el cuerpo de una valla `pacai-ui` es JSON, aunque llegue cortado. */
export const isJson = (body: string): boolean => /^\s*[{[]/.test(body);

/** La respuesta ya trae otra pantalla: la suelta suele ser una copia, y no se pide. */
export const LOST_COPY = 'La respuesta repite una pantalla fuera de su bloque; se descarta.';

const HEADER = /^\s*(?:`{1,}|~{3,}|:{3,}|\*{3})?\s*pacai(?:[-_. ]?ui)?(?:[-_. ]?lang)?(?:[-_. ]?1[.]1)?(?=[\s:,;{([]|$)[^`]*$/i;
const CANONICAL = /^\s*(?:```|~~~|:::|\*\*\*)pacai-ui(?:-lang)?(?:-1[.]1)?(?:\s+[a-z_]+=\S+)*\s*$/;
const CODE = /^\s*```[^`]*$/;
// Un bloque de texto o de Markdown es una cita y se enseña. Con la cabecera canónica, la app decidió no abrirlo.
const QUOTE = /^\s*```\s*(?:text|txt|plaintext|markdown|md)\b/i;
const CLOSING = /^\s*(?:`{1,}|~{3,}|:{3,}|\*{3})\s*$/;
const ROOT = /^\s*root\s/;

export type TextPart = { lost: boolean; texto: string };

/**
 * Separa en un texto las pantallas perdidas. Con `final: false`, lo que todavía puede acabar siendo una (`pendiente`) no
 * está en las partes: quien lee mientras llega lo retiene.
 */
export function separateLost(text: string, catalog: CatalogCore, isKnown: (id: string) => boolean = () => false,
  final = true): { partes: TextPart[]; pending: boolean } {
  const lines = splitlines(text, true);
  const partes: TextPart[] = [];
  const put = (lost: boolean, chunk: string[]) => {
    const prior = partes[partes.length - 1];
    if (!chunk.length) return;
    if (prior && prior.lost === lost && !lost) prior.texto += chunk.join('');
    else partes.push({ lost, texto: chunk.join('') });
  };
  const hasTools = Object.keys(catalog.tools).length > 0;
  const node = (line: string) => isFenceNode(line, '1.0', catalog) || (hasTools && isFenceNode(line, '1.1', catalog));
  // La primera línea con texto desde cada una. De atrás adelante: un modelo puede dejar miles en blanco seguidas.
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
      if (body.some((l) => node(l) || (isPartial(l, isKnown, catalog) && seLee(l, isKnown, catalog)))) {
        const closed = end < lines.length;
        put(true, lines.slice(i, closed ? end + 1 : end));
        i = closed ? end + 1 : end;
        continue;
      }
      if (!final && end >= lines.length) return { partes, pending: true };
    } else if (CODE.test(line) || CANONICAL.test(line)) {
      const quoted = QUOTE.test(line) || CANONICAL.test(line);
      if (!final && missing && !quoted) return { partes, pending: true };
      let end = i + 1;
      while (end < lines.length && !CLOSING.test(lines[end])) end++;
      const sliceEnd = Math.min(end + 1, lines.length);
      const isOwn = !quoted && !missing && next < end && ROOT.test(lines[next]) && node(lines[next]);
      put(isOwn, lines.slice(i, sliceEnd));
      i = sliceEnd;
      continue;
    } else if (ROOT.test(line) && node(line)) {
      if (!final && missing) return { partes, pending: true };
      if (!missing && node(lines[next])) {
        let end = next + 1;
        // La prosa que sigue va al margen; las líneas de la pantalla, con sangría o con forma de nodo.
        while (end < lines.length && (!strip(lines[end]) || /^\s/.test(lines[end]) || CLOSING.test(lines[end]) || node(lines[end]))) end++;
        put(true, lines.slice(i, end));
        i = end;
        continue;
      }
    }
    put(false, [line]);
    i++;
  }
  return { partes, pending: false };
}

/** Si una línea a medias puede acabar abriendo una pantalla sin cabecera reconocible. */
export function canOpen(aMedias: string): boolean {
  const text = aMedias.trimStart().replace(/^`+\s*/, '');
  return text !== '' && ['root ', 'pacai'].some((start) => start.startsWith(text.toLowerCase()) || text.toLowerCase().startsWith(start));
}
