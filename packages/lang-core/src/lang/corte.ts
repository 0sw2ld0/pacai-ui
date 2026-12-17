/**
 * 1.5: un bloque que llegó sin su valla de cierre. La respuesta se cortó (límite de tokens, red, servidor) y puede faltar
 * parte de la pantalla: aquí se sabe qué se conserva, qué se le pide al modelo y cómo se junta lo que contesta.
 */
import type { Catalogo } from './catalog.ts';
import { unirLineas } from './partidas.ts';
import { splitlines, splitWs, strip } from './py.ts';
import { ErrorDeLinea, Flujo, fichas, leerLinea, looksLikeProse, normalizarId, sangria, textoDe } from './ui-lang.ts';
import type { ReaderCompatibility, UINode } from '../types.ts';

export const BLOQUE_CORTADO = 'La respuesta se cortó antes de cerrar el bloque: puede faltar parte de la pantalla.';

export interface Corte {
  /** Las líneas que llegaron enteras. */
  fijas: string[];
  /** La última, que pudo quedarse a medias. Se pide otra vez: es por donde sigue la respuesta. */
  ultima: string;
}

const CONTINUA = /^\s*[[\]{}",]/;
const VALLA = /```|~~~|:::/;

/** El id con el que empieza una línea, también en un cambio (`-id`, `~id`, `tabla["fila"]`), o ''. */
function idDe(linea: string): string {
  const palabra = (splitWs(linea)[0] ?? '').replace(/^[-~]/, '').replace(/\[.*$/, '');
  return normalizarId(palabra) ?? palabra;
}

function seLeeSola(linea: string): boolean {
  try {
    leerLinea(linea);
    return true;
  } catch (exc) {
    if (exc instanceof ErrorDeLinea) return false;
    throw exc;
  }
}

/** Dónde se cortó un bloque sin cerrar. Null si lo último no es una línea de la pantalla: el modelo siguió con texto o cerró mal. */
export function corteDe(lineas: string[], catalogo: Catalogo, conocido?: (id: string) => boolean): Corte | null {
  const tabla = fichas(catalogo);
  const { lineas: logicas } = unirLineas(lineas.join('\n'), catalogo, tabla, true, conocido);
  const fijas = logicas.filter((l) => strip(l));
  let ultima = fijas.pop();
  // Un valor partido en varias líneas que no llegó a acabar se pide entero, desde su nodo.
  while (ultima !== undefined && CONTINUA.test(ultima) && fijas.length) ultima = `${fijas.pop()!}\n${ultima}`;
  if (ultima === undefined || VALLA.test(splitlines(ultima).pop()!)) return null;
  // `late aft`: el principio de una línea de un cambio, no una frase.
  const empieza = splitWs(ultima).length <= 2 && conocido?.(idDe(ultima));
  if (!empieza && looksLikeProse(ultima, tabla)) return null;
  return { fijas, ultima };
}

/** Lo que se le pide al modelo, una vez: seguir desde la última línea o, si antes hay líneas que no valen, el bloque entero. */
export function peticionDeCorte(corte: Corte, errores: string[] = []): string {
  if (errores.length) {
    return 'Your last answer was cut off before the end of its block, and some of its lines are not valid. Write the whole block again, '
      + `complete, with these lines corrected, and end it with \`\`\`.\n${errores.map((e) => `- ${e}`).join('\n')}`;
  }
  return 'Your last answer was cut off before the end of its block. The lines before the last one are kept: do not write them again. '
    + 'Start with the last line, written again in full, and go on with every line that is still missing, with the same indentation '
    + `they would have had. If nothing is missing, write only that line. End the block with \`\`\`. The last line was:\n${corte.ultima}`;
}

/** El bloque entero: lo que se conservó y lo que contestó el modelo. `firme: false` si no volvió a escribir la última línea: no se sabe si
 * la que hay está a medias. */
export function completarCorte({ fijas, ultima }: Corte, respuesta: string): { texto: string; firme: boolean } {
  const lineas = splitlines(respuesta).filter((l) => strip(l) && !/^\s*(?:```|~~~|:::)/.test(l));
  if (!lineas.length) return { texto: [...fijas, ultima].join('\n'), firme: false };
  // Lo escribió todo otra vez.
  if (fijas.length && idDe(lineas[0]) === idDe(fijas[0]) && idDe(lineas[0]) !== idDe(ultima)) return { texto: lineas.join('\n'), firme: true };
  const id = idDe(ultima);
  const aMedias = splitWs(ultima).length === 1;        // se cortó en el propio id
  const suya = (l: string) => idDe(l) === id || (aMedias && idDe(l).startsWith(id));
  const k = lineas.findIndex(suya);
  if (k < 0) return { texto: [...fijas, ...(seLeeSola(ultima) ? [ultima] : []), ...lineas].join('\n'), firme: false };
  const ya = new Set(fijas.map(idDe));
  const siguen = lineas.slice(0, k).every((l) => ya.has(idDe(l))) ? lineas.slice(k) : lineas;
  // El modelo puede volver a empezar al margen: la línea repetida dice cuánto se movió.
  const mueve = sangria(ultima) - sangria(lineas[k]);
  const movidas = mueve > 0 ? siguen.map((l) => ' '.repeat(mueve) + l)
    : mueve < 0 ? siguen.map((l) => l.replace(new RegExp(`^[ \\t]{0,${-mueve}}`), '')) : siguen;
  return { texto: [...fijas, ...movidas].join('\n'), firme: true };
}

function leer(texto: string, catalogo: Catalogo, compat: ReaderCompatibility): Flujo {
  const flujo = new Flujo(catalogo, compat);
  flujo.alimentar(texto + '\n');
  return flujo;
}

/** Las líneas de una pantalla cortada que no valen y no son la del corte. Los hijos que faltan no cuentan: aún no habían llegado. */
export function erroresDelCorte(corte: Corte, catalogo: Catalogo, compat: ReaderCompatibility): string[] {
  return corte.fijas.length ? leer(corte.fijas.join('\n'), catalogo, compat).cerrar()[1].filter((d) => d.line !== null).map(textoDe) : [];
}

/** La pantalla con lo que faltaba, sin cerrar. */
export function leerCompletado(corte: Corte, respuesta: string, catalogo: Catalogo, compat: ReaderCompatibility): Flujo {
  return leer(completarCorte(corte, respuesta).texto, catalogo, compat);
}

/** Si la pantalla completada es peor que la que ya se ve: no tiene nada, o le falta algo y no es otra versión entera. */
export function pierdeNodos(visibles: string[], nodos: UINode[], conErrores: boolean): boolean {
  const ids = new Set(nodos.map((n) => n.id));
  return !ids.size || (visibles.some((id) => !ids.has(id)) && (conErrores || ids.size < visibles.length));
}
