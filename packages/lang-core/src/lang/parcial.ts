/**
 * Cambios parciales (lectura 1.4): un cambio escribe sólo lo que cambia.
 *
 * Las líneas parciales se resuelven sobre la pantalla y salen como las líneas enteras de los nodos tocados. Así pasan por
 * la misma validación que un cambio de la 1.0. La forma de cada línea está en `spec/ui-lang-1.4.md`.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Diagnostic, ReaderCompatibility, UINode } from '../types.ts';
import type { Catalogo } from './catalog.ts';
import { deepCopy, dumps, hasKey, isObj, pyEq, setKey, splitWs, strip } from './py.ts';
import { ErrorDeLinea, aLang, condicionLeida, leerLinea, looksLikeProse, nodoDe, normalizarId, sangria } from './ui-lang.ts';
import type { Ficha, Linea } from './ui-lang.ts';

type Conocidos = (id: string) => boolean;
type Como = 'after' | 'before' | 'in';
interface Sitio { como: Como; ref: string }

/** Las reglas que añade la lectura 1.4. */
export const parciales = (compat: ReaderCompatibility): boolean => compat !== '1.0' && compat !== '1.2' && compat !== '1.3';
/** Las que añade la 1.5: más condiciones en `si` y menos contexto por cambio. */
export const ampliada = (compat: ReaderCompatibility): boolean => parciales(compat) && compat !== '1.4';

/** Una línea de un cambio. `entera`: la de la 1.0, con su componente. */
export type LineaDeCambio = { id: string } & (
  | { tipo: 'undo' }
  | { tipo: 'baja' }
  | { tipo: 'fila'; fila: string | null; quitar: boolean; resto: string }   // `fila` null: una nueva
  | { tipo: 'nodo'; resto: string }
  | { tipo: 'entera'; raw: string }
);

const UNDO = /^undo[.;]?$/i;
const FILA = /^(-\s*)?~?([^\s["{]+?)\s*\[\s*("(?:[^"\\]|\\.)*"|'[^']*'|[^\]"']+?)\s*\]\s*\.?([^]*)$/;
// Las formas con que un modelo dice que una fila o un nodo se va.
const QUITAR = /^(?:-\s*(?:row)?|null|-?(?:remove|delete)d?(?:\s*=\s*true)?)$/i;
const COMPONENTE = /^[A-Z][A-Za-z0-9]*(?=\s|$)/;
const VALORES = /^(?:@?[A-Za-z_][A-Za-z0-9_]*=|"|\$|\+?>)/;
const SITIO = /(^|\s)(after|before|in)=("·*"|[^\s"]+)(?=\s|$)/g;

/** El texto con lo que va entre comillas tapado, del mismo largo. */
function tapado(texto: string): string {
  return texto.replace(/"(?:[^"\\]|\\.)*"/g, (q) => '"' + '·'.repeat(q.length - 2) + '"');
}

function textoDe(crudo: string): string {
  if (crudo.startsWith('"')) {
    try {
      return String(JSON.parse(crudo));
    } catch {
      return crudo.slice(1, -1);
    }
  }
  return crudo.startsWith("'") ? crudo.slice(1, -1) : crudo;
}

/** Saca `after=`, `before=` e `in=` de una línea. Si hay varios, manda el que dice el sitio exacto. */
function sacarSitio(texto: string, propias: Iterable<string>): { texto: string; sitio: Sitio | null } {
  const suyas = new Set(propias);
  const hallados: Array<{ desde: number; hasta: number; como: Como; ref: string }> = [];
  for (const m of tapado(texto).matchAll(SITIO)) {
    if (suyas.has(m[2])) continue;
    const desde = m.index! + m[1].length;
    const hasta = m.index! + m[0].length;
    hallados.push({ desde, hasta, como: m[2] as Como, ref: textoDe(texto.slice(desde + m[2].length + 1, hasta)) });
  }
  if (!hallados.length) return { texto, sitio: null };
  let limpio = '';
  let k = 0;
  for (const { desde, hasta } of hallados) {
    limpio += texto.slice(k, desde);
    k = hasta;
  }
  const { como, ref } = hallados.find((h) => h.como !== 'in') ?? hallados[0];
  return { texto: strip(limpio + texto.slice(k)), sitio: { como, ref } };
}

/** Las props de un componente propio: `after`, `before` e `in` pueden ser una de ellas. */
function propiasDe(componente: string, catalogo: Catalogo): string[] {
  const spec: any = hasKey(catalogo.propios, componente) ? catalogo.propios[componente] : null;
  return isObj(spec?.props?.properties) ? Object.keys(spec.props.properties) : [];
}

/** Qué clase de línea es, o null si no se reconoce. No mira si sus valores se leen. */
export function clasificar(raw: string, conocido: Conocidos): LineaDeCambio | null {
  const texto = strip(raw);
  if (UNDO.test(texto) && !conocido('undo')) return { tipo: 'undo', id: 'undo' };
  const fila = FILA.exec(texto);
  if (fila) {
    const id = normalizarId(fila[2].replace(/\.[A-Za-z_]\w*$/, ''));       // `estado.options[+]`: la prop sobra
    if (id === null) return null;
    const resto = strip(fila[4]);
    return { tipo: 'fila', id, fila: fila[3] === '+' ? null : textoDe(fila[3]), resto, quitar: fila[1] !== undefined || QUITAR.test(resto) };
  }
  if (texto.startsWith('-')) {
    const id = normalizarId(strip(texto.slice(1)));
    return id === null ? null : { tipo: 'baja', id };
  }
  const escrito = /^~?([^\s"=>[\]{}]+)(?=\s|$)/.exec(texto);
  const id = escrito && normalizarId(escrito[1]);
  if (!id) return null;
  const resto = strip(texto.slice(escrito[0].length));
  if (COMPONENTE.test(resto)) return { tipo: 'entera', id, raw: texto.replace(/^~/, '') };
  if (conocido(id) && QUITAR.test(resto)) return { tipo: 'baja', id };
  return (conocido(id) && !resto) || VALORES.test(resto) ? { tipo: 'nodo', id, resto } : null;
}

function conSitio(linea: Extract<LineaDeCambio, { tipo: 'entera' }>, catalogo: Catalogo): { texto: string; sitio: Sitio | null } {
  return sacarSitio(linea.raw, propiasDe(splitWs(linea.raw)[1], catalogo));
}

/** Una línea que sólo existe en la 1.4: la que no es ni la línea entera de un nodo ni `-id`. */
export function esParcial(raw: string, conocido: Conocidos, catalogo: Catalogo): boolean {
  const linea = clasificar(raw, conocido);
  if (linea === null) return false;
  if (linea.tipo === 'baja') return !strip(raw).startsWith('-');
  if (linea.tipo === 'nodo') return linea.resto !== '';
  return linea.tipo !== 'entera' || conSitio(linea, catalogo).sitio !== null;
}

/** Si el bloque es un cambio parcial. `soloIds`: también si lleva el id de un nodo sin decir qué cambia. */
export function hayParciales(lineas: string[], conocido: Conocidos, catalogo: Catalogo, soloIds = false): boolean {
  return lineas.some((raw) => esParcial(raw, conocido, catalogo) || (soloIds && conocido(strip(raw))));
}

/** Si los valores de una línea parcial se leen, sin mirar el catálogo. */
export function seLee(raw: string, conocido: Conocidos, catalogo: Catalogo): boolean {
  const linea = clasificar(raw, conocido);
  if (linea === null) return false;
  try {
    if (linea.tipo === 'fila' && !linea.quitar) celdas(linea.resto);
    if (linea.tipo === 'nodo') leerLinea(`x X ${linea.resto}`);
    if (linea.tipo === 'entera') leerLinea(conSitio(linea, catalogo).texto);
    return true;
  } catch (error) {
    if (error instanceof ErrorDeLinea) return false;
    throw error;
  }
}

const CIFRA_SUELTA = /^(\s*)([^\s"=>[\]{}]+)\s+([-+]?\d[\d.,]*%?)\s*$/;

/** 1.5: `total 4345.5` es `total "4345.5"`. Sin comillas se tomaba por prosa y el cambio se perdía sin decirlo. */
export function entrecomillarCifras(lineas: string[], conocido: Conocidos): string[] {
  return lineas.map((raw) => {
    const m = CIFRA_SUELTA.exec(raw);
    const id = m && normalizarId(m[2].replace(/^~/, ''));
    return m && id && conocido(id) ? `${m[1]}${m[2]} "${m[3]}"` : raw;
  });
}

const CIFRA = /^(?:[A-Z]{1,3}(?:\/\.?|\$|\s)\s*)?[^\p{L}]*\d[^\p{L}]*$/u;
/** Un número, o un texto que sólo es una cifra: `4345.5`, `"1,284"`, `"S/ 20"`, `"12 %"`. */
const esCifra = (x: unknown): boolean => typeof x === 'number' || (typeof x === 'string' && CIFRA.test(x.trim()));

/** 1.5: por qué no se aplica un texto sin clave que parece el valor de la pieza y no su nombre, o null. */
function cifraPorNombre(nodo: UINode, posicional: string, linea: Linea): string | null {
  const antes: Record<string, any> = nodo.props ?? {};
  const nueva: unknown = linea.posicional;
  const nombre = antes[posicional];
  if (!esCifra(nueva) || typeof nombre !== 'string' || !nombre || esCifra(nombre)) return null;
  const cifras = Object.keys(antes).filter((k) => k !== posicional && k !== 'name' && esCifra(antes[k]));
  if (!cifras.length || cifras.some((k) => hasKey(linea.props, k))) return null;
  const [k] = cifras;
  const numero = typeof antes[k] === 'number' && Number.isFinite(Number(nueva)) ? Number(nueva) : nueva;
  return `«${nueva}» sin clave cambia ${posicional}, que ahora es ${dumps(nombre, { ensureAscii: false })}. Si es un valor, nombra su prop `
    + `(${cifras.join(', ')}): ${nodo.id} ${k}=${dumps(numero, { ensureAscii: false })}. Si es el texto nuevo: `
    + `${nodo.id} ${posicional}=${dumps(nueva, { ensureAscii: false })}.`;
}

/** Cuántas líneas `undo` abren el bloque. */
export function deshaceres(lineas: string[], conocido: Conocidos): number {
  const n = lineas.findIndex((raw) => clasificar(raw, conocido)?.tipo !== 'undo');
  return n < 0 ? lineas.length : n;
}

// -- filas --------------------------------------------------------------------------------------------------------------
interface Filas { prop: string; filas: any[]; columnas: Array<{ key: string; label?: string }>; cerradas: boolean }

const CAMPOS: Record<string, [string, string[]]> = { List: ['items', ['id', 'title', 'subtitle']], Select: ['options', ['value', 'label']] };

function filasDe(nodo: UINode): Filas {
  const props: Record<string, any> = nodo.props ?? {};
  const base = nodo.component === 'Table' ? 'rows' : CAMPOS[nodo.component]?.[0];
  const listas = base ? [base] : Object.keys(props).filter((k) => Array.isArray(props[k]) && props[k].length && props[k].every(isObj));
  if (listas.length !== 1) throw new ErrorDeLinea(`${nodo.component} no tiene filas; cambia sus props.`, nodo.id);
  const [prop] = listas;
  if (!Array.isArray(props[prop])) {
    throw new ErrorDeLinea(`Las filas de ${nodo.id} no están escritas en la pantalla: vienen de ${prop}=${dumps(props[prop] ?? null)}.`, nodo.id);
  }
  const filas: any[] = props[prop];
  const columnas = nodo.component === 'Table' ? (Array.isArray(props.columns) ? props.columns : [])
    : [...new Set([...(CAMPOS[nodo.component]?.[1] ?? []), ...filas.flatMap((f) => Object.keys(f))])].map((key) => ({ key }));
  return { prop, filas, columnas, cerradas: nodo.component === 'Table' };
}

const igualada = (x: unknown): string => String(x).trim().toLowerCase();

/** La fila con esa clave: por la primera columna, por las demás y por cualquier valor. Tiene que ser una sola. */
function buscarFila(id: string, { filas, columnas }: Filas, clave: string): any {
  const pruebas: Array<(fila: any) => boolean> = [];
  for (const igual of [(v: unknown) => String(v) === clave, (v: unknown) => igualada(v) === igualada(clave)]) {
    for (const { key } of columnas) pruebas.push((f) => hasKey(f, key) && igual(f[key]));
    pruebas.push((f) => Object.values(f).some(igual));
  }
  for (const prueba of pruebas) {
    const casan = filas.filter(prueba);
    if (casan.length === 1) return casan[0];
    if (casan.length > 1) {
      throw new ErrorDeLinea(`${id}["${clave}"]: hay ${casan.length} filas así; usa un valor que sólo tenga una.`, id);
    }
  }
  const primera = columnas[0]?.key;
  const hay = filas.slice(0, 12).map((f) => `"${f[primera]}"`).join(', ');
  throw new ErrorDeLinea(`${id}["${clave}"]: no hay ninguna fila así` + (hay ? ` (hay ${hay}${filas.length > 12 ? '…' : ''}).` : '.'), id);
}

/** Los valores de una línea de fila: `col="x" otra=2`, o un objeto JSON. */
function celdas(resto: string): { valores: Record<string, any>; texto: Linea | null } {
  if (resto.startsWith('{')) {
    try {
      const valores: unknown = JSON.parse(resto);
      if (isObj(valores)) return { valores: valores as Record<string, any>, texto: null };
    } catch { /* sigue como una línea */ }
  }
  const linea = leerLinea(`x Fila ${resto}`);
  if (linea.sobrante !== null || linea.hijos.length || linea.lista_vacia || Object.keys(linea.eventos).length) {
    throw new ErrorDeLinea('Una fila sólo lleva columna="valor".');
  }
  return { valores: linea.props, texto: linea };
}

/** Una celda conserva el tipo de su columna. */
function comoLaColumna(valor: any, muestra: any, escrita: string, resto: string): any {
  if (typeof muestra === 'string' && (typeof valor === 'number' || typeof valor === 'boolean')) {
    return new RegExp(`(?:^|\\s)${escrita}=(\\S+)`).exec(tapado(resto))?.[1] ?? String(valor);
  }
  if (typeof muestra === 'number' && typeof valor === 'string' && /^-?\d+(?:\.\d+)?$/.test(valor)) return Number(valor);
  return valor;
}

// -- el cambio ------------------------------------------------------------------------------------------------------------
export interface Resuelto {
  /** Las líneas enteras de los nodos tocados. */
  texto: string;
  /** El id de cada una. */
  ids: string[];
  /** La última línea del bloque que tocó cada nodo. */
  lineaDe: Map<string, number>;
  avisos: string[];
  diagnosticos: Diagnostic[];
}

/** Un nodo mientras se resuelve el cambio. `cabeza`: su línea tal como se escribió, sin los hijos. */
interface Pieza { nodo: UINode; cabeza: string | null; literal: string | null }

const hijosDe = (nodo: UINode | undefined): string[] => nodo?.children ?? [];

/**
 * Resuelve las líneas de un cambio, en orden, sobre una copia de la pantalla. `repetido`: es la corrección; lo que ya estaba
 * como se pide deja de ser un error. `ampliado`: con las reglas de la 1.5.
 */
export function resolverParciales(lineas: string[], nodos: Map<string, UINode>, catalogo: Catalogo, tabla: Map<string, Ficha>,
  repetido = false, ampliado = false): Resuelto {
  const piezas = new Map<string, Pieza>([...nodos].map(([id, nodo]) => [id, { nodo: deepCopy(nodo), cabeza: null, literal: null }]));
  const creados = new Set(lineas.flatMap((raw) => {
    const linea = clasificar(raw, (id) => nodos.has(id));
    return linea?.tipo === 'entera' ? [linea.id] : [];
  }));
  const conocido: Conocidos = (id) => nodos.has(id) || creados.has(id);
  const tocados = new Set<string>();
  const lineaDe = new Map<string, number>();
  const avisos: string[] = [];
  const diagnosticos: Diagnostic[] = [];
  const bajas = new Map<string, number>();
  const tras = new Map<string, unknown[]>();      // sitio `after=x` → lo que ya se puso ahí, en orden
  const pendientes: Array<{ n: number; id: string; sitio: Sitio }> = [];
  const porSangria: Array<{ n: number; id: string; padre: string }> = [];
  const niveles: Array<[number, string]> = [];
  const quietos: Array<{ n: number; id: string; nota: string }> = [];
  let colocados = 0;

  const avisar = (nota: string) => {
    if (!avisos.includes(nota)) avisos.push(nota);
  };
  const tocar = (id: string, n: number, directo = true) => {
    tocados.add(id);
    if (directo || !lineaDe.has(id)) lineaDe.set(id, n);
  };
  const padreDe = (id: string): UINode | undefined => {
    for (const { nodo } of piezas.values()) if (hijosDe(nodo).includes(id)) return nodo;
    return undefined;
  };
  const ponerHijos = (nodo: UINode, hijos: string[], n: number, directo = false) => {
    nodo.children = hijos;
    piezas.get(nodo.id)!.literal = null;
    tocar(nodo.id, n, directo);
  };
  const descolgar = (id: string, n: number, salvo?: string) => {
    for (const { nodo } of [...piezas.values()]) {
      if (nodo.id !== salvo && hijosDe(nodo).includes(id)) ponerHijos(nodo, hijosDe(nodo).filter((h) => h !== id), n);
    }
  };
  const dentroDe = (id: string, raiz: string): boolean => {
    const vistos = new Set<string>();
    const pila = [raiz];
    while (pila.length) {
      const otro = pila.pop()!;
      if (otro === id) return true;
      if (vistos.has(otro)) continue;
      vistos.add(otro);
      pila.push(...hijosDe(piezas.get(otro)?.nodo));
    }
    return false;
  };
  /** Dónde va algo detrás de `i`: después de lo que otras líneas ya pusieron detrás de lo mismo. */
  const detrasDe = (clave: string, lista: unknown[], i: number, nuevo: unknown): number => {
    const puestos = tras.get(clave) ?? [];
    while (i + 1 < lista.length && puestos.includes(lista[i + 1])) i++;
    tras.set(clave, [...puestos, nuevo]);
    return i + 1;
  };

  /** Pone un nodo en su sitio. Devuelve false si todavía no se puede, y null si ya estaba ahí. */
  function colocar(id: string, { como, ref: escrito }: Sitio, n: number): boolean | null {
    const ref = normalizarId(escrito);
    if (ref === id) throw new ErrorDeLinea(`${id} no puede ir junto a sí mismo.`, id);
    const destino = ref === null ? undefined : piezas.get(ref)?.nodo;
    if (ref === null || destino === undefined) {
      if (ref !== null && creados.has(ref)) return false;
      throw new ErrorDeLinea(`${escrito} no está en la pantalla.`, id);
    }
    if (dentroDe(ref, id)) throw new ErrorDeLinea(`${ref} está dentro de ${id}: un nodo no puede colgar de uno de los que lleva dentro.`, id);
    let padre = como === 'in' ? destino : padreDe(ref);
    let junto: 'after' | 'before' | null = como === 'in' ? null : como;
    let primero = false;
    if (como === 'in' && tabla.get(destino.component)?.hijos === false) {
      avisar(`${id}: ${ref} es un ${destino.component} y no lleva hijos; va detrás.`);
      padre = padreDe(ref);
      junto = 'after';
    } else if (como !== 'in' && ref === 'root') {
      avisar(`${id}: ${como}=root se lee como ${como === 'after' ? 'el último' : 'el primero'} dentro de root.`);
      padre = destino;
      junto = null;
      primero = como === 'before';
    }
    if (padre === undefined) {
      if (creados.has(ref)) return false;
      throw new ErrorDeLinea(`${ref} no cuelga de ningún nodo.`, id);
    }
    const estaba = [...hijosDe(padre)];
    const quedan = estaba.filter((h) => h !== id);
    const i = junto === null ? (primero ? 0 : quedan.length)
      : junto === 'before' ? quedan.indexOf(ref) : detrasDe(`nodo ${ref}`, quedan, quedan.indexOf(ref), id);
    quedan.splice(i, 0, id);
    if (pyEq(estaba, quedan)) return null;
    descolgar(id, n, padre.id);
    ponerHijos(padre, quedan, n);
    return true;
  }

  function situar(id: string, sitio: Sitio, n: number, mueve: boolean): void {
    const puesto = colocar(id, sitio, n);
    if (puesto === false) pendientes.push({ n, id, sitio });
    if (puesto !== null) colocados++;
    if (puesto !== null || !mueve) return;
    quietos.push({ n, id, nota: `${id}: ya está ${sitio.como === 'in' ? 'dentro de' : sitio.como === 'after' ? 'detrás de' : 'delante de'} ${sitio.ref}` });
  }

  /** Por qué no vale un nodo, o null. */
  const motivo = (nodo: UINode): string | null => {
    try {
      nodoDe(leerLinea(aLang([nodo], tabla)), catalogo, tabla, { avisos: [] });
      return null;
    } catch (error) {
      if (error instanceof ErrorDeLinea) return error.motivo;
      throw error;
    }
  };

  const hijosEscritos = (nodo: UINode, linea: Linea, n: number) => {
    for (const h of linea.hijos) descolgar(h, n, nodo.id);
    ponerHijos(nodo, linea.operador === '+>' ? [...hijosDe(nodo).filter((h) => !linea.hijos.includes(h)), ...linea.hijos]
      : [...linea.hijos], n, true);
  };

  function cambiarNodo(id: string, escrito: string, n: number): void {
    const pieza = piezas.get(id);
    if (pieza === undefined) {
      throw new ErrorDeLinea(`${id} no está en la pantalla. Si es nuevo, escribe su línea entera, con su componente y su sitio.`, id);
    }
    const { nodo } = pieza;
    const ficha = tabla.get(nodo.component);
    if (ficha === undefined) throw new ErrorDeLinea(`${nodo.component} no está en el catálogo.`, id);
    // `card > a,b after=x`: el sitio puede ir detrás de la lista.
    const { texto, sitio } = sacarSitio(escrito, propiasDe(nodo.component, catalogo));
    if (!texto && !sitio) throw new ErrorDeLinea(`${id}: la línea no dice qué cambia.`, id);
    const sinEventos: string[] = [];
    let resto = texto;
    for (const m of [...tapado(texto).matchAll(/(^|\s)@([A-Za-z_]\w*)=null(?=\s|$)/g)].reverse()) {
      sinEventos.push(m[2]);
      resto = resto.slice(0, m.index!) + resto.slice(m.index! + m[0].length);
    }
    const linea = leerLinea(`${id} ${nodo.component} ${resto}`);
    if (linea.sobrante !== null) throw new ErrorDeLinea(`Esperaba clave=valor en «${resto.slice(0, 30)}».`, id);
    const cambios: Record<string, any> = {};
    if (linea.hay_posicional) {
      if (ficha.posicional === null) throw new ErrorDeLinea(`${nodo.component} no tiene texto posicional; nombra la prop.`, id);
      const duda = ampliado ? cifraPorNombre(nodo, ficha.posicional, linea) : null;
      if (duda !== null) throw new ErrorDeLinea(duda, id);
      setKey(cambios, ficha.posicional, linea.posicional);
    }
    const escritas = condicionLeida(linea.props, ficha);
    for (const k of Object.keys(escritas)) setKey(cambios, k, escritas[k]);
    const props: Record<string, any> = { ...nodo.props };
    const antes = nodo.props ?? {};
    const valia = motivo(nodo) === null;
    // Las consultas de una pieza comparten su llamada: las que cambian en la misma línea se prueban juntas.
    const consultas = catalogo.queryProps(nodo.component).filter((k) => hasKey(cambios, k));
    const juntas: Record<string, any> = { ...antes };
    for (const k of consultas) {
      if (cambios[k] === null) delete juntas[k];
      else setKey(juntas, k, cambios[k]);
    }
    for (const [k, v] of Object.entries(cambios)) {
      if (v === null ? !hasKey(props, k) : pyEq(props[k] ?? null, v)) {
        avisar(`${id}: ${k === 'si' ? ficha.condicion : k} ya estaba así.`);
        continue;
      }
      if (v === null) {
        delete props[k];
        continue;
      }
      if (valia && hasKey(antes, k)) {
        const error = motivo({ ...nodo, props: { ...(consultas.includes(k) ? juntas : antes), [k]: v } });
        if (error !== null && !repetido) throw new ErrorDeLinea(error, id);
        if (error !== null) {
          avisar(`${id}: ${k}=${dumps(v, { ensureAscii: false }).slice(0, 80)} no vale en ${nodo.component}; se queda como estaba.`);
          continue;
        }
      }
      setKey(props, k, v);
    }
    if (Object.keys(props).length) nodo.props = props;
    else delete nodo.props;
    if (sinEventos.length || Object.keys(linea.eventos).length) {
      const eventos: Record<string, any> = { ...nodo.events, ...linea.eventos };
      for (const evento of sinEventos) delete eventos[evento];
      if (Object.keys(eventos).length) nodo.events = eventos;
      else delete nodo.events;
    }
    if (texto) {
      pieza.cabeza = pieza.literal = null;
      tocar(id, n);
    }
    if (linea.hijos.length || linea.lista_vacia) hijosEscritos(nodo, linea, n);
    if (sitio) situar(id, sitio, n, !texto);
  }

  function escribirEntera(linea: Extract<LineaDeCambio, { tipo: 'entera' }>, n: number, padre: string | null): void {
    const { texto, sitio } = conSitio(linea, catalogo);
    const leida = leerLinea(texto);
    const { ident: id } = leida;
    const ficha = tabla.get(leida.componente ?? '');
    const antes = piezas.get(id)?.nodo;
    const nodo: UINode = { id, component: leida.componente! };
    const props: Record<string, any> = {};
    if (leida.hay_posicional && ficha?.posicional) setKey(props, ficha.posicional, leida.posicional);
    const escritas = condicionLeida(leida.props, ficha);
    for (const k of Object.keys(escritas)) setKey(props, k, escritas[k]);
    if (Object.keys(props).length) nodo.props = props;
    if (Object.keys(leida.eventos).length) nodo.events = leida.eventos;
    if (hijosDe(antes).length) nodo.children = [...hijosDe(antes)];
    const corte = leida.operador ? texto.lastIndexOf(leida.operador) : leida.lista_vacia ? texto.lastIndexOf('>') : texto.length;
    const pieza: Pieza = { nodo, cabeza: strip(texto.slice(0, corte)), literal: null };
    piezas.set(id, pieza);
    if (leida.operador || leida.lista_vacia) hijosEscritos(nodo, leida, n);
    if (leida.operador || !hijosDe(nodo).length) pieza.literal = texto;
    tocar(id, n);
    if (sitio) situar(id, sitio, n, false);
    else if (antes === undefined && padre !== null) porSangria.push({ n, id, padre });
  }

  function cambiarFila(linea: Extract<LineaDeCambio, { tipo: 'fila' }>, n: number): void {
    const { id } = linea;
    const pieza = piezas.get(id);
    if (pieza === undefined) throw new ErrorDeLinea(`${id} no está en la pantalla.`, id);
    const { nodo } = pieza;
    const datos = filasDe(nodo);
    const filas = [...datos.filas];
    const guardar = () => {
      nodo.props = { ...nodo.props, [datos.prop]: filas };
      pieza.cabeza = pieza.literal = null;
      tocar(id, n);
    };
    if (linea.quitar) {
      if (linea.fila === null) throw new ErrorDeLinea('Di qué fila se quita: id["fila"] remove.', id);
      filas.splice(filas.indexOf(buscarFila(id, datos, linea.fila)), 1);
      guardar();
      return;
    }
    const claves = datos.columnas.map((c) => c.key);
    const { texto, sitio } = linea.resto.startsWith('{') ? { texto: linea.resto, sitio: null } : sacarSitio(linea.resto, claves);
    if (sitio?.como === 'in') throw new ErrorDeLinea('El sitio de una fila se dice con after="fila" o before="fila".', id);
    const { valores, texto: leida } = celdas(texto);
    if (leida?.hay_posicional) {
      const clave = { List: 'title', Select: 'label' }[nodo.component];
      if (!clave) throw new ErrorDeLinea(`Nombra la columna: ${claves.join(', ')}.`, id);
      if (!hasKey(valores, clave)) setKey(valores, clave, leida.posicional);
    }
    const nuevas: Record<string, any> = {};
    const escritas = new Map<string, string>();
    for (const k of Object.keys(valores)) {
      const columna = claves.includes(k) ? k : (datos.columnas.find((c) => igualada(c.key) === igualada(k))
        ?? datos.columnas.find((c) => c.label !== undefined && igualada(c.label).replace(/\s+/g, '_') === igualada(k)))?.key;
      if (columna === undefined && datos.cerradas && !datos.filas.some((f) => hasKey(f, k)) && k !== 'id') {
        throw new ErrorDeLinea(`${id} no tiene la columna ${k} (tiene ${claves.join(', ')}).`, id);
      }
      setKey(nuevas, columna ?? k, valores[k]);
      escritas.set(columna ?? k, k);
    }
    const tipada = (k: string, fila: any) => comoLaColumna(nuevas[k],
      hasKey(fila, k) && fila[k] !== null ? fila[k] : datos.filas.find((f) => hasKey(f, k) && f[k] !== null)?.[k], escritas.get(k)!, texto);
    let fila: any;
    if (linea.fila === null) {
      fila = {};
      const orden = [...claves.filter((k) => hasKey(nuevas, k)), ...Object.keys(nuevas).filter((k) => !claves.includes(k))];
      for (const k of orden) if (nuevas[k] !== null) setKey(fila, k, tipada(k, {}));
      if (!Object.keys(fila).length) throw new ErrorDeLinea(`${id}[+]: faltan los valores de la fila (${claves.join(', ')}).`, id);
      if (nodo.component === 'List' && !hasKey(fila, 'id')) {
        let k = filas.length + 1;
        while (filas.some((f) => f.id === `n${k}`)) k++;
        fila = { id: `n${k}`, ...fila };
      }
      if (nodo.component === 'Select' && !hasKey(fila, 'value')) fila = { value: String(fila.label ?? ''), ...fila };
      if (!sitio) filas.push(fila);
    } else {
      const vieja = buscarFila(id, datos, linea.fila);
      if (!Object.keys(nuevas).length && !sitio) {
        throw new ErrorDeLinea(`${id}["${linea.fila}"]: la línea no dice qué cambia. Para quitar la fila, ${id}["${linea.fila}"] remove.`, id);
      }
      fila = { ...vieja };
      for (const k of Object.keys(nuevas)) {
        if (nuevas[k] === null) delete fila[k];
        else setKey(fila, k, tipada(k, vieja));
      }
      if (Object.keys(nuevas).length && pyEq(fila, vieja)) avisar(`${id}["${linea.fila}"]: ya estaba así.`);
      filas[filas.indexOf(vieja)] = fila;
    }
    if (sitio) {
      const ref = buscarFila(id, datos, sitio.ref);
      const i = filas.indexOf(fila);
      if (i >= 0) filas.splice(i, 1);
      const j = filas.indexOf(ref);
      if (j < 0) throw new ErrorDeLinea(`${id}["${sitio.ref}"]: una fila no puede ir junto a sí misma.`, id);
      filas.splice(sitio.como === 'before' ? j : detrasDe(`fila ${id} ${sitio.ref}`, filas, j, fila), 0, fila);
    }
    guardar();
  }

  const intentar = (n: number, id: string | null, hacer: () => void) => {
    try {
      hacer();
    } catch (error) {
      if (!(error instanceof ErrorDeLinea)) throw error;
      diagnosticos.push({ line: n, id: error.ident ?? id, message: error.motivo });
    }
  };

  for (const [k, raw] of lineas.entries()) {
    const n = k + 1;
    if (!strip(raw)) continue;
    const linea = clasificar(raw, conocido);
    const nivel = sangria(raw);
    while (niveles.length && niveles[niveles.length - 1][0] >= nivel) niveles.pop();
    const padre = niveles.length ? niveles[niveles.length - 1][1] : null;
    if (linea === null) {
      const varias = strip(raw).startsWith('-') ? strip(raw).split(',').map((b) => normalizarId(strip(strip(b).replace(/^-/, '')))) : [];
      if (varias.length > 1 && varias.every((id) => id !== null)) for (const id of varias) bajas.set(id!, n);
      else if (looksLikeProse(raw, tabla)) avisar(`Línea ${n}: se descarta texto dentro del bloque.`);
      else intentar(n, normalizarId(splitWs(raw)[0]), () => { leerLinea(raw); throw new ErrorDeLinea('No entiendo la línea.'); });
      continue;
    }
    if (linea.tipo === 'nodo' || linea.tipo === 'entera') {
      niveles.push([nivel, linea.id]);
      if (bajas.delete(linea.id)) avisar(`${linea.id}: se borra y se vuelve a escribir; se queda.`);
    }
    intentar(n, linea.id, () => {
      if (linea.tipo === 'undo') throw new ErrorDeLinea('undo sólo vale en la primera línea del bloque.');
      if (linea.tipo === 'baja') bajas.set(linea.id, n);
      if (linea.tipo === 'fila') cambiarFila(linea, n);
      if (linea.tipo === 'nodo') cambiarNodo(linea.id, linea.resto, n);
      if (linea.tipo === 'entera') escribirEntera(linea, n, padre);
    });
  }
  for (let quedan = -1; pendientes.length && pendientes.length !== quedan;) {
    quedan = pendientes.length;
    for (const { n, id, sitio } of pendientes.splice(0)) {
      intentar(n, id, () => {
        if (colocar(id, sitio, n) === false) pendientes.push({ n, id, sitio });
      });
    }
  }
  for (const { n, id, sitio } of pendientes) diagnosticos.push({ line: n, id, message: `${sitio.ref} no tiene sitio en la pantalla.` });
  for (const { n, id, padre } of porSangria) if (!padreDe(id)) intentar(n, id, () => { colocar(id, { como: 'in', ref: padre }, n); });
  // Un movimiento que no mueve nada suele ser la mitad de otro. Si el bloque ya colocó algo, ése era el cambio.
  for (const { n, id, nota } of quietos) {
    if (repetido || colocados) avisar(`${nota}.`);
    else diagnosticos.push({ line: n, id, message: `${nota}; si hay que cambiar el orden, mueve la otra pieza.` });
  }
  // Las bajas, al final: `nuevo … after=viejo` y `-viejo` es una sustitución, en el orden que sea.
  for (const [id, n] of bajas) {
    if (id === 'root') diagnosticos.push({ line: n, id, message: 'root no se borra.' });
    else if (!piezas.has(id)) avisar(`${id}: no está en la pantalla; la baja de la línea ${n} no hace nada.`);
    else {
      descolgar(id, n);
      lineaDe.set(id, n);
    }
  }

  const malas = new Set(diagnosticos.map((d) => d.line));
  const salida: string[] = [];
  const ids: string[] = [];
  for (const id of tocados) {
    const { nodo, cabeza, literal } = piezas.get(id)!;
    if (!dentroDe(id, 'root')) {
      const n = lineaDe.get(id) ?? null;
      if (!nodos.has(id) && !bajas.has(id) && !malas.has(n)) {
        diagnosticos.push({ line: n, id, message: `${id} no tiene sitio: añade a su línea after=, before= o in= con un nodo de la pantalla.` });
      }
      continue;
    }
    const hijos = hijosDe(nodo);
    let escrita = literal;
    if (escrita === null) {
      const sin = cabeza ?? aLang([{ ...nodo, children: [] }], tabla);
      escrita = sin + (hijos.length ? ' > ' + hijos.join(',') : hijosDe(nodos.get(id)).length ? ' >' : '');
    }
    salida.push(escrita);
    ids.push(id);
  }
  diagnosticos.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  return { texto: salida.join('\n'), ids, lineaDe, avisos, diagnosticos };
}

// -- la corrección --------------------------------------------------------------------------------------------------------
/** Lo que se pide cuando fallan líneas de un cambio parcial, y cómo entra la respuesta en el bloque. */
export function correccionParcial(lineas: string[], diagnosticos: Diagnostic[], conocido: Conocidos, unir: (texto: string) => string[]) {
  const idDe = (raw: string) => clasificar(raw, conocido)?.id ?? normalizarId(splitWs(raw)[0]?.replace(/^[-~]+/, '') ?? '');
  const errores = new Map<number, string[]>();
  const sueltos: string[] = [];
  for (const { line, id, message } of diagnosticos) {
    const n = line ?? lineas.findIndex((raw) => idDe(raw) === id) + 1;
    if (n) errores.set(n, [...(errores.get(n) ?? []), message]);
    else sueltos.push(`- ${id ? `${id}: ` : ''}${message}`);
  }
  const pedidas = [...errores].sort(([a], [b]) => a - b);
  return {
    request: !diagnosticos.length ? '' : 'These lines of the change could not be applied. Return only these lines, corrected, in the same '
      + 'form. The rest of the change is kept: do not write it again.\n'
      + [...pedidas.map(([n, motivos]) => `- ${strip(lineas[n - 1] ?? '')}\n  ${motivos.join(' ')}`), ...sueltos].join('\n'),
    completar(respuesta: string): string {
      const buenas = lineas.map((raw, k) => (errores.has(k + 1) ? null : raw));
      const dadas = new Set(buenas.filter((raw) => raw !== null).map((raw) => strip(raw!)));
      const nuevas = unir(respuesta).filter((raw) => !dadas.has(strip(raw)) && clasificar(raw, conocido) !== null);
      const corregidas = new Map<string | null, Array<LineaDeCambio['tipo']>>();
      for (const raw of nuevas) corregidas.set(idDe(raw), [...(corregidas.get(idDe(raw)) ?? []), clasificar(raw, conocido)!.tipo]);
      // Una línea que la respuesta no toca se queda como estaba. La de un nodo nuevo también si sólo llega su sitio.
      const siguen = pedidas.map(([n]) => lineas[n - 1]).filter((raw) => {
        const id = idDe(raw);
        if (id === null) return !nuevas.length;
        const tipo = corregidas.get(id)?.shift();
        return tipo === undefined || (tipo === 'nodo' && clasificar(raw, conocido)?.tipo === 'entera');
      });
      const k = pedidas.length ? pedidas[0][0] - 1 : lineas.length;
      return [...buenas.slice(0, k), ...siguen, ...nuevas, ...buenas.slice(k)].filter((raw) => raw !== null).join('\n');
    },
  };
}
