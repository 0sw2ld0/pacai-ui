/**
 * 1.4: una pantalla que el modelo escribió y que no llegó a abrirse como bloque: la cabecera no se reconoce, va en otra
 * valla o no lleva ninguna. Aquí se aparta del texto para avisar a la app y pedirla de nuevo, en vez de enseñarla cruda.
 */
import type { Catalogo } from './catalog.ts';
import { isFenceNode } from './fence-repair.ts';
import { esParcial, seLee } from './parcial.ts';
import { splitlines, strip } from './py.ts';

export const BLOQUE_PERDIDO = 'La respuesta trae una pantalla, pero no se reconoce la cabecera de su bloque '
  + '(se esperaba ```pacai-ui-lang view=nombre).';

/** 1.5: una valla `pacai-ui` con JSON. Ningún lector de este paquete la dibuja. */
export const BLOQUE_JSON = 'La respuesta trae una pantalla en JSON y no se puede mostrar '
  + '(se esperaba ```pacai-ui-lang view=nombre).';

/** Si el cuerpo de una valla `pacai-ui` es JSON, aunque llegue cortado. */
export const esJson = (cuerpo: string): boolean => /^\s*[{[]/.test(cuerpo);

/** La respuesta ya trae otra pantalla: la suelta suele ser una copia, y no se pide. */
export const COPIA_PERDIDA = 'La respuesta repite una pantalla fuera de su bloque; se descarta.';

const CABECERA = /^\s*(?:`{1,}|~{3,}|:{3,}|\*{3})?\s*pacai(?:[-_. ]?ui)?(?:[-_. ]?lang)?(?:[-_. ]?1[.]1)?(?=[\s:,;{([]|$)[^`]*$/i;
const CANONICA = /^\s*(?:```|~~~|:::|\*\*\*)pacai-ui(?:-lang)?(?:-1[.]1)?(?:\s+[a-z_]+=\S+)*\s*$/;
const CODIGO = /^\s*```[^`]*$/;
// Un bloque de texto o de Markdown es una cita y se enseña. Con la cabecera canónica, la app decidió no abrirlo.
const CITA = /^\s*```\s*(?:text|txt|plaintext|markdown|md)\b/i;
const CIERRE = /^\s*(?:`{1,}|~{3,}|:{3,}|\*{3})\s*$/;
const ROOT = /^\s*root\s/;

export type ParteDeTexto = { perdido: boolean; texto: string };

/**
 * Separa en un texto las pantallas perdidas. Con `final: false`, lo que todavía puede acabar siendo una (`pendiente`) no
 * está en las partes: quien lee mientras llega lo retiene.
 */
export function apartarPerdidos(texto: string, catalogo: Catalogo, conocido: (id: string) => boolean = () => false,
  final = true): { partes: ParteDeTexto[]; pendiente: boolean } {
  const lineas = splitlines(texto, true);
  const partes: ParteDeTexto[] = [];
  const poner = (perdido: boolean, trozo: string[]) => {
    const previo = partes[partes.length - 1];
    if (!trozo.length) return;
    if (previo && previo.perdido === perdido && !perdido) previo.texto += trozo.join('');
    else partes.push({ perdido, texto: trozo.join('') });
  };
  const conHerramientas = Object.keys(catalogo.tools).length > 0;
  const nodo = (linea: string) => isFenceNode(linea, '1.0', catalogo) || (conHerramientas && isFenceNode(linea, '1.1', catalogo));
  // La primera línea con texto desde cada una. De atrás adelante: un modelo puede dejar miles en blanco seguidas.
  const utiles = new Array<number>(lineas.length + 1).fill(lineas.length);
  for (let k = lineas.length - 1; k >= 0; k--) utiles[k] = strip(lineas[k]) ? k : utiles[k + 1];
  for (let i = 0; i < lineas.length;) {
    const linea = lineas[i];
    const siguiente = utiles[i + 1];
    const falta = siguiente >= lineas.length;
    if (CABECERA.test(linea) && !CANONICA.test(linea)) {
      let fin = i + 1;
      while (fin < lineas.length && !CIERRE.test(lineas[fin])) fin++;
      const cuerpo = lineas.slice(i + 1, fin);
      if (cuerpo.some((l) => nodo(l) || (esParcial(l, conocido, catalogo) && seLee(l, conocido, catalogo)))) {
        const cerrado = fin < lineas.length;
        poner(true, lineas.slice(i, cerrado ? fin + 1 : fin));
        i = cerrado ? fin + 1 : fin;
        continue;
      }
      if (!final && fin >= lineas.length) return { partes, pendiente: true };
    } else if (CODIGO.test(linea) || CANONICA.test(linea)) {
      const cita = CITA.test(linea) || CANONICA.test(linea);
      if (!final && falta && !cita) return { partes, pendiente: true };
      let fin = i + 1;
      while (fin < lineas.length && !CIERRE.test(lineas[fin])) fin++;
      const hasta = Math.min(fin + 1, lineas.length);
      const suya = !cita && !falta && siguiente < fin && ROOT.test(lineas[siguiente]) && nodo(lineas[siguiente]);
      poner(suya, lineas.slice(i, hasta));
      i = hasta;
      continue;
    } else if (ROOT.test(linea) && nodo(linea)) {
      if (!final && falta) return { partes, pendiente: true };
      if (!falta && nodo(lineas[siguiente])) {
        let fin = siguiente + 1;
        // La prosa que sigue va al margen; las líneas de la pantalla, con sangría o con forma de nodo.
        while (fin < lineas.length && (!strip(lineas[fin]) || /^\s/.test(lineas[fin]) || CIERRE.test(lineas[fin]) || nodo(lineas[fin]))) fin++;
        poner(true, lineas.slice(i, fin));
        i = fin;
        continue;
      }
    }
    poner(false, [linea]);
    i++;
  }
  return { partes, pendiente: false };
}

/** Si una línea a medias puede acabar abriendo una pantalla sin cabecera reconocible. */
export function puedeAbrir(aMedias: string): boolean {
  const texto = aMedias.trimStart().replace(/^`+\s*/, '');
  return texto !== '' && ['root ', 'pacai'].some((inicio) => inicio.startsWith(texto.toLowerCase()) || texto.toLowerCase().startsWith(inicio));
}
