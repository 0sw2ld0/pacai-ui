/**
 * Lector y escritor de PACAI UI Lang 1.0 según spec/ y los vectores de conformidad.
 *
 * Una línea por nodo (`id Comp ["posicional"] clave=valor … > hijo,hijo`), con el árbol en la sangría en un alta.
 * `Flujo` lee un alta por trozos y publica sólo árboles válidos que crecen; `aplicarCambio` aplica un bloque de
 * cambios entero o nada; `aLangSangria` escribe nodos en el formato y `promptSangria` explica el formato al modelo.
 *
 * Las colecciones de nodos son `Map` (el orden de inserción de un `dict` de Python, también con ids como `1`). Las
 * copias superficiales (`dict(nodo, children=…)`) y profundas (`copy.deepcopy`) están en los mismos sitios que en
 * Python: las publicaciones comparten las props con los nodos, como allí.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Diagnostic, LanguageVersion, ReaderCompatibility, UINode } from '../types.ts';
import { CANONICAL_QUERY_NOTE, nodeQueries, normalizeToolQueries, queryArgs, querySelectErrors, renameQueryReference,
  repairFormCall } from './tools.ts';
import { Ensamblador, notaDeUnion, unirLineas } from './partidas.ts';
import { ampliada, correccionParcial, entrecomillarCifras, hayParciales, parciales, resolverParciales } from './parcial.ts';
import { ORDER_KEYS, dateOf, numberOf } from '../runtime/condition.ts';
import type { LineaLogica } from './partidas.ts';
import { BASE, CON_HIJOS, Catalogo, EVENTOS, asciiDe, erroresDeSi, eventosEnAscii, plano } from './catalog.ts';
import {
  ESP, ErrorJson, cmpStr, cpSlice, deepCopy, dumps, dumpsCompacto, floatRepr, hasKey, isObj, isSpace, lstrip, pyEq, pyIn,
  pyIter, pyStr, rawDecode, reEscape, setKey, sinMarcas, sorted, splitlines, splitWs, strip, truthy,
} from './py.ts';

export const VALLA_LANG = 'pacai-ui-lang';
export const MAX_LINEAS_PROMPT = 15;

// El posicional y la línea del prompt de cada componente base.
const POSICIONAL_BASE: Record<string, string> = {
  Text: 'text', Card: 'title', Button: 'label', Input: 'label', Select: 'label', Form: 'submit_label', Code: 'code',
};
// Componentes sin título: un texto posicional es el título que el modelo quería ponerles (va encima, como Text).
const TITULO_ENCIMA = ['Table', 'List', 'Chart'];
const PROMPT_BASE: Record<string, string> = {
  Stack: 'direction=vertical|horizontal|grid gap=none|small|medium|large',
  Card: 'subtitle="…" meta="…" tags=[…] detail="…" image="https://…"',
  Text: 'style=body|title|subtitle|caption|muted',
  Table: 'columns=[{"key":…,"label":…}] rows=[…] filter={"$":"key","key":"column"} search=$key',
  List: 'items=[{"id":…,"title":…,"subtitle":…}] search=$key',
  Button: 'variant=primary|secondary|danger disabled=true',
  Form: '',
  Input: 'name=… kind=text|number|multiline|email|date placeholder="…" required=true',
  Select: 'name=… options=[{"value":…,"label":…}] multiple=true required=true',
  Chart: 'kind=bar|line|pie labels=[…] series=[{"name":…,"values":[…]}]',
  Image: 'src="https://…" alt="…"',
  Code: 'language=…',
};
// Tipos de campo que el catálogo base no tiene y que se piden como texto, con el ejemplo que se pone si falta.
const KIND_COMO_TEXTO: Record<string, string> = { time: 'HH:MM', tel: '', url: 'https://…' };

// Las expresiones de Python, con `\s` y `\w` como en Python (Unicode) y `.` sin salto de línea. La `y` hace de
// `patron.match(texto, i)`.
const ID = /[a-z][a-z0-9_]*/y;
const ID_ENTERO = /^[a-z][a-z0-9_]*$/;
// `[^\W\d_A-Z][\w]*`: \w de Python es letra (L), número (N) o _; \d es Nd.
const ID_ANCHO = /(?:(?![A-Z])[\p{L}\p{Nl}\p{No}])[\p{L}\p{N}_]*/uy;
const ID_ANCHO_ENTERO = /^(?:(?![A-Z])[\p{L}\p{Nl}\p{No}])[\p{L}\p{N}_]*$/u;
const COMP = /[A-Z][A-Za-z0-9]*/y;
const SIN_COMPONENTE = new RegExp(
  `^([a-z][a-z0-9_]*)[${ESP}]+("(?:[^"\\\\]|\\\\[^\\n])*")(?:[${ESP}]+([A-Z][A-Za-z0-9]*))?([^\\n]*)$`, 'u');
const CLAVE = /(@?)([A-Za-z_][A-Za-z0-9_]*)=/y;
const ENLACE = /\$([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?)/y;
const PALABRA = new RegExp(`[^${ESP}"{}\\[\\]>,=]+`, 'uy');
const ROOT_LINEA = new RegExp(`^root(?:[${ESP}]|$)`, 'u');
// Una opción que quiere decir «todas»; `\b` de Python (Unicode) como «no sigue un carácter de palabra».
const OPCION_TODAS = /^(?:all|any|every|tod[oa]s?|cualquiera?)(?![\p{L}\p{N}_])/iu;

function emparejar(re: RegExp, texto: string, i: number): RegExpExecArray | null {
  re.lastIndex = i;
  return re.exec(texto);
}

function fin(m: RegExpExecArray): number {
  return m.index + m[0].length;
}

function tiene(o: any, k: string): boolean {
  return hasKey(o, k);
}

function hijosDe(nodo: any): string[] {
  return (nodo && Array.isArray(nodo.children)) ? nodo.children : [];
}

/** `nodo.get('children', [])` de Python: la lista de hijos si la clave está (aunque no sea una lista válida). */
function conHijos(nodo: any, hijos: string[]): UINode {
  return { ...nodo, children: hijos };
}

// -- catálogo ------------------------------------------------------------------------------------------------
/** Lo que el formato necesita saber de un componente. */
export interface Ficha {
  componente: string;
  posicional: string | null;
  hereda: Record<string, string>;
  hijos: boolean;
  eventos: string[];
  resumen: string;
  /** Cómo se escribe su condición: `if` (1.5) o `si` (hasta la 1.4, o si el componente tiene una prop suya llamada `if`). */
  condicion: 'if' | 'si';
  /** 1.5: los operadores de la condición, en inglés. */
  ingles: boolean;
}

/** Los operadores de una condición: como los escribe el modelo desde la 1.5 → como los guarda el nodo. */
const OPERADORES: Record<string, string> = { is: 'es', not: 'no', gt: 'mayor', lt: 'menor', gte: 'desde', lte: 'hasta' };
const EN_INGLES = Object.fromEntries(Object.entries(OPERADORES).map(([en, es]) => [es, en]));

/** Las claves de un objeto con otro nombre, en su orden. Una que ya está con el nombre nuevo se queda como está. */
function renombrar(objeto: Record<string, any>, nombres: Record<string, string>): Record<string, any> {
  const salida: Record<string, any> = {};
  for (const k of Object.keys(objeto)) setKey(salida, tiene(nombres, k) && !tiene(objeto, nombres[k]) ? nombres[k] : k, objeto[k]);
  return salida;
}

/** Las props de una línea con su condición como la guarda el nodo: `if={"$":"k","is":"v"}` es `si={"$":"k","es":"v"}`. */
export function condicionLeida(props: Record<string, any>, ficha: Ficha | undefined): Record<string, any> {
  if (!ficha?.ingles || (!tiene(props, 'si') && !(ficha.condicion === 'if' && tiene(props, 'if')))) return props;
  const salida = ficha.condicion === 'if' ? renombrar(props, { if: 'si' }) : { ...props };
  if (isObj(salida.si)) salida.si = renombrar(salida.si, OPERADORES);
  return salida;
}

/** Lo contrario de `condicionLeida`: la condición como la lee el modelo. */
function condicionEscrita(props: Record<string, any>, ficha: Ficha): Record<string, any> {
  if (!ficha.ingles || !tiene(props, 'si')) return props;
  return renombrar({ ...props, si: isObj(props.si) ? renombrar(props.si, EN_INGLES) : props.si }, { si: ficha.condicion });
}

/** `fichas`: las fichas de los componentes del catálogo. */
export function fichas(catalogo: Catalogo): Map<string, Ficha> {
  const salida = new Map<string, Ficha>();
  const ingles = !catalogo.soloEs;
  if (catalogo.base) {
    for (const nombre of BASE) {
      salida.set(nombre, { componente: nombre, posicional: POSICIONAL_BASE[nombre] ?? null, hereda: {},
        hijos: CON_HIJOS.has(nombre), eventos: [...(EVENTOS[nombre] ?? [])], resumen: PROMPT_BASE[nombre],
        condicion: ingles ? 'if' : 'si', ingles });
    }
  }
  for (const nombre of Object.keys(catalogo.propios)) {
    const spec = catalogo.propios[nombre] ?? {};
    const hereda: Record<string, string> = isObj(spec.inherit) ? spec.inherit : {};
    const posicional = typeof spec.positional === 'string' ? spec.positional : null;
    const condicion = ingles && !tiene(spec.props?.properties, 'if') ? 'if' : 'si';
    salida.set(nombre, { componente: nombre, posicional, hereda: { ...hereda }, hijos: truthy(spec.children),
      eventos: Array.from(pyIter(spec.events ?? [])), resumen: resumenDe(spec, posicional, hereda, condicion, ingles), condicion, ingles });
  }
  return salida;
}

/** La línea del prompt de un componente propio, sacada de su esquema. */
function resumenDe(spec: any, posicional: string | null, hereda: Record<string, string>, condicion: string, ingles: boolean): string {
  const partes: string[] = [];
  const propiedades = (truthy(spec.props) ? spec.props : {}).properties;
  const props: Record<string, any> = truthy(propiedades) ? propiedades : {};
  for (const prop of Object.keys(props)) {
    const esquema = props[prop];
    if (prop === posicional || tiene(hereda, prop)) continue;
    // Un esquema propio puede declarar `si`: en el manual sale como la escribe el modelo.
    const clave = prop === 'si' ? condicion : prop;
    const llamada = (k: string) => dumps(prop === 'si' && ingles && tiene(EN_INGLES, k) ? EN_INGLES[k] : k);
    if (Array.isArray(esquema?.enum)) {
      partes.push(clave + '=' + esquema.enum.map(pyStr).join('|'));
    } else if (esquema?.type === 'object' && isObj(esquema.properties)) {
      // Una pista que ya es JSON válido: el modelo la copia tal cual.
      const interior: string[] = [];
      for (const k of Object.keys(esquema.properties)) {
        const v = esquema.properties[k];
        if (tiene(v, 'const')) interior.push(llamada(k) + ':' + dumps(v.const, { ensureAscii: false }));
        else if (Array.isArray(v?.enum)) interior.push(llamada(k) + ':"' + v.enum.map(pyStr).join('|') + '"');
        else if (v?.type === 'array') interior.push(llamada(k) + ':[…]');
        else interior.push(llamada(k) + ':…');
      }
      partes.push(clave + '={' + interior.join(',') + '}');
    } else if (esquema?.type === 'boolean') {
      partes.push(clave + '=true');
    } else {
      partes.push(clave + '=…');
    }
  }
  return partes.join(' ');
}

// -- una línea -----------------------------------------------------------------------------------------------
export class ErrorDeLinea extends Error {
  constructor(public motivo: string, public ident: string | null = null) {
    super(motivo);
  }
}

export interface Linea {
  tipo: 'alta' | 'cambio' | 'baja';
  ident: string;
  componente: string | null;
  sobrante: string | null;                      // una palabra con mayúscula antes del componente (`riesgo Tabla Table`)
  posicional: any;
  hay_posicional: boolean;
  props: Record<string, any>;
  eventos: Record<string, any>;
  operador: string | null;                      // null | '>' | '+>'
  lista_vacia: boolean;                         // acaba en `>` sin nada detrás: sin hijos, dicho a propósito
  hijos: string[];
  escritos: Map<string, string>;                // id normalizado → como lo escribió el modelo
  flotantes: Set<string>;                       // props cuyo valor era un `float` de Python (`7.0`), para escribirlo igual
}

function nuevaLinea(tipo: Linea['tipo'], ident: string): Linea {
  return { tipo, ident, componente: null, sobrante: null, posicional: null, hay_posicional: false, props: {}, eventos: {},
    operador: null, lista_vacia: false, hijos: [], escritos: new Map(), flotantes: new Set() };
}

/** El valor que empieza en `texto[i]`, dónde acaba y si es un `float` de Python. */
function valor(texto: string, i: number): [any, number, boolean] {
  if (texto.startsWith('$', i)) {
    const m = emparejar(ENLACE, texto, i);
    if (!m) throw new ErrorDeLinea('Un enlace es $clave (letras, cifras y _).');
    return [{ $: m[1] }, fin(m), false];
  }
  const c = texto[i];
  // `isdigit` de Python también es cierto con cifras no ASCII, pero el JSON no las lee y se acaba en PALABRA igual.
  if ('"{['.includes(c) || c === '-' || /^\p{Nd}$/u.test(c) || texto.startsWith('true', i) || texto.startsWith('false', i)
    || texto.startsWith('null', i)) {
    let v: any = null;
    let f = -1;
    let flotante = false;
    try {
      ({ valor: v, fin: f, flotante } = rawDecode(texto, i));
    } catch (exc) {
      if (!(exc instanceof ErrorJson)) throw exc;
    }
    if (f !== -1 && (f === texto.length || isSpace(texto[f]))) return [v, f, flotante];
    if ('"{['.includes(c)) throw new ErrorDeLinea('JSON mal cerrado en «' + cpSlice(texto, i, 40) + '».');
  }
  const m = emparejar(PALABRA, texto, i);
  if (!m) throw new ErrorDeLinea('No entiendo «' + cpSlice(texto, i, 30) + '».');
  return [m[0], fin(m), false];
}

/** `previsión_panel` → `prevision_panel`, `serviceTable` → `servicetable`; null si no queda un id válido. */
export function normalizarId(texto: string): string | null {
  if (ID_ENTERO.test(texto)) return texto;
  if (!ID_ANCHO_ENTERO.test(texto)) return null;
  const sinTildes = sinMarcas(texto, 'NFD').toLowerCase();
  return ID_ENTERO.test(sinTildes) ? sinTildes : null;
}

function leerId(texto: string, salida: Linea): string | null {
  const ident = normalizarId(texto);
  if (ident !== null && ident !== texto) salida.escritos.set(ident, texto);
  return ident;
}

/** Los ids que se normalizaron en un bloque: dos formas distintas que dan el mismo id no se juntan nunca. */
export class Alias {
  formas = new Map<string, string>();

  constructor(existentes: Iterable<string> = []) {
    for (const i of existentes) this.formas.set(i, i);
  }

  /** `nueva`: se llama con cada id que no estaba, para poder quitarlo. */
  comprobar(linea: Linea, nueva?: (ident: string) => void): string[] {
    const notas: string[] = [];
    for (const ident of [linea.ident, ...linea.hijos]) {
      const forma = linea.escritos.get(ident) ?? ident;
      if (!this.formas.has(ident)) {
        this.formas.set(ident, forma);
        nueva?.(ident);
      }
      const antes = this.formas.get(ident)!;
      if (antes !== forma) {
        throw new ErrorDeLinea(`«${antes}» y «${forma}» son ids distintos que sólo cambian en tildes o mayúsculas; `
          + 'los ids van en a-z, 0-9 y _.', linea.ident);
      }
      if (linea.escritos.has(ident) && !notas.includes(`${forma} → ${ident}`)) notas.push(`${forma} → ${ident}`);
    }
    return notas;
  }
}

/** `leer_linea`: una línea de PACAI UI Lang, sin mirar el catálogo. `ErrorDeLinea` si no sigue la gramática. */
export function leerLinea(linea: string): Linea {
  const texto = strip(linea);
  let salida: Linea;
  let i: number;
  if (texto.startsWith('-')) {
    const crudo = strip(texto.slice(1));          // `- fuente` también: el espacio no cambia lo que pide
    salida = nuevaLinea('baja', crudo);
    const ident = leerId(crudo, salida);
    if (ident === null) throw new ErrorDeLinea('Una baja es -id, sin nada más.');
    salida.ident = ident;
    return salida;
  }
  if (texto.startsWith('~')) {
    const m = emparejar(ID, texto, 1);
    if (!m) throw new ErrorDeLinea('Un cambio empieza por ~id.');
    salida = nuevaLinea('cambio', m[0]);
    i = fin(m);
  } else {
    const m = emparejar(ID_ANCHO, texto, 0);
    salida = nuevaLinea('alta', '');
    const ident = m ? leerId(m[0], salida) : null;
    if (ident === null || (fin(m!) < texto.length && !isSpace(texto[fin(m!)]))) {
      throw new ErrorDeLinea('Una línea empieza por un id [a-z][a-z0-9_]*.');
    }
    salida.ident = ident;
    let j = fin(m!);
    while (j < texto.length && isSpace(texto[j])) j++;
    const c = j > fin(m!) ? emparejar(COMP, texto, j) : null;
    if (!c || (fin(c) < texto.length && !isSpace(texto[fin(c)]))) {
      throw new ErrorDeLinea('Falta el componente después del id.', salida.ident);
    }
    salida.componente = c[0];
    i = fin(c);
    // `riesgo Tabla Table …`: el nombre traducido delante del de verdad. Lo decide `nodoDe`, que mira el catálogo.
    let k = i;
    while (k < texto.length && isSpace(texto[k])) k++;
    const otro = k > i ? emparejar(COMP, texto, k) : null;
    if (otro && (fin(otro) === texto.length || isSpace(texto[fin(otro)]))) {
      salida.sobrante = salida.componente;
      salida.componente = otro[0];
      i = fin(otro);
    }
  }
  let primero = true;
  try {
    while (i < texto.length) {
      if (isSpace(texto[i])) {
        i++;
        continue;
      }
      if (texto.startsWith('+>', i) || texto.startsWith('>', i)) {
        salida.operador = texto[i] === '+' ? '+>' : '>';
        const resto = strip(texto.slice(i + salida.operador.length));
        if (!resto && salida.operador === '>') {
          salida.operador = null;               // `>` sin nada detrás: sin hijos, como si no estuviera
          salida.lista_vacia = true;
          break;
        }
        const hijos = resto ? resto.split(',').map((h) => leerId(strip(h), salida)) : [];
        if (!hijos.length || hijos.some((h) => h === null)) {
          throw new ErrorDeLinea('Los hijos van como id,id tras ' + salida.operador + ', al final de la línea.');
        }
        if (new Set(hijos).size !== hijos.length) throw new ErrorDeLinea('Un hijo repetido en la lista.');
        salida.hijos = hijos as string[];
        break;
      }
      if (texto[i] === '"' || (texto[i] === '$' && primero && !emparejar(CLAVE, texto, i))) {
        if (!primero) throw new ErrorDeLinea('Un texto suelto sólo va justo después del componente.');
        [salida.posicional, i] = valor(texto, i);  // un texto o un enlace $clave
        salida.hay_posicional = true;
        primero = false;
        continue;
      }
      const m = emparejar(CLAVE, texto, i);
      if (!m) throw new ErrorDeLinea('Esperaba clave=valor en «' + cpSlice(texto, i, 30) + '».');
      if (fin(m) >= texto.length || isSpace(texto[fin(m)])) throw new ErrorDeLinea(m[2] + '= sin valor.');
      const [v, j, flotante] = valor(texto, fin(m));
      i = j;
      const destino = m[1] ? salida.eventos : salida.props;
      if (tiene(destino, m[2])) throw new ErrorDeLinea(m[2] + ' repetida.');
      if (m[1] && !(isObj(v) || Array.isArray(v))) throw new ErrorDeLinea('@' + m[2] + ' lleva acciones en JSON: {"send":"…"}.');
      setKey(destino, m[2], v);
      if (!m[1] && flotante) salida.flotantes.add(m[2]);
      primero = false;
    }
  } catch (exc) {
    if (exc instanceof ErrorDeLinea) exc.ident = salida.ident;
    throw exc;
  }
  return salida;
}

/** `filter` y `search` de Table y List como los admite el esquema; lo que no se puede leer se quita con una nota. */
function filtroQueVale(ident: string, componente: string, props: Record<string, any>, notas: string[] | null): void {
  const quitar = (prop: string, motivo: string) => {
    delete props[prop];
    const nota = `${ident}: ${prop} ignorado, ${motivo}.`;
    if (notas !== null && !notas.includes(nota)) notas.push(nota);
  };
  if (tiene(props, 'filter')) {
    const filtro = props.filter;
    const columnas: any[] = [];
    for (const c of pyIter(truthy(props.columns) ? props.columns : [])) if (isObj(c)) columnas.push(c.key ?? null);
    if (componente !== 'Table') {
      quitar('filter', 'sólo una Table filtra por columna; List admite search');
    } else if (!(isObj(filtro) && typeof filtro.$ === 'string' && typeof filtro.key === 'string'
      && Object.keys(filtro).length === 2)) {
      quitar('filter', 'se escribe filter={"$":"clave","key":"columna"}');
    } else if (!pyIn(filtro.key, columnas)) {
      quitar('filter', `${filtro.key} no es una columna`);
    } else {
      filtro.$ = asciiDe(filtro.$);
    }
  }
  if (tiene(props, 'search')) {
    const busca = props.search;
    if (!(isObj(busca) && Object.keys(busca).length === 1 && typeof busca.$ === 'string')) {
      quitar('search', 'se escribe search=$clave, la de un Input');
    } else {
      busca.$ = asciiDe(busca.$);
    }
  }
}

function filaDe(f: any, clave: any): any {
  return isObj(f) && typeof clave === 'string' && tiene(f, clave) ? f[clave] : null;
}

/** `filtros_que_casan`: lo que hace que el filtro de una Table esconda filas sin querer, arreglado en la pantalla
 * entera. Devuelve las notas; cambia los nodos en su sitio. */
export function filtrosQueCasan(nodos: Map<string, any>, version: LanguageVersion = '1.0', condiciones = false): string[] {
  const notas: string[] = [];
  const padres = new Map<string, string>();
  for (const n of nodos.values()) for (const h of pyIter(truthy(n.children) ? n.children : [])) padres.set(h, n.id);

  const enForm = (ident: string): boolean => {
    const vistos = new Set<string>();
    while (padres.has(ident) && !vistos.has(ident)) {
      vistos.add(ident);
      ident = padres.get(ident)!;
      if ((nodos.get(ident) ?? {}).component === 'Form') return true;
    }
    return false;
  };

  for (const tabla of nodos.values()) {
    const props = truthy(tabla.props) ? tabla.props : {};
    const filtro = props.filter;
    if (tabla.component !== 'Table' || !isObj(filtro) || typeof filtro.$ !== 'string') continue;
    let clave: string = filtro.$;
    const campos = [...nodos.values()].filter((n) => (n.component === 'Select' || n.component === 'Input')
      && pyEq((truthy(n.props) ? n.props : {}).name, clave));
    const selects = campos.filter((n) => n.component === 'Select' && !enForm(n.id));
    if (campos.length > 1 && selects.length === 1 && campos.some((n) => enForm(n.id))) {
      const nuevo = clave + '_filtro';
      selects[0].props.name = nuevo;
      for (const otra of nodos.values()) {
        if (version === '1.1') renameQueryReference(otra, clave, nuevo);
        for (const prop of ['filter', 'search']) {
          const enlace = (truthy(otra.props) ? otra.props : {})[prop];
          if (isObj(enlace) && pyEq(enlace.$, clave)) enlace.$ = nuevo;
        }
        const si = condiciones && truthy(otra.props) ? otra.props.si : null;
        if (isObj(si) && pyEq(si.$, clave) && (tiene(si, 'es') || tiene(si, 'no'))) si.$ = nuevo;   // sólo un Select los guarda
      }
      notas.push(`${selects[0].id}: name=${clave} también es un campo de un Form; el filtro pasa a ${nuevo}.`);
      clave = nuevo;
    }
    const filas = props.rows;
    if (!Array.isArray(filas) || selects.length !== 1) continue;
    const exactos = new Map<string, any>();
    for (const f of filas) {
      const v = filaDe(f, filtro.key);
      if (typeof v === 'string' && plano(v) && !exactos.has(plano(v))) exactos.set(plano(v), v);
    }
    const valores = new Set(filas.filter(isObj).map((f) => plano(filaDe(f, filtro.key))));
    for (const opcion of pyIter(truthy(selects[0].props.options) ? selects[0].props.options : [])) {
      if (!isObj(opcion)) continue;
      const o: any = opcion;
      if (pyIn(o.value ?? null, exactos.values()) || plano(o.value) === '') continue;
      let igual: any;
      for (const x of [o.value, o.label]) {
        if (exactos.has(plano(x))) {
          igual = exactos.get(plano(x));
          break;
        }
      }
      if (igual !== undefined) {
        // El filtro ya la encuentra, pero quien lee la pantalla vería dos textos distintos: se escribe como en la fila.
        notas.push(`${selects[0].id}: la opción ${dumps(o.value ?? null, { ensureAscii: false })} `
          + `se escribe como en las filas, ${dumps(igual, { ensureAscii: false })}.`);
        o.value = igual;
        continue;
      }
      if (valores.has(plano(o.value))) continue;
      const texto = strip(`${truthy(o.label) ? pyStr(o.label) : ''} ${truthy(o.value) ? pyStr(o.value) : ''}`);
      if (OPCION_TODAS.test(texto)) {
        notas.push(`${selects[0].id}: la opción ${dumps(o.value ?? null, { ensureAscii: false })} `
          + '(todas) no está en las filas; pasa a valor vacío, que las deja ver todas.');
        o.value = '';
      }
    }
  }
  return notas;
}

/** El Select de una sola opción elegida que escribe cada clave (el primero, si hay varios). */
function selectsPorNombre(nodos: Map<string, any>): Map<string, any> {
  const salida = new Map<string, any>();
  for (const nodo of nodos.values()) {
    const p = truthy(nodo.props) ? nodo.props : {};
    if (nodo.component === 'Select' && typeof p.name === 'string' && !truthy(p.multiple) && !salida.has(p.name)) {
      salida.set(p.name, nodo);
    }
  }
  return salida;
}

/** 1.5: una consulta o un `si` que nombra un campo por su id pasa a nombrarlo por su `name`, si no hay otra lectura. */
function referenciasPorId(nodos: Map<string, any>, catalogo: Catalogo, tocados?: Set<string>): string[] {
  const notas: string[] = [];
  const campos = [...nodos.values()].filter((n) => n.component === 'Input' || n.component === 'Select');
  const nombres = new Set(campos.map((n) => n.props?.name));
  const cambios = new Map<string, string>(campos.flatMap((n): [string, string][] =>
    (typeof n.props?.name === 'string' && n.props.name && !nombres.has(n.id) ? [[n.id, n.props.name]] : [])));
  if (!cambios.size) return notas;
  for (const nodo of nodos.values()) {
    const { si } = nodo.props ?? {};
    const usadas = new Set(nodeQueries(nodo, catalogo.queryProps(nodo.component)).flatMap(([, q]) => [...queryArgs(q, {}).keys]));
    if (isObj(si) && typeof si.$ === 'string') usadas.add(si.$);
    for (const id of usadas) {
      const nombre = cambios.get(id);
      if (nombre === undefined) continue;
      renameQueryReference(nodo, id, nombre);
      if (isObj(si) && si.$ === id) nodo.props.si = { ...si, $: nombre };
      tocados?.add(nodo.id);
      notas.push(`${nodo.id}: ${id} es el id de un campo; se usa su nombre, ${nombre}.`);
    }
  }
  return notas;
}

function opcionesDe(select: any): any[] {
  return Array.from(pyIter(truthy(select.props.options) ? select.props.options : [])).filter(isObj);
}

/** Si un nodo guarda en su `name` algo que se pueda comparar con un límite de ese tipo. */
function seCompara(nodo: any, conNumero: boolean): boolean {
  const p = truthy(nodo.props) ? nodo.props : {};
  if (nodo.component === 'Input') return p.kind === (conNumero ? 'number' : 'date');
  return conNumero && nodo.component === 'Select' && !truthy(p.multiple) && opcionesDe(nodo).some((o) => numberOf(o.value) !== null);
}

/** `si_que_vale`: cada `si` casado con las opciones de su Select (`es` y `no`) o con su campo (en la 1.5, un Input de número o de fecha), o
 * quitado si no hay con qué compararlo. Cambia los nodos y deja en `tocados` cuáles. */
export function siQueVale(nodos: Map<string, any>, condiciones = false, tocados?: Set<string>): string[] {
  const notas: string[] = [];
  const selects = selectsPorNombre(nodos);
  const dicho = condiciones ? 'if' : 'si';
  for (const nodo of nodos.values()) {
    const props = truthy(nodo.props) ? nodo.props : {};
    const si = props.si;
    if (si === null || si === undefined) continue;
    const quitar = (motivo: string) => {
      delete props.si;
      tocados?.add(nodo.id);
      notas.push(`${nodo.id}: ${dicho} ignorado, ${motivo}.`);
    };
    if (condiciones ? erroresDeSi(si).length : !(isObj(si) && typeof si.$ === 'string' && typeof si.es === 'string')) {
      quitar(condiciones ? 'se escribe if={"$":"clave","is":"valor"}' : 'se escribe si={"$":"clave","es":"valor"}');
      continue;
    }
    const limite = condiciones ? ORDER_KEYS.map((k) => si[k]).find((x) => x !== undefined) : undefined;
    if (limite !== undefined) {
      const campos = [...nodos.values()].filter((n) => (n.component === 'Input' || n.component === 'Select')
        && (truthy(n.props) ? n.props : {}).name === si.$);
      const conNumero = typeof limite === 'number';
      if (!campos.length) quitar(`ningún campo guarda ${si.$}; se ve siempre`);
      else if (!campos.some((n) => seCompara(n, conNumero))) quitar(`${si.$} no guarda ${conNumero ? 'un número' : 'una fecha'}; se ve siempre`);
      continue;
    }
    const op = condiciones && tiene(si, 'no') ? 'no' : 'es';
    const select = selects.get(si.$);
    if (select === undefined) {
      const campo = condiciones ? [...nodos.values()].find((n) => n.component === 'Input' && n.props?.name === si.$
        && (n.props.kind === 'number' || n.props.kind === 'date')) : undefined;
      if (campo === undefined) {
        quitar(`ningún Select guarda ${si.$}; se ve siempre`);
        continue;
      }
      const conNumero = campo.props.kind === 'number';
      const valor = (conNumero ? numberOf : dateOf)(si[op]);
      if (valor === null) quitar(`${dumps(si[op], { ensureAscii: false })} no es ${conNumero ? 'un número' : 'una fecha'}, que es lo que guarda ${si.$}; se ve siempre`);
      else if (valor !== si[op]) {
        notas.push(`${nodo.id}: ${dicho} ${EN_INGLES[op]}=${dumps(si[op], { ensureAscii: false })} se lee como ${conNumero ? 'el número' : 'la fecha'} ${valor}.`);
        si[op] = valor;
        tocados?.add(nodo.id);
      }
      continue;
    }
    const opciones = opcionesDe(select);
    if (opciones.some((o) => pyEq(o.value ?? null, si[op]))) continue;
    let igual: any = null;
    buscar: for (const o of opciones) {
      for (const x of [o.value, o.label]) {
        if (plano(x) && plano(x) === plano(si[op])) {
          igual = o.value ?? null;
          break buscar;
        }
      }
    }
    if (typeof igual === 'string') {
      notas.push(`${nodo.id}: ${dicho} ${condiciones ? EN_INGLES[op] : op}="${si[op]}" se escribe como la opción, "${igual}".`);
      si[op] = igual;
      tocados?.add(nodo.id);
    } else quitar(`"${si[op]}" no es una opción de ${si.$}; se ve siempre`);
  }
  return notas;
}

/** `estado_de_si`: el valor de partida de cada Select del que depende un `si` y que aún no está en `estado`. */
export function estadoDeSi(nodos: Map<string, any>, estado: Record<string, any>): Record<string, any> {
  const claves: any[] = [];
  for (const n of nodos.values()) {
    const si = (truthy(n.props) ? n.props : {}).si;
    if (isObj(si)) claves.push(si.$ ?? null);
  }
  const salida: Record<string, any> = {};
  for (const [nombre, select] of selectsPorNombre(nodos)) {
    if (!claves.includes(nombre) || tiene(estado, nombre)) continue;
    const opciones = opcionesDe(select);
    setKey(salida, nombre, select.props.required === true || !opciones.length ? '' : (opciones[0].value ?? null));
  }
  return salida;
}

export interface OpcionesNodo { ficha?: Ficha; reparaciones?: string[] | null; avisos?: string[] | null; tolerar?: boolean;
  /** 1.4: avisa de las props que el esquema de un componente propio no declara. */
  avisarProps?: boolean;
  /** Hasta la 1.3: `si` tiene que estar en el esquema de un componente propio. */
  siEnEsquema?: boolean;
  /** 1.3: aquí quedan los textos de props que sobran y que la pieza lleva dentro, como un Text. */
  textos?: TextoSuelto[];
  /** 1.5: aquí quedan los valores que se quitaron y que hay que pedir otra vez. */
  quitados?: ValorQuitado[] }

/** `nodo_de`: el nodo `pacai.ui/1` de una línea de alta, ya validado contra el catálogo. `ErrorDeLinea` si no vale. */
export function nodoDe(linea: Linea, catalogo: Catalogo, tabla: Map<string, Ficha>, op: OpcionesNodo = {}): UINode {
  const reparaciones = op.reparaciones ?? null;
  const notas = op.avisos === undefined || op.avisos === null ? reparaciones : op.avisos;
  const anotar = (nota: string) => {
    if (notas !== null && !notas.includes(nota)) notas.push(nota);
  };
  if (linea.sobrante !== null) {
    // Sólo si la palabra de delante no es un componente y la de detrás sí: si no, es un valor sin `clave=`.
    if (tabla.has(linea.sobrante) || !tabla.has(linea.componente!)) {
      throw new ErrorDeLinea(`Esperaba clave=valor en «${linea.componente}».`, linea.ident);
    }
    anotar(`${linea.ident}: «${linea.sobrante}» sobraba antes de ${linea.componente}.`);
  }
  const ficha = op.ficha ?? tabla.get(linea.componente ?? '');
  if (ficha === undefined) throw new ErrorDeLinea(`${linea.componente} no está en el catálogo.`, linea.ident);
  const props = propsConPosicional(linea, ficha, reparaciones);
  if (ficha.componente === 'Input' && typeof props.kind === 'string' && tiene(KIND_COMO_TEXTO, props.kind)) {
    // Un tipo de campo que el catálogo no tiene: se pide como texto, con un ejemplo de la forma si no lo trae.
    const ejemplo = KIND_COMO_TEXTO[props.kind];
    const nota = `${linea.ident}: kind=${props.kind} se pide como texto.`;
    props.kind = 'text';
    if (ejemplo && !tiene(props, 'placeholder')) props.placeholder = ejemplo;
    anotar(nota);
  }
  if (ficha.componente === 'Select' && props.kind === 'text') {
    delete props.kind;
    anotar(`${linea.ident}: kind=text ignorado, Select no lo tiene.`);
  }
  for (const prop of Object.keys(ficha.hereda)) if (!tiene(props, prop)) setKey(props, prop, { $: ficha.hereda[prop] });
  const spec = tiene(catalogo.propios, ficha.componente) && truthy(catalogo.propios[ficha.componente])
    ? catalogo.propios[ficha.componente] : {};
  const esquema = truthy(spec.props) ? spec.props : {};
  const propiedades: Record<string, any> = truthy(esquema.properties) ? esquema.properties : {};
  for (const prop of pyIter(truthy(esquema.required) ? esquema.required : [])) {
    const defecto = tiene(propiedades, prop) ? propiedades[prop] : {};
    if (!tiene(props, prop) && tiene(defecto, 'default')) setKey(props, prop, deepCopy(defecto.default));
  }
  for (const prop of Object.keys(props)) {
    // Un número sin comillas donde el componente propio pide texto se lee como el mismo texto.
    const valorProp = props[prop];
    const tipo = tiene(propiedades, prop) && truthy(propiedades[prop]) ? propiedades[prop].type : undefined;
    if (tipo === 'string' && typeof valorProp === 'number') {
      const flotante = linea.flotantes.has(prop) && linea.props[prop] === valorProp;
      props[prop] = flotante ? floatRepr(valorProp) : dumps(valorProp);
      anotar(`${linea.ident}: ${prop}=${props[prop]} se lee como texto.`);
    }
  }
  if (tiene(props, 'gap') && truthy(spec) && esquema.additionalProperties === false && !tiene(propiedades, 'gap')) {
    // El espacio entre hijos de Stack en un componente propio que no lo tiene: se quita en vez de perder la pieza.
    delete props.gap;
    anotar(`${linea.ident}: gap ignorado, ${ficha.componente} no lo tiene.`);
  }
  if ((ficha.componente === 'Table' || ficha.componente === 'List') && !truthy(spec)) {
    filtroQueVale(linea.ident, ficha.componente, props, notas);
  }
  if (typeof props.name === 'string' && asciiDe(props.name) !== props.name) {
    // El campo pasa a ASCII, como en JSON (`ui._normalizar_nodo`).
    if (reparaciones !== null) reparaciones.push(`${props.name} → ${asciiDe(props.name)}: los nombres van en a-z, 0-9 y _.`);
    props.name = asciiDe(props.name);
  }
  const nodo: UINode = { id: linea.ident, component: ficha.componente };
  if (Object.keys(props).length) nodo.props = props;
  if (linea.operador === '+>') throw new ErrorDeLinea('+> sólo va en un cambio (~id); en un alta los hijos van con >.', linea.ident);
  if (linea.hijos.length) {
    if (!ficha.hijos) throw new ErrorDeLinea(`${ficha.componente} no admite hijos.`, linea.ident);
    nodo.children = [...linea.hijos];
  }
  if (Object.keys(linea.eventos).length) {
    const fuera = sorted(Object.keys(linea.eventos).filter((e) => !ficha.eventos.includes(e)));
    if (fuera.length) {
      throw new ErrorDeLinea(`${ficha.componente} no tiene el evento ` + fuera.join(', ')
        + (ficha.eventos.length ? ' (tiene ' + ficha.eventos.join(', ') + ')' : '') + '.', linea.ident);
    }
    const eventos = eventosEnAscii(linea.eventos, catalogo.version);
    nodo.events = eventos;
    if (reparaciones !== null) {
      for (const nota of accionesEnAscii(linea.eventos, eventos)) if (!reparaciones.includes(nota)) reparaciones.push(nota);
    }
    const cambio = eventos.change;
    const acciones = Array.isArray(cambio) ? cambio : [cambio];
    const quedan = acciones.filter((a: any) => !(isObj(a) && tiene(a, 'send')));
    if (cambio !== undefined && cambio !== null && quedan.length < acciones.length) {
      // `@change={"send":…}` en un Select: change sólo admite set. Sin el send la pieza no se pierde.
      if (quedan.length) eventos.change = Array.isArray(cambio) ? quedan : quedan[0];
      else delete eventos.change;
      if (!Object.keys(eventos).length) delete nodo.events;
      anotar(`${linea.ident}: @change no llama al modelo (sólo admite set); se quita el send.`);
    }
  }
  if (catalogo.version === '1.1') {
    if (normalizeToolQueries(nodo, catalogo.queryProps(nodo.component), catalogo.ampliado)) anotar(`${linea.ident}: ${CANONICAL_QUERY_NOTE}`);
    for (const nota of catalogo.completarField(nodo)) anotar(nota);
    const repair = repairFormCall(nodo, catalogo.tools);
    if (repair) anotar(repair);
  }
  if (op.tolerar) for (const nota of quitarProps(nodo, ficha, catalogo, op.siEnEsquema, tabla.has('Text') ? op.textos : undefined,
    op.quitados)) anotar(nota);
  validar(nodo, catalogo, linea.ident, op.siEnEsquema);
  if (op.avisarProps) for (const k of propsSinDeclarar(nodo, catalogo)) anotar(`${nodo.id}: ${nodo.component} no declara ${k}; llega igual al componente.`);
  return nodo;
}

const REGLAS_DE_PROPS = ['additionalProperties', 'unevaluatedProperties', 'patternProperties', 'propertyNames', '$ref', 'allOf', 'anyOf', 'oneOf', 'if', 'dependentSchemas'];

/** Las props que el esquema de un componente propio no nombra, si tampoco dice qué hacer con ellas. */
function propsSinDeclarar(nodo: UINode, catalogo: Catalogo): string[] {
  const esquema: any = tiene(catalogo.propios, nodo.component) ? catalogo.propios[nodo.component].props : null;
  if (!nodo.props || !isObj(esquema) || !isObj(esquema.properties) || REGLAS_DE_PROPS.some((k) => tiene(esquema, k))) return [];
  return Object.keys(nodo.props).filter((k) => k !== 'si' && !tiene(esquema.properties as Record<string, any>, k));
}

/** Props que cambian lo que se ve o lo que se puede hacer: sin ellas la pantalla engañaría. Se piden al modelo. */
const PROPS_DE_CONDUCTA = new Set(['si', 'filter', 'search', 'name', 'kind', 'disabled', 'required', 'multiple']);
/** Lo mismo con una prop que el componente no tiene: el modelo quería una condición o una acción. */
const PROPS_QUE_ACTUAN = /^(?:si|filter|search|href|url|link|to|action|on[A-Z_].*)$/;

/** Si el valor lleva un enlace de estado, una consulta, una acción o una dirección. */
function actua(v: any): boolean {
  if (typeof v === 'string') return /^\s*(?:[a-z][a-z0-9+.-]*:\/\/|mailto:|tel:|\$[A-Za-z_])/i.test(v);
  if (Array.isArray(v)) return v.some(actua);
  if (!isObj(v)) return false;
  return Object.entries(v as Record<string, any>).some(([k, x]) => ['$', 'tool', 'call', 'send', 'set', 'open_url'].includes(k) || actua(x));
}

/** Props de un componente propio que sólo cambian su aspecto: un valor que no vale se quita sin gastar otra llamada. */
const PROPS_DE_ASPECTO = /(?:^|_|[a-z](?=[A-Z]))(?:style|variant|tone|colou?r|size|align|alignment|icon|gap|spacing|padding|margin|theme|emphasis|weight|shape|density|width|height|radius|layout|direction|orientation)$/i;

/** 1.5: un valor que se quitó de un componente propio para no perder la pieza. */
export interface ValorQuitado { id: string; prop: string; error: string }

/** El texto de una prop que el componente no tiene y que se dibuja dentro de él. */
export interface TextoSuelto { prop: string; texto: string }

/** Props con las que un modelo escribe algo que se lee, aunque el componente no las tenga (`value`, `mant_meta`…). El resto
 * (`color`, `size`, `icon`…) es aspecto. */
const PROPS_DE_TEXTO = /(?:^|_)(?:title|subtitle|heading|header|label|text|description|details?|meta|note|caption|body|content|message|summary|footer|value|amount|total|count|tags)$/;
const PROPS_DE_TITULO = /(?:^|_)(?:title|heading|header|label)$/;
const PROPS_DE_CIFRA = /(?:^|_)(?:value|amount|total|count)$/;
/** Los huecos de texto de una pieza, por orden, para el texto de una prop que no tiene. `detail` va el último porque una
 * tarjeta lo esconde tras «Ver más»: si la pieza puede llevar el texto dentro, no se usa. */
const HUECOS_DE_TEXTO = ['subtitle', 'meta', 'description', 'caption', 'note', 'detail'];

/** Lo que se leería de una prop que sobra, o '' si no es un texto. */
function textoVisible(prop: string, valor: any): string {
  if (!PROPS_DE_TEXTO.test(prop)) return '';
  if (typeof valor === 'number') return dumps(valor);
  if (typeof valor === 'string') return strip(valor);
  return Array.isArray(valor) && valor.every((v) => typeof v === 'string') ? valor.map((v) => strip(v)).filter(Boolean).join(' · ') : '';
}

/** El Text con que se dibuja un texto suelto dentro de su pieza. */
function nodoDeTexto(id: string, { prop, texto }: TextoSuelto): UINode {
  const style = PROPS_DE_TITULO.test(prop) ? 'subtitle' : PROPS_DE_CIFRA.test(prop) ? null : 'caption';
  return { id, component: 'Text', props: style ? { text: texto, style } : { text: texto } };
}

/** `panel_subtitle`, o `panel_subtitle_2` si ese id ya es de otra pieza. */
function idDeTexto(id: string, prop: string, ocupado: (id: string) => boolean): string {
  const base = `${id}_${asciiDe(prop)}`;
  let ident = base;
  for (let n = 2; ocupado(ident); n++) ident = `${base}_${n}`;
  return ident;
}

/** Lectura 1.3: las props que sobran o traen un valor que no vale se quitan si el nodo vale sin ellas. El texto de una que
 * sobra no se pierde: va a un hueco libre de la pieza o, si lleva hijos, a `textos`. Devuelve las notas; si no hay forma de
 * que valga, el nodo queda como estaba. */
function quitarProps(nodo: UINode, ficha: Ficha, catalogo: Catalogo, siEnEsquema = false, textos?: TextoSuelto[],
  quitados?: ValorQuitado[]): string[] {
  if (!nodo.props || !catalogo.erroresDelNodo(nodo, siEnEsquema).length) return [];
  const originales: Record<string, any> = nodo.props;
  const con = (claves: string[]): UINode => {
    const props: Record<string, any> = {};
    for (const k of claves) setKey(props, k, originales[k]);
    const { props: _, ...resto } = nodo;
    return claves.length ? { ...resto, props } : resto;
  };
  const errores = (claves: string[]) => catalogo.erroresDelNodo(con(claves), siEnEsquema);
  const todas = Object.keys(originales);
  // Las obligatorias no se tocan. Una prop sobra, en vez de traer un mal valor, si el componente no la tiene con ninguno.
  const obligatoria = (k: string) => errores(todas.filter((x) => x !== k)).some((e) => e.includes(`'${k}' is a required property`));
  const candidatas = todas.filter((k) => !obligatoria(k));
  const sobra = (k: string) => errores(todas).some((e) => e.startsWith('Additional properties') && e.includes(`'${k}'`));
  const fijas = todas.filter((k) => !candidatas.includes(k) || actua(originales[k]) || ficha.eventos.includes(k)
    || (sobra(k) ? PROPS_QUE_ACTUAN.test(k) : PROPS_DE_CONDUCTA.has(k)));
  if (errores(fijas).length) return [];
  const quedan = [...fijas];
  const anadidas: Record<string, any> = {};
  const notas: string[] = [];
  const recolocar = (k: string): string => {
    const texto = sobra(k) ? textoVisible(k, originales[k]) : '';
    if (!texto || Object.entries({ ...originales, ...anadidas }).some(([x, v]) => x !== k && v === texto)) return '';
    for (const hueco of PROPS_DE_TITULO.test(k) ? ['title', ...HUECOS_DE_TEXTO] : HUECOS_DE_TEXTO) {
      if (tiene(originales, hueco) || tiene(anadidas, hueco) || (hueco === 'detail' && textos && ficha.hijos)) continue;
      const prueba: UINode = { ...nodo, props: { ...con(quedan).props, ...anadidas, [hueco]: texto } };
      if (catalogo.erroresDelNodo(prueba, siEnEsquema).length) continue;
      anadidas[hueco] = texto;
      return ` y su texto va en ${hueco}`;
    }
    if (!textos || !ficha.hijos) return '';
    textos.push({ prop: k, texto });
    return ' y su texto va dentro';
  };
  for (const k of todas) {
    if (fijas.includes(k)) continue;
    if (!errores([...quedan, k]).length) {
      quedan.push(k);
      continue;
    }
    const valor = cpSlice(dumps(originales[k], { ensureAscii: false }), 0, 80);
    // De un componente propio no se sabe qué hace cada prop: si no es sólo aspecto, quitarla puede cambiar lo que hace la pieza.
    if (quitados && !sobra(k) && tiene(catalogo.propios, nodo.component) && !PROPS_DE_ASPECTO.test(k)) {
      quitados.push({ id: nodo.id, prop: k, error: `${k}=${valor}: ${errores([...quedan, k])[0]}` });
    }
    notas.push(sobra(k) ? `${nodo.id}: ${nodo.component} no tiene ${k}; se quita ${k}=${valor}${recolocar(k)}.`
      : `${nodo.id}: ${k}=${valor} no vale en ${nodo.component}; se quita.`);
  }
  const final = con(todas.filter((k) => quedan.includes(k)));
  const props = { ...final.props, ...anadidas };
  if (Object.keys(props).length) nodo.props = props;
  else delete nodo.props;
  return notas;
}

/** Las reparaciones de los nombres de acción que se pasaron a ASCII: `añadir_gasto → anadir_gasto`. */
function accionesEnAscii(escritos: Record<string, any>, leidos: Record<string, any>): string[] {
  function* nombres(eventos: Record<string, any>): Generator<any> {
    for (const spec of Object.values(eventos)) {
      for (const accion of Array.isArray(spec) ? spec : [spec]) {
        if (isObj(accion)) {
          const a: any = accion;
          yield a.send ?? null;
          if (isObj(a.with) && hasKey(a, 'call')) yield* Object.values(a.with);
          else yield* pyIter(truthy(a.with) ? a.with : []);
          yield* pyIter(truthy(a.set) ? a.set : {});
          if (isObj(a.fromItem)) yield* Object.keys(a.fromItem);
        }
      }
    }
  }
  const a = Array.from(nombres(escritos));
  const b = Array.from(nombres(leidos));
  const salida: string[] = [];
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (typeof a[i] === 'string' && !pyEq(a[i], b[i])) salida.push(`${a[i]} → ${pyStr(b[i])}: los nombres van en a-z, 0-9 y _.`);
  }
  return salida;
}

function propsConPosicional(linea: Linea, ficha: Ficha, reparaciones: string[] | null): Record<string, any> {
  let props: Record<string, any> = { ...condicionLeida(linea.props, ficha) };
  if (linea.hay_posicional) {
    if (ficha.posicional === null) {
      if (reparaciones !== null && TITULO_ENCIMA.includes(ficha.componente) && typeof linea.posicional === 'string') {
        reparaciones.push(`${linea.ident}: ${ficha.componente} no lleva título; se quita `
          + `${dumps(linea.posicional, { ensureAscii: false })}.`);
        return props;
      }
      throw new ErrorDeLinea(`${ficha.componente} no tiene texto posicional; nombra la prop.`, linea.ident);
    }
    if (tiene(props, ficha.posicional)) {
      if (reparaciones === null) throw new ErrorDeLinea(`${ficha.posicional} va posicional o nombrada, no las dos.`, linea.ident);
      reparaciones.push(`${linea.ident}: ${ficha.posicional} iba posicional y nombrada; se queda la nombrada.`);
      return props;
    }
    const conPos: Record<string, any> = {};
    setKey(conPos, ficha.posicional, linea.posicional);
    for (const k of Object.keys(props)) setKey(conPos, k, props[k]);
    props = conPos;
  }
  return props;
}

function validar(nodo: UINode, catalogo: Catalogo, ident: string, siEnEsquema = false): void {
  const errores = catalogo.erroresDelNodo(nodo, siEnEsquema);
  if (errores.length) throw new ErrorDeLinea(errores.slice(0, 3).join('; '), ident);
}

// -- alta completa en streaming --------------------------------------------------------------------------------
/** `Diagnostico.texto()`: «línea 3 (id): motivo». */
export function textoDe(d: Diagnostic): string {
  const donde = strip((d.line ? `línea ${d.line}` : '') + (d.id ? ` (${d.id})` : ''));
  return (donde ? donde + ': ' : '') + d.message;
}

const enDosSitios = (id: string): string => `${id} cuelga de más de un sitio.`;
const sinColgar = (id: string): string => `${id} no cuelga de root.`;

function diag(line: number | null, id: string | null, message: string): Diagnostic {
  return { line, id, message };
}

interface RetryLine {
  line: number | null;
  id: string;
  source?: string;
  parent: string | null;
  position: number | null;
  error: string;
}

function patchRequest(lines: RetryLine[]): string {
  if (!lines.length) return '';
  const groups = new Map<string, RetryLine[]>();
  for (const line of lines) {
    const group = groups.get(line.id);
    if (group) group.push(line);
    else groups.set(line.id, [line]);
  }
  const source = (line: RetryLine) => line.source ? `\n  ${line.source}` : '';
  return 'Return only the corrected lines for these nodes, with the same IDs. '
    + 'The rest of the screen is kept: do not write it again.\n' + [...groups.values()].map(([line, ...rest]) => {
    const slot = line.parent === null ? 'parent: none' : `parent: ${line.parent}, position: ${line.position}`;
    return `- ${line.line === null ? '' : `Line ${line.line}, `}${line.id} (${slot}): ${line.error}${source(line)}`
      + rest.map((part) => `\n  ${part.line === null ? '' : `Line ${part.line}: `}${part.error}${source(part)}`).join('');
  }).join('\n');
}

function locations(nodes: Iterable<UINode>): Map<string, { parent: string; position: number }> {
  const positions = new Map<string, { parent: string; position: number }>();
  for (const node of nodes) {
    hijosDe(node).forEach((id, index) => {
      if (!positions.has(id)) positions.set(id, { parent: node.id, position: index + 1 });
    });
  }
  return positions;
}

/** `-b, -c`: varias bajas en una línea. */
const VARIAS_BAJAS = /^-\s*[a-z][a-z0-9_]*(?:\s*,\s*-?\s*[a-z][a-z0-9_]*)+$/;

/** Lo que sigue al componente en una línea de nodo: un texto, un enlace, una prop, un evento, los hijos o nada. */
const TRAS_COMPONENTE = /^\s*(?:$|["$>]|@?[\p{L}_][\p{L}\p{N}_]*=)/u;

/** Una línea que no se lee como nodo y es texto para el usuario. Ante la duda no es prosa: un nodo mal escrito tiene que
 * dejar un diagnóstico, nunca perderse como una reparación. */
export function looksLikeProse(line: string, table: Map<string, Ficha>): boolean {
  const text = strip(line);
  if (/^(?:root\b|[~\[{"@]|-[\p{L}\p{N}_]+(?:[\s,]+-?[\p{L}\p{N}_]+)*$)/u.test(text) || /[\w@]=|\s[>]/.test(text)) return false;
  const words = text.split(/\s+/);
  if (table.has(words[0]) || /^(?:[A-Z][A-Za-z0-9]*$|["$])/.test(words[1] ?? '')) return false;
  if (/^\p{Ll}/u.test(words[0])) {
    const components = new Set([...table.keys()].map((name) => name.toLowerCase()));
    const rest = text.slice(words[0].length).trimStart();
    // `t text "Hola"`: el componente en minúscula. `t texto "Hola"`: el componente traducido.
    if (components.has((words[1] ?? '').toLowerCase()) && TRAS_COMPONENTE.test(rest.slice(words[1].length))) return false;
    if (/^\S+\s+"[^"]*"?$/.test(rest)) return false;
    // `main title Text "T"`: un id con espacios delante de un componente de verdad.
    if ([2, 3].some((k) => table.has(words[k] ?? '') && /^["$]/.test(words[k + 1] ?? ''))) return false;
  }
  return /\p{L}/u.test(text) && (words.length > 1 || /[.:!?…]$/.test(text));
}

/** Los ids de una lista `> a,b` al final de una línea que no se pudo leer entera. */
function hijosDelTexto(texto: string): string[] {
  const m = /(?:^|\s)>\s*([^>"{}[\]=]+)$/.exec(strip(texto));
  if (!m) return [];
  return unicos(m[1].split(',').map((h) => normalizarId(strip(h))).filter((h): h is string => h !== null));
}

/** Los hijos de una línea corregida: los suyos si trae todos los de la original; si no, los originales y los que añade. */
function hijosCorregidos(originales: string[], escritos: string[]): string[] {
  if (originales.every((h) => escritos.includes(h))) return escritos;
  return [...originales, ...escritos.filter((h) => !originales.includes(h))];
}

interface LineaCorregida { id: string; raw: string; padre: string | null }

/** Las líneas de la respuesta a un reintento, con su id y el de la línea de la que cuelgan por la sangría. */
function lineasCorregidas(lineas: string[]): LineaCorregida[] {
  const pila: Array<[number, string]> = [];
  const salida: LineaCorregida[] = [];
  for (const raw of lineas) {
    const id = normalizarId(splitWs(raw)[0]?.replace(/^-/, '') ?? '');
    if (!id) continue;
    const nivel = sangria(raw);
    while (pila.length && pila[pila.length - 1][0] >= nivel) pila.pop();
    salida.push({ id, raw, padre: pila.length ? pila[pila.length - 1][1] : null });
    pila.push([nivel, id]);
  }
  return salida;
}

/** Las reglas que añade la lectura 1.3. */
export const tolera = (compat: ReaderCompatibility): boolean => compat !== '1.0' && compat !== '1.2';

/** El id de un nodo, como lo valida el esquema. */
const ID_DE_NODO = /^[a-z][a-z0-9_]{0,63}$/;

/** Lo que se ve de una pantalla a medio llegar: los nodos a los que se llega desde root, en orden. */
interface Arbol {
  hijos: Map<string, string[]>;                 // nodo visible → sus hijos visibles
  nivel: Map<string, number>;
  enteros: Set<string>;                         // los que enseñan su lista entera
  conLista: Set<string>;                        // los que se publican con `children`, aunque esté vacía
  nombra: Map<string, string | null>;           // hijo de una lista `>` → quién lo nombra; null: más de uno
}

/** `Flujo`: un alta completa que llega por trozos. `alimentar` devuelve las publicaciones nuevas; `cerrar` da el árbol
 * final y lo que hay que pedirle al modelo. */
export class Flujo {
  readonly tabla: Map<string, Ficha>;
  pendiente = '';
  nodos = new Map<string, UINode>();            // válidos, en orden de llegada
  publicado = new Map<string, UINode>();        // id → el nodo tal como se publicó
  diagnosticos: Diagnostic[] = [];
  private lineasDeNodos = new Map<string, number>();
  private rechazos = new Map<number, { id: string; source: string; children: string[] | null }>();  // null: no se leyó su lista
  private huecosDeSintaxis = new Set<string>();
  private padresPorSangria = new Map<string, string | null>();
  private resultado: [UINode[], Diagnostic[]] | null = null;
  n = 0;
  cerrado = false;
  reintentado = false;
  reparaciones: string[] = [];                  // lo que el motor arregló sin cambiar lo pedido
  root_rechazado = false;
  hijos_rechazados = new Set<string>();
  primero: string | null = null;                // el id de la primera línea si valió; '' si no valió
  provisional = new Map<string, UINode>();      // el nodo de la línea que aún no llegó entera, si ya se lee
  alias = new Alias();
  titulos = new Map<string, string>();          // id de una tabla, lista o gráfica → el Text de su título encima
  // El árbol que dice la sangría.
  base: number | null = null;
  pila: Array<[number, string | null]> = [];
  implicitos = new Map<string, string[]>();
  al_margen = new Set<string>();
  con_sangria = false;
  hay_root = false;
  provisional_padre: string | null = null;
  // Nodo sin hijos → lo último que se escribió dentro de él y va detrás, con su sangría y si puede llevar hijos.
  private recolocados = new Map<string, { id: string; relativa: number; admite: boolean }>();
  private readonly ensamblador: Ensamblador;
  private readonly tolera: boolean;
  private textosSueltos = new Map<string, TextoSuelto[]>();   // 1.3: los textos que cada pieza dibuja dentro, delante de sus hijos
  private vuelveAEmpezar = false;               // root va dos veces: el modelo reescribe la pantalla y vale lo último
  private deshacer: (() => void) | null = null;  // vuelve a antes de la última línea, si la siguiente la completa
  private diario: Array<() => void> | null = null;   // cómo deshacer cada cosa que toca la línea en curso
  private arbol: Arbol | null = null;            // lo que se ve sin la línea a medias; null: hay que recorrerlo entero
  private tocados: string[] = [];                // lo que cambió la última línea en `arbol`: el padre y el nodo nuevo
  private sucios = new Set<string>();            // lo que se publicó con la línea a medias y puede no estar como en `arbol`
  private hayTextos = false;
  private quitados: Array<ValorQuitado & { line: number; source: string }> = [];
  private condiciones = new Map<string, any>();  // 1.5: el `si` de cada nodo tal como se escribió
  private admiten = new Set<UINode>();           // nodos que ya se comprobó que llevan hijos
  private idsRaros = false;

  readonly catalogo: Catalogo;

  constructor(catalogoDado: Catalogo, readonly compat: ReaderCompatibility = '1.5') {
    const catalogo = catalogoDado.paraCondiciones(ampliada(compat));
    this.catalogo = catalogo;
    this.tabla = fichas(catalogo);
    this.ensamblador = new Ensamblador(catalogo, this.tabla);
    this.tolera = tolera(compat);
    this.empezarSangria();
  }

  private poner<V>(mapa: Map<any, V>, clave: string | number, valor: V): void {
    if (this.diario && mapa.has(clave)) {
      const antes = mapa.get(clave)!;
      this.diario.push(() => mapa.set(clave, antes));
    } else this.diario?.push(() => mapa.delete(clave));
    mapa.set(clave, valor);
  }

  private anadir(conjunto: Set<string>, valor: string): void {
    if (conjunto.has(valor)) return;
    this.diario?.push(() => conjunto.delete(valor));
    conjunto.add(valor);
  }

  private quitar(de: Map<string, any> | Set<string>, clave: string): void {
    if (!de.has(clave)) return;
    if (this.diario) {
      // El orden de llegada importa: se guarda entero. Quitar algo es raro.
      const antes = [...de as Iterable<any>];
      this.diario.push(() => {
        de.clear();
        for (const x of antes) if (de instanceof Map) de.set(x[0], x[1]); else de.add(x);
      });
    }
    de.delete(clave);
  }

  private empezarSangria(): void {
    this.base = null;
    this.pila = [];
    this.implicitos = new Map();
    this.recolocados = new Map();
    this.al_margen = new Set();
    this.con_sangria = false;
    this.hay_root = false;
    this.provisional_padre = null;
  }

  /** La sangría relativa, el padre que le da la sangría y si va al margen después de root. No cambia nada. */
  private situar(sangriaLinea: number, ident: string | null): [number, string | null, boolean] {
    const base = this.base === null ? sangriaLinea : this.base;
    const relativa = Math.max(0, sangriaLinea - base);
    if (ident === 'root') return [relativa, null, false];
    const pila = [...this.pila];
    while (pila.length && pila[pila.length - 1][0] >= relativa) pila.pop();
    if (pila.length) return [relativa, pila[pila.length - 1][1], false];
    if (relativa === 0 && this.hay_root) return [relativa, 'root', true];
    return [relativa, null, false];
  }

  private apilar(relativa: number, ident: string | null): void {
    while (this.pila.length && this.pila[this.pila.length - 1][0] >= relativa) this.pila.pop();
    this.pila.push([relativa, ident]);
    if (ident !== null) this.quitar(this.recolocados, ident);
    this.con_sangria = this.con_sangria || relativa > 0;
    this.hay_root = this.hay_root || ident === 'root';
  }

  /** `hijo` pasa a colgar, por la sangría, de `padre`: la última línea de un id decide dónde va. */
  private colgar(padre: string | null, hijo: string, alMargen: boolean): void {
    for (const [id, hijos] of this.implicitos) {
      if (hijos.includes(hijo)) this.poner(this.implicitos, id, hijos.filter((h) => h !== hijo));
    }
    this.quitar(this.al_margen, hijo);
    if (padre === null) return;
    this.poner(this.implicitos, padre, [...(this.implicitos.get(padre) ?? []), hijo]);
    if (!ID_DE_NODO.test(hijo)) this.idsRaros = true;
    if (alMargen) this.anadir(this.al_margen, hijo);
    if (!this.nodos.has(padre)) this.anadir(this.hijos_rechazados, hijo);   // su padre no valió: no sube a una raíz nueva
  }

  /** `ErrorDeLinea` si el nodo `padre` no admite a `hijo` debajo. */
  private puedeColgar(padre: string, hijo: string): void {
    const nodo = this.nodos.get(padre);
    if (nodo === undefined) return;
    // Llevar hijos depende del nodo; de cada hijo sólo cuenta que su id valga. Comprobado una vez, no se repite con todos.
    const seguro = !this.idsRaros && !this.textosSueltos.get(padre)?.length && ID_DE_NODO.test(hijo);
    if (seguro && this.admiten.has(nodo)) return;
    const hijos = hijosDe(this.materializar(new Map([[padre, nodo]])).get(padre)).filter((h) => h !== hijo);
    const errores = this.catalogo.erroresDelNodo(conHijos(nodo, [...hijos, hijo]));
    if (errores.length) {
      throw new ErrorDeLinea(`${hijo} va más adentro que ${padre}, pero ` + errores.slice(0, 2).join('; ').replace(/\.+$/, '')
        + ': sácalo de su sangría o ponlo dentro de un contenedor.', hijo);
    }
    if (seguro) this.admiten.add(nodo);
  }

  /** El contenedor que iba demasiado adentro de `padre` y ya se puso detrás, si por su sangría `hijo` es suyo: menos que el
   * contenedor y más que `padre`. Con la misma sangría que el contenedor es su hermano. */
  private contenedorRecolocado(padre: string | null, relativa: number, hijo: string): string | null {
    const caja = padre === null ? undefined : this.recolocados.get(padre);
    if (!caja?.admite || relativa >= caja.relativa || caja.id === hijo) return null;
    try {
      this.puedeColgar(caja.id, hijo);
      return caja.id;
    } catch (exc) {
      if (exc instanceof ErrorDeLinea) return null;
      throw exc;
    }
  }

  /** `contenedorRecolocado`, que desde ahora ocupa en la pila el nivel de `padre`: lo siguiente también va dentro. */
  private entrarEnRecolocado(padre: string | null, relativa: number, hijo: string): string | null {
    const caja = this.contenedorRecolocado(padre, relativa, hijo);
    if (caja === null) return null;
    this.pila = this.pila.map(([nivel, id]) => [nivel, id === padre ? caja : id]);
    this.reparaciones.push(`Línea ${this.n} (${hijo}): va dentro de ${caja}, que tenía sangría de más.`);
    return caja;
  }

  private recolocar(padre: string, id: string, relativa: number, componente: string | null): void {
    if (this.compat !== '1.0') this.poner(this.recolocados, padre, { id, relativa, admite: this.tabla.get(componente ?? '')?.hijos !== false });
  }

  /** De quién cuelga `hijo`, que por la sangría va dentro de `padre`, y la nota si cambia. */
  private padreQueAdmite(padre: string, hijo: string): [string, string | null] {
    try {
      this.puedeColgar(padre, hijo);
      return [padre, null];
    } catch (exc) {
      if (!(exc instanceof ErrorDeLinea)) throw exc;
      const ficha = this.tabla.get(this.nodos.get(padre)!.component ?? '');
      if (ficha === undefined || ficha.hijos) throw exc;
      const idents = this.pila.map(([, i]) => i);
      const hasta = idents.includes(padre) ? idents.lastIndexOf(padre) : 0;
      for (const arriba of idents.slice(0, hasta).reverse()) {
        if (arriba === null || !this.nodos.has(arriba)) break;
        try {
          this.puedeColgar(arriba, hijo);
        } catch (otro) {
          if (otro instanceof ErrorDeLinea) continue;
          throw otro;
        }
        return [arriba, `${hijo} iba dentro de ${padre}, que no admite hijos: va detrás, en ${arriba}.`];
      }
      throw exc;
    }
  }

  /** El Text del título de una tabla, lista o gráfica con texto posicional, para ponerlo encima en el mismo padre. */
  private tituloEncima(leida: Linea, padre: string | null, alMargen: boolean): UINode | null {
    const ficha = this.tabla.get(leida.componente ?? '');
    const texto = leida.posicional;
    if (ficha === undefined || !TITULO_ENCIMA.includes(ficha.componente) || ficha.posicional !== null
      || !leida.hay_posicional || typeof texto !== 'string' || !strip(texto) || !this.tabla.has('Text') || padre === null
      || padre === leida.ident || leida.ident === 'root'
      || [...this.nodos.values()].some((n) => hijosDe(n).includes(leida.ident))) {
      return null;
    }
    let ident = this.titulos.get(leida.ident);
    if (ident === undefined) {
      ident = `${leida.ident}_titulo`;
      let n = 2;
      while (this.nodos.has(ident) || this.alias.formas.has(ident)) {
        ident = `${leida.ident}_titulo_${n}`;
        n++;
      }
    }
    const props: Record<string, any> = { text: texto, style: 'subtitle' };
    const { si } = condicionLeida(leida.props, ficha);
    if (si !== undefined) props.si = deepCopy(si);   // se ve y se esconde con su tabla
    const titulo: UINode = { id: ident, component: 'Text', props };
    try {
      validar(titulo, this.catalogo, ident);
      if (!alMargen) this.puedeColgar(padre, ident);
    } catch (exc) {
      if (exc instanceof ErrorDeLinea) return null;
      throw exc;
    }
    leida.posicional = null;
    leida.hay_posicional = false;
    return titulo;
  }

  /** Los nodos con los hijos que dice la sangría añadidos tras los de su lista `>`. */
  private materializar(nodos: Map<string, UINode>, extra: [string, string] | null = null, paraPublicar = false): Map<string, UINode> {
    const implicitos = new Map<string, string[]>();
    for (const [p, h] of this.implicitos) implicitos.set(p, [...h]);
    if (extra !== null) {
      if (!implicitos.has(extra[0])) implicitos.set(extra[0], []);
      implicitos.get(extra[0])!.push(extra[1]);
    }
    const conTexto = [...nodos.keys()].some((id) => this.textosSueltos.get(id)?.length);
    if (!conTexto && ![...implicitos.values()].some((h) => h.length)) return nodos;
    const nombrados = new Set<string>();
    for (const nodo of nodos.values()) for (const h of hijosDe(nodo)) nombrados.add(h);
    const salida = new Map<string, UINode>();
    for (const [ident, nodo] of nodos) {
      const propios = [...hijosDe(nodo)];
      const mas = (implicitos.get(ident) ?? []).filter((h) => !nombrados.has(h) && !propios.includes(h)
        && (!paraPublicar || !this.huecosDeSintaxis.has(h) || nodos.has(h))
        && (!this.al_margen.has(h) || this.con_sangria)
        && (this.compat === '1.0' || this.tabla.get(nodo.component)?.hijos !== false));
      const textos = (this.textosSueltos.get(ident) ?? []).map((texto) =>
        nodoDeTexto(idDeTexto(ident, texto.prop, (id) => nodos.has(id) || salida.has(id)), texto));
      salida.set(ident, mas.length || textos.length ? conHijos(nodo, [...textos.map((x) => x.id), ...propios, ...mas]) : nodo);
      for (const texto of textos) salida.set(texto.id, texto);
    }
    return salida;
  }

  /** Las publicaciones que deja este trozo. */
  alimentar(trozo: string): UINode[][] {
    this.pendiente += trozo;
    const publicaciones: UINode[][] = [];
    while (this.pendiente.includes('\n')) {
      const k = this.pendiente.indexOf('\n');
      const linea = this.pendiente.slice(0, k);
      this.pendiente = this.pendiente.slice(k + 1);
      this.provisional = new Map();
      this.provisional_padre = null;
      for (const publicacion of this.recibir(linea)) if (publicacion.length) publicaciones.push(publicacion);
    }
    // Lo que lleva una línea partida sólo cambia al llegar otra línea entera.
    if (this.ensamblador.abierta === null || trozo.includes('\n')) this.provisional = this.leerPendiente();
    const publicacion = this.publicar();
    if (publicacion.length) publicaciones.push(publicacion);
    return publicaciones;
  }

  /** Una línea escrita: puede quedar a la espera de las siguientes o completar la anterior. */
  private recibir(linea: string): UINode[][] {
    return this.compat === '1.0' ? [this.linea(linea)] : this.ensamblador.poner(linea).map((logica) => this.logica(logica));
  }

  private logica(logica: LineaLogica): UINode[] {
    if (logica.sustituye) this.deshacer?.();
    this.deshacer = this.recordar();
    const publicacion = this.linea(logica.raw);
    if (logica.unida) this.reparaciones.push(notaDeUnion(logica, this.n));
    this.n += logica.n - 1;
    return publicacion;
  }

  /** Cómo volver al estado de ahora: lo que toque la línea queda en `diario`. Lo publicado no se recuerda: ya se vio. */
  private recordar(): () => void {
    const { n, base, con_sangria, hay_root, root_rechazado, primero, vuelveAEmpezar } = this;
    const pila = [...this.pila];
    const diagnosticos = this.diagnosticos.length;
    const reparaciones = this.reparaciones.length;
    const diario: Array<() => void> = [];
    this.diario = diario;
    return () => {
      while (diario.length) diario.pop()!();
      Object.assign(this, { n, base, con_sangria, hay_root, root_rechazado, primero, vuelveAEmpezar, pila });
      this.diagnosticos.length = diagnosticos;
      this.reparaciones.length = reparaciones;
      this.arbol = null;
    };
  }

  private leerPendiente(): Map<string, UINode> {
    // Una línea partida se enseña con lo que lleva, sin la línea que está llegando.
    const cruda = this.ensamblador.abierta?.replace(/,\s*$/, '') ?? this.pendiente;
    const texto = strip(cruda);
    if (this.cerrado || !texto) return new Map();
    try {
      const leida = leerLinea(cerrarCola(texto));
      if (leida.tipo !== 'alta' || this.nodos.has(leida.ident)) return new Map();   // nunca pisa una línea entera
      // Sin tolerancia: `style=ti` es un valor a medias, no uno que no vale.
      const nodo = nodoDe(leida, this.catalogo, this.tabla, { reparaciones: [], siEnEsquema: !parciales(this.compat) });
      if (this.catalogo.version === '1.1' && nodeQueries(nodo, this.catalogo.queryProps(nodo.component)).length) {
        // Una consulta no se enseña hasta que llega su línea entera. Una pieza propia puede verse ya sin ella: no se quita.
        return this.catalogo.ampliado ? this.ultimaBuena(texto) : new Map();
      }
      let [, padre, alMargen] = this.situar(sangria(cruda), leida.ident);
      if (alMargen && !this.con_sangria) padre = null;
      padre = this.contenedorRecolocado(padre, sangria(cruda) - (this.base ?? 0), leida.ident) ?? padre;
      if (padre !== null) [padre] = this.padreQueAdmite(padre, leida.ident);
      this.provisional_padre = padre;          // la sangría llega antes que el resto: ya se sabe dónde va
      return new Map([[leida.ident, nodo]]);
    } catch (exc) {
      if (!(exc instanceof ErrorDeLinea)) throw exc;
      return this.ultimaBuena(texto);
    }
  }

  /** A medias de una palabra no se lee: se queda la última lectura buena de esta línea. */
  private ultimaBuena(texto: string): Map<string, UINode> {
    const salida = new Map<string, UINode>();
    for (const [i, n] of this.provisional) {
      if (new RegExp(`^${reEscape(i)}(?:[${ESP}]|$)`, 'u').test(texto)) salida.set(i, n);
    }
    return salida;
  }

  private linea(linea: string): UINode[] {
    if (!strip(linea)) return [];
    this.n += 1;
    // Salvo que la línea sólo añada un nodo nuevo, lo que se ve se vuelve a recorrer.
    let arbol = this.arbol;
    this.arbol = null;
    this.tocados = [];
    let leida: Linea | null = null;
    const sangriaLinea = sangria(linea);
    const baseAnterior = this.base;
    if (this.base === null) this.base = sangriaLinea;
    let [relativa, padre, alMargen] = this.situar(sangriaLinea, null);
    let titulo: UINode | null = null;
    let sangriaReparada = false;
    let nodo: UINode;
    try {
      leida = leerLinea(this.conComponente(this.conId(linea, relativa)));
      [relativa, padre, alMargen] = this.situar(sangriaLinea, leida.ident);
      if (leida.tipo !== 'alta') {
        throw new ErrorDeLinea('En una pantalla nueva sólo van líneas de nodo (para borrar, la vista tiene que existir).',
          leida.ident);
      }
      for (const nota of this.alias.comprobar(leida, (ident) => this.diario?.push(() => this.alias.formas.delete(ident)))) {
        if (!this.reparaciones.includes(`${nota}: los ids van en a-z, 0-9 y _.`)) {
          this.reparaciones.push(`${nota}: los ids van en a-z, 0-9 y _.`);
        }
      }
      if (this.nodos.has(leida.ident) && this.pila.some(([s, i]) => s < relativa && i === leida!.ident)) {
        // Por la sangría va dentro de otro nodo con su mismo id: es otro y se numera.
        const viejo = leida.ident;
        let n = 2;
        while (this.nodos.has(`${viejo}_${n}`)) n++;
        leida.ident = `${viejo}_${n}`;
        this.reparaciones.push(`${viejo} va dentro de otro ${viejo}: el de dentro se llama ${leida.ident}.`);
      }
      if (leida.ident === 'root' && this.nodos.has('root')) this.vuelveAEmpezar = true;
      if (this.esOtroNodo(leida, padre, alMargen)) {
        const viejo = leida.ident;
        let n = 2;
        while (this.nodos.has(`${viejo}_${n}`) || this.alias.formas.has(`${viejo}_${n}`)) n++;
        leida.ident = `${viejo}_${n}`;
        this.reparaciones.push(`Línea ${this.n} (${viejo}): el id ya es de otro nodo; éste se llama ${leida.ident}.`);
      }
      if (padre !== null && padre !== leida.ident && !alMargen) {
        let nota: string | null;
        const caja = this.entrarEnRecolocado(padre, relativa, leida.ident);
        if (caja !== null) sangriaReparada = true;
        const escrito: string = caja ?? padre;
        [padre, nota] = this.padreQueAdmite(escrito, leida.ident);
        if (nota) {
          this.recolocar(escrito, leida.ident, relativa, leida.componente);
          sangriaReparada = true;
          const reparacion = this.compat !== '1.0' ? `Línea ${this.n} (${leida.ident}): ${nota}` : nota;
          if (!this.reparaciones.includes(reparacion)) this.reparaciones.push(reparacion);
        }
      }
      titulo = this.tituloEncima(leida, padre, alMargen);
      const textos: TextoSuelto[] = [];
      const quitados: ValorQuitado[] = [];
      nodo = nodoDe(leida, this.catalogo, this.tabla, { reparaciones: this.reparaciones, tolerar: this.tolera, avisarProps: parciales(this.compat), siEnEsquema: !parciales(this.compat), textos, quitados });
      for (const q of quitados) this.quitados.push({ ...q, line: this.n, source: strip(linea) });
      this.textosSueltos.set(nodo.id, textos);
      this.hayTextos = this.hayTextos || textos.length > 0;
      if (this.compat !== '1.0') this.anotarSangria(relativa, nodo.id, padre, sangriaReparada);
      if (this.compat !== '1.0' || this.catalogo.version === '1.1') this.poner(this.lineasDeNodos, nodo.id, this.n);
      if (this.nodos.has(leida.ident)) {
        if (pyEq(this.nodos.get(leida.ident), nodo)) {
          this.apilar(relativa, leida.ident);  // la misma línea otra vez: sólo cuenta su sitio
          if (titulo !== null) {
            this.poner(this.nodos, titulo.id, titulo);
            this.colgar(padre, titulo.id, alMargen);
          }
          this.colgar(padre, leida.ident, alMargen);
          return this.publicar();
        }
        // La última línea de un id gana (también en el reintento).
        if (!this.reintentado) this.reparaciones.push(`${leida.ident} va dos veces: vale la línea ${this.n}.`);
        this.quitar(this.nodos, leida.ident);        // vuelve a entrar al final, en el orden de llegada
        arbol = null;                          // el de antes podía nombrar hijos
      }
    } catch (exc) {
      if (!(exc instanceof ErrorDeLinea)) throw exc;
      if (this.compat !== '1.0' && leida === null && looksLikeProse(linea, this.tabla)) {
        this.base = baseAnterior;
        this.reparaciones.push(`Línea ${this.n}: se descarta texto dentro del bloque.`);
        this.arbol = arbol;
        return [];
      }
      this.diagnosticos.push(diag(this.n, exc.ident, exc.motivo));
      if (this.primero === null) this.primero = '';
      if (exc.ident === 'root' || ROOT_LINEA.test(strip(linea))) this.root_rechazado = true;
      if (leida !== null && leida.tipo === 'alta' && !this.nodos.has(leida.ident)) {
        for (const h of leida.hijos) this.anadir(this.hijos_rechazados, h);
      }
      if (this.compat !== '1.0' && leida === null) for (const h of hijosDelTexto(linea)) this.anadir(this.hijos_rechazados, h);
      // Lo que va más adentro que una línea rechazada cuelga de ella (y tampoco se ve), no de su abuelo.
      const fallido = leida?.ident ?? (this.compat !== '1.0' ? exc.ident : null);
      const ident = fallido !== null && !this.nodos.has(fallido) ? fallido : null;
      if (this.compat !== '1.0') {
        if (leida === null && ident !== null) this.anadir(this.huecosDeSintaxis, ident);
        const anterior = this.rechazos.get(this.n - 1);
        const id = ident ?? (exc.ident === null && /^[\s]*[\[\]{}",]/.test(linea) ? anterior?.id : undefined);
        // Un nodo al que se le cambió el id se pide ya con el nuevo.
        const source = this.tolera && id && id === leida?.ident ? strip(linea).replace(/^\S+/, (escrito) =>
          (new RegExp(`^${reEscape(escrito)}_\\d+$`).test(id) ? id : escrito)) : strip(linea);
        if (id) this.poner(this.rechazos, this.n, { id, source,
          children: leida?.hijos ?? (ident === null ? anterior?.children : undefined) ?? null });
        if (ident !== null && padre !== null && padre !== ident && !alMargen) {
          // Su hueco queda donde iría la línea corregida: nunca dentro de un nodo que no admite hijos.
          try {
            const escrito: string = this.entrarEnRecolocado(padre, relativa, ident) ?? padre;
            const [sitio, nota] = this.padreQueAdmite(escrito, ident);
            padre = sitio;
            if (nota) this.recolocar(escrito, ident, relativa, leida?.componente ?? splitWs(linea)[1] ?? '');
            if (nota) this.reparaciones.push(`Línea ${this.n} (${ident}): ${nota}`);
          } catch (otro) {
            if (!(otro instanceof ErrorDeLinea)) throw otro;
            padre = null;
          }
        }
      }
      this.apilar(relativa, ident);
      if (ident !== null && padre !== null && padre !== ident) this.colgar(padre, ident, alMargen);
      return [];
    }
    if (titulo !== null) {
      this.poner(this.nodos, titulo.id, titulo);
      this.poner(this.titulos, nodo.id, titulo.id);
      if (this.compat !== '1.0') this.poner(this.lineasDeNodos, titulo.id, this.n);
      this.colgar(padre, titulo.id, alMargen);
      this.reparaciones.push(`${nodo.id}: ${nodo.component} no lleva título; `
        + `${dumps(titulo.props!.text, { ensureAscii: false })} va encima, como ${titulo.id}.`);
    }
    // Un nodo que no estaba, del que nadie esperaba nada y sin cambios en la regla del margen: basta con añadirlo.
    const habiaSangria = this.con_sangria;
    const nuevo = titulo === null && !this.nodos.has(nodo.id) && !this.colgaba(nodo.id);
    this.poner(this.nodos, nodo.id, nodo);
    if (this.primero === null) this.primero = nodo.id;
    this.apilar(relativa, nodo.id);
    if (arbol !== null && nuevo && this.con_sangria === habiaSangria) {
      const sitio = this.sitioDe(arbol, nodo, alMargen && !this.con_sangria ? null : padre);
      if (sitio !== null) {
        this.arbol = arbol;
        this.ampliar(arbol, nodo, sitio);
      }
    }
    this.colgar(padre !== nodo.id ? padre : null, nodo.id, alMargen);
    if (this.compat !== '1.0') this.sacarHijos(nodo.id);
    return this.publicar();
  }

  /** Lectura 1.3: si una línea con un id que ya existe es otro nodo y no la misma línea reescrita. Cada uno cuelga de su
   * sitio por la sangría y cambia el padre, el componente o el texto con que se reconoce. */
  private esOtroNodo(leida: Linea, padre: string | null, alMargen: boolean): boolean {
    const id = leida.ident;
    const antes = this.nodos.get(id);
    if (!this.tolera || this.vuelveAEmpezar || antes === undefined || id === 'root' || padre === null || padre === id || alMargen) return false;
    const suyo = [...this.implicitos].find(([, hijos]) => hijos.includes(id))?.[0];
    if (suyo === undefined || this.al_margen.has(id) || [...this.nodos.values()].some((n) => hijosDe(n).includes(id))) return false;
    if (leida.componente !== antes.component) return true;
    const ficha = this.tabla.get(antes.component);
    const claves = [ficha?.posicional, 'name', 'title', 'text', 'label'].filter((k): k is string => typeof k === 'string');
    const valor = (k: string) => (k === ficha?.posicional && leida.hay_posicional ? leida.posicional : leida.props[k]);
    const comunes = claves.filter((k) => valor(k) !== undefined && antes.props?.[k] !== undefined);
    // Sin un texto con que reconocerlas (dos tablas, dos gráficas), son la misma si traen lo mismo.
    const distinto = comunes.length ? comunes.some((k) => !pyEq(valor(k), antes.props![k])) : !pyEq(condicionLeida(leida.props, ficha), antes.props ?? {});
    return distinto || padre !== suyo;
  }

  /** Lo que esperaba dentro de `id` cuando su línea no valía, si al final es un componente sin hijos, va detrás. */
  private sacarHijos(id: string): void {
    const hijos = this.implicitos.get(id);
    if (!hijos?.length || this.tabla.get(this.nodos.get(id)!.component)?.hijos !== false) return;
    this.quitar(this.implicitos, id);
    const lista = [...this.implicitos].find(([, otros]) => otros.includes(id));
    const padre = lista?.[0] ?? [...this.nodos.values()].find((n) => hijosDe(n).includes(id))?.id ?? null;
    for (const hijo of hijos) {
      if (padre === null || this.nodos.has(padre)) this.quitar(this.hijos_rechazados, hijo);
      if (this.al_margen.has(id)) this.anadir(this.al_margen, hijo);
      this.poner(this.padresPorSangria, hijo, padre);
      if (padre !== null) {
        this.reparaciones.push(`Línea ${this.lineasDeNodos.get(hijo) ?? this.n} (${hijo}): ${hijo} iba dentro de ${id}, `
          + `que no admite hijos: va detrás, en ${padre}.`);
      }
    }
    if (lista) {
      const k = lista[1].indexOf(id) + 1;
      this.poner(this.implicitos, lista[0], [...lista[1].slice(0, k), ...hijos, ...lista[1].slice(k)]);
    } else if (padre !== null) this.poner(this.implicitos, padre, [...hijos, ...(this.implicitos.get(padre) ?? [])]);
  }

  private anotarSangria(relativa: number, id: string, padre: string | null, reparada: boolean): void {
    const anterior = this.padresPorSangria.get(id);
    const nivelPadre = [...this.pila].reverse().find(([, i]) => i === padre)?.[0];
    if (!reparada && relativa > 0 && nivelPadre !== undefined && relativa !== nivelPadre + 2) {
      this.reparaciones.push(`Línea ${this.n} (${id}): sangría ambigua, se lee bajo ${padre}.`);
    }
    if (anterior !== undefined && anterior !== padre) {
      this.reparaciones.push(`Línea ${this.n} (${id}): la sangría cambia el padre de ${anterior ?? 'ninguno'} a ${padre ?? 'ninguno'}.`);
    }
    this.poner(this.padresPorSangria, id, padre);
  }

  /** `p_turno "En turno"` se lee como un Card con ese título; `comida "Comidas" Panel …` pone el componente delante. */
  private conComponente(linea: string): string {
    const texto = strip(linea);
    const m = SIN_COMPONENTE.exec(texto);
    if (!m) return linea;
    const [, ident, cita, comp, resto] = m;
    let nuevo: string;
    let nota: string;
    if (comp !== undefined && this.tabla.has(comp) && (!resto || isSpace(resto[0]))) {
      nuevo = `${ident} ${comp} ${cita}${resto}`;
      nota = `${ident}: ${comp} iba detrás del texto.`;
    } else if (comp === undefined && !strip(resto) && this.tabla.has('Card')) {
      nuevo = `${ident} Card ${cita}`;
      nota = `${ident}: sin componente; con su texto, se lee como Card.`;
    } else {
      return linea;
    }
    this.reparaciones.push(nota);
    return linea.slice(0, linea.length - lstrip(linea).length) + nuevo;
  }

  /** Una línea con sangría que empieza por un componente del catálogo, sin id: se le pone uno (`grid_1`). */
  private conId(linea: string, relativa: number): string {
    const texto = strip(linea);
    const comp = emparejar(COMP, texto, 0);
    if (relativa <= 0 || !comp || !this.tabla.has(comp[0]) || (fin(comp) < texto.length && !' \t"'.includes(texto[fin(comp)]))) {
      return linea;
    }
    const base = comp[0].toLowerCase();
    let k = 1;
    while (this.nodos.has(`${base}_${k}`) || this.alias.formas.has(`${base}_${k}`)) k++;
    const ident = `${base}_${k}`;
    this.reparaciones.push(`Una línea ${comp[0]} sin id: se llama ${ident}.`);
    return linea.slice(0, linea.length - lstrip(linea).length) + ident + ' ' + texto;
  }

  private visible(): [string[], Map<string, string[]>, Map<string, UINode>] {
    const orden: string[] = [];
    const hijos = new Map<string, string[]>();
    let extra: [string, string] | null = null;
    if (this.provisional.size && this.provisional_padre !== null) {
      extra = [this.provisional_padre, this.provisional.keys().next().value as string];
    }
    // Los huecos de sintaxis guardan su lugar para reintentar. Los hermanos listos siguen llegando al renderizador.
    const nodos = this.materializar(new Map([...this.provisional, ...this.nodos]), extra, this.compat !== '1.0');
    const recorrer = (ident: string, profundidad: number) => {
      orden.push(ident);
      hijos.set(ident, []);
      for (const hijo of hijosDe(nodos.get(ident))) {
        if (!nodos.has(hijo) || hijos.has(hijo) || profundidad >= this.catalogo.max_profundidad) break;
        hijos.get(ident)!.push(hijo);
        recorrer(hijo, profundidad + 1);
      }
    };
    if (nodos.has('root')) recorrer('root', 0);
    return [orden, hijos, nodos];
  }

  /** `publicar` recorriendo todo: la 1.0, y las pantallas con textos sueltos. */
  private publicarTodo(): UINode[] {
    const [orden, hijos, nodos] = this.visible();
    const salida: UINode[] = [];
    for (const ident of orden) {
      let nodo = nodos.get(ident)!;
      if (tiene(nodo, 'children')) nodo = conHijos(nodo, [...hijos.get(ident)!]);
      if (!pyEq(this.publicado.get(ident) ?? null, nodo)) {
        salida.push(nodo);
        this.publicado.set(ident, nodo);
      }
    }
    return salida;
  }

  /** Si algún nodo espera a `id` entre los que le cuelgan por la sangría, o `id` espera hijos. */
  private colgaba(id: string): boolean {
    if (this.implicitos.get(id)?.length || this.huecosDeSintaxis.has(id)) return true;
    for (const hijos of this.implicitos.values()) if (hijos.includes(id)) return true;
    return false;
  }

  /** Los hijos que la sangría añade a `nodo`, en la forma en que se publican. */
  private cuelgan(nodo: UINode, nodos: Map<string, UINode>, nombra: Map<string, string | null>, extra: [string, string] | null): string[] {
    const suyos = this.implicitos.get(nodo.id) ?? [];
    const lista = extra?.[0] === nodo.id ? [...suyos, extra[1]] : suyos;
    if (!lista.length || this.tabla.get(nodo.component)?.hijos === false) return [];
    return lista.filter((h) => !nombra.has(h) && (!this.huecosDeSintaxis.has(h) || nodos.has(h))
      && (this.con_sangria || !this.al_margen.has(h)));
  }

  /** Lo que se ve de `nodos` desde root. Un hijo que falta corta la lista: los de detrás esperan. */
  private recorrer(nodos: Map<string, UINode>, extra: [string, string] | null): Arbol {
    const nombra = new Map<string, string | null>();
    for (const [id, nodo] of nodos) for (const h of hijosDe(nodo)) nombra.set(h, nombra.has(h) ? null : id);
    const arbol: Arbol = { hijos: new Map(), nivel: new Map(), enteros: new Set(), conLista: new Set(), nombra };
    const visitar = (id: string, nivel: number) => {
      const nodo = nodos.get(id)!;
      const vistos: string[] = [];
      arbol.hijos.set(id, vistos);
      arbol.nivel.set(id, nivel);
      const todos = [...hijosDe(nodo), ...this.cuelgan(nodo, nodos, nombra, extra)];
      if (todos.length || tiene(nodo, 'children')) arbol.conLista.add(id);
      for (const hijo of todos) {
        if (!nodos.has(hijo) || arbol.hijos.has(hijo) || nivel >= this.catalogo.max_profundidad) return;
        vistos.push(hijo);
        visitar(hijo, nivel + 1);
      }
      arbol.enteros.add(id);
    };
    if (nodos.has('root')) visitar('root', 0);
    return arbol;
  }

  /** Dónde aparece en `arbol` un nodo que llega nuevo: en quién, o '' si todavía no se ve. Null si cambia algo más. */
  private sitioDe(arbol: Arbol, nodo: UINode, padre: string | null): { en: string; entero: boolean } | '' | null {
    const { id } = nodo;
    if (id === 'root' || arbol.hijos.has(id)) return null;
    const propios = hijosDe(nodo);
    for (const [k, h] of propios.entries()) {
      if (h === id || this.nodos.has(h) || arbol.nombra.has(h) || this.colgaba(h) || propios.indexOf(h) !== k) return null;
    }
    const nombrador = arbol.nombra.get(id);
    if (nombrador === null) return null;
    const en = nombrador ?? padre;
    if (en === null) return '';
    const vistos = arbol.hijos.get(en);
    if (vistos === undefined || arbol.nivel.get(en)! >= this.catalogo.max_profundidad) return vistos === undefined ? '' : null;
    const suyo = this.nodos.get(en)!;
    if (nombrador === undefined) {
      if (this.tabla.get(suyo.component)?.hijos === false) return null;
      return arbol.enteros.has(en) ? { en, entero: true } : '';
    }
    // Va en la lista `>` de otro: se ve si es justo el que faltaba, y el siguiente también falta o no hay más.
    const lista = hijosDe(suyo);
    if (lista[vistos.length] !== id) return '';
    const sigue = lista[vistos.length + 1];
    if (sigue !== undefined) return this.nodos.has(sigue) ? null : { en, entero: false };
    return this.cuelgan(suyo, this.nodos, arbol.nombra, null).length ? null : { en, entero: true };
  }

  private ampliar(arbol: Arbol, nodo: UINode, sitio: { en: string; entero: boolean } | ''): void {
    for (const h of hijosDe(nodo)) arbol.nombra.set(h, nodo.id);
    if (sitio === '') return;
    const { en, entero } = sitio;
    arbol.hijos.get(en)!.push(nodo.id);
    arbol.conLista.add(en);
    if (entero) arbol.enteros.add(en);
    arbol.hijos.set(nodo.id, []);
    arbol.nivel.set(nodo.id, arbol.nivel.get(en)! + 1);
    if (tiene(nodo, 'children')) arbol.conLista.add(nodo.id);
    if (!hijosDe(nodo).length) arbol.enteros.add(nodo.id);
    this.tocados = [en, nodo.id];
  }

  /** Los nodos visibles que cambiaron desde la última publicación. */
  private publicar(): UINode[] {
    if (this.compat === '1.0' || this.hayTextos) return this.publicarTodo();
    const salida: UINode[] = [];
    const ver = (arbol: Arbol, nodo: UINode): UINode => (arbol.conLista.has(nodo.id) ? conHijos(nodo, [...arbol.hijos.get(nodo.id)!]) : nodo);
    const distinto = (nodo: UINode) => !pyEq(this.publicado.get(nodo.id) ?? null, nodo);
    const sacar = (nodo: UINode) => {
      if (!distinto(nodo)) return;
      salida.push(nodo);
      this.publicado.set(nodo.id, nodo);
    };
    const aMedias: UINode | undefined = this.provisional.values().next().value;
    const { arbol, tocados } = this;
    this.tocados = [];
    if (arbol !== null && (!aMedias || (!tocados.length && !this.colgaba(aMedias.id)))) {
      const sitio = aMedias ? this.sitioDe(arbol, aMedias, this.provisional_padre) : '';
      const ahora = sitio ? [sitio.en, aMedias!.id] : tocados;
      const otros = [...this.sucios].some((id) => !ahora.includes(id) && arbol.hijos.has(id) && distinto(ver(arbol, this.nodos.get(id)!)));
      if (sitio !== null && !otros) {
        if (sitio) {
          sacar(conHijos(this.nodos.get(sitio.en)!, [...arbol.hijos.get(sitio.en)!, aMedias!.id]));
          sacar(tiene(aMedias!, 'children') ? conHijos(aMedias!, []) : aMedias!);
        } else for (const id of ahora) sacar(ver(arbol, this.nodos.get(id)!));
        this.sucios = new Set(sitio ? ahora : []);
        return salida;
      }
    }
    this.arbol = this.recorrer(this.nodos, null);
    this.sucios = new Set();
    if (!aMedias) {
      for (const id of this.arbol.hijos.keys()) sacar(ver(this.arbol, this.nodos.get(id)!));
      return salida;
    }
    const extra: [string, string] | null = this.provisional_padre === null ? null : [this.provisional_padre, aMedias.id];
    const nodos = new Map([...this.provisional, ...this.nodos]);
    const todo = this.recorrer(nodos, extra);
    for (const id of todo.hijos.keys()) sacar(ver(todo, nodos.get(id)!));
    for (const id of this.arbol.hijos.keys()) if (distinto(ver(this.arbol, this.nodos.get(id)!))) this.sucios.add(id);
    return salida;
  }

  /** El árbol final (hijos que no llegaron, fuera) y los diagnósticos que quedan. */
  cerrar(): [UINode[], Diagnostic[]] {
    this.provisional = new Map();
    this.provisional_padre = null;
    if (strip(this.pendiente)) this.recibir(this.pendiente);
    for (const logica of this.ensamblador.cerrar()) this.logica(logica);
    this.pendiente = '';
    this.cerrado = true;
    const result = this.final();
    if (this.compat !== '1.0') this.resultado = result;
    return result;
  }

  private final(): [UINode[], Diagnostic[]] {
    const diagnosticos = [...this.diagnosticos];
    const nodos = this.materializar(new Map(this.nodos));
    if (this.compat !== '1.0' && !this.reintentado) {
      for (const [id, { parent }] of locations(nodos.values())) {
        const inferred = this.padresPorSangria.get(id);
        if (inferred && inferred !== parent && !this.al_margen.has(id)) {
          const note = `Línea ${this.lineasDeNodos.get(id)} (${id}): la lista de ${parent} prevalece sobre la sangría bajo ${inferred}.`;
          if (!this.reparaciones.includes(note)) this.reparaciones.push(note);
        }
      }
    }
    if (!nodos.has('root')) {
      const intento = this.nodos.has('root') || this.root_rechazado || diagnosticos.some((d) => d.id === 'root');
      const motivo = intento ? 'Falta root.' : this.repararRoot(nodos);
      if (motivo) {
        diagnosticos.push(diag(null, 'root', motivo));
        return [[], diagnosticos];
      }
    }
    const orden = new Set<string>();
    const salida = new Map<string, UINode>();
    const recorrer = (ident: string, profundidad: number) => {
      orden.add(ident);
      const nodo = nodos.get(ident)!;
      const presentes: string[] = [];
      for (const hijo of hijosDe(nodo)) {
        if (orden.has(hijo)) {
          diagnosticos.push(diag(null, hijo, enDosSitios(hijo)));
        } else if (!nodos.has(hijo)) {
          if (!diagnosticos.some((d) => d.id === hijo)) {
            diagnosticos.push(diag(null, hijo, `Falta la línea de ${hijo} (hijo de ${ident}).`));
          }
        } else if (profundidad + 1 >= this.catalogo.max_profundidad) {
          diagnosticos.push(diag(null, hijo, 'Demasiada profundidad.'));
        } else {
          presentes.push(hijo);
          recorrer(hijo, profundidad + 1);
        }
      }
      salida.set(ident, tiene(nodo, 'children') ? conHijos(nodo, presentes) : nodo);
    };
    recorrer('root', 0);
    for (const ident of nodos.keys()) {
      if (!salida.has(ident)) diagnosticos.push(diag(null, ident, sinColgar(ident)));
    }
    // Al quitar un `si` se pierde lo escrito: se guarda por si el campo que le falta llega en el reintento.
    if (ampliada(this.compat)) {
      for (const [id, { props }] of this.nodos) if (props && tiene(props, 'si')) this.condiciones.set(id, deepCopy(props.si));
    }
    const notas = [...(ampliada(this.compat) ? referenciasPorId(salida, this.catalogo) : []),
      ...filtrosQueCasan(salida, this.catalogo.version, ampliada(this.compat)), ...siQueVale(salida, ampliada(this.compat))];
    for (const nota of notas) if (!this.reparaciones.includes(nota)) this.reparaciones.push(nota);
    if (this.catalogo.version === '1.1') {
      for (const { select, message } of querySelectErrors(salida.values(), this.catalogo.tools, (c) => this.catalogo.queryProps(c))) {
        diagnosticos.push(diag(this.lineasDeNodos.get(select) ?? null, select, message));
      }
    }
    return [[...orden].map((i) => salida.get(i)!), diagnosticos];
  }

  /** Un alta sin `root`: la primera línea, si es un contenedor que no cuelga de nadie, pasa a llamarse root; si no,
   * un Stack vertical envuelve los nodos de primer nivel. '' si lo hizo, o el diagnóstico. */
  private repararRoot(nodos: Map<string, UINode>): string {
    const viejo = rootRenombrado(nodos, this.catalogo, this.primero || '', this.hijos_rechazados);
    if (viejo === null) return this.envolverEnRoot(nodos);
    const nodo = nodos.get(viejo)!;
    nodos.delete(viejo);
    nodos.set('root', { ...nodo, id: 'root' });
    const aviso = `Faltaba root: ${viejo} va primero, no cuelga de nadie y es un contenedor; pasa a llamarse root.`;
    if (!this.reparaciones.includes(aviso)) this.reparaciones.push(aviso);
    return '';
  }

  private envolverEnRoot(nodos: Map<string, UINode>): string {
    const [root, motivo] = rootQueEnvuelve(nodos, this.catalogo, this.hijos_rechazados);
    if (root === null) return motivo;
    nodos.set('root', root);
    const aviso = 'Faltaba root: un Stack vertical envuelve ' + root.children!.join(', ') + '.';
    if (!this.reparaciones.includes(aviso)) this.reparaciones.push(aviso);
    return '';
  }

  /** Lo que se le pide al modelo, una vez: sólo esas líneas o, si el bloque usa la sangría, el bloque entero. */
  peticion(diagnosticos: Diagnostic[]): string {
    if (this.compat !== '1.0') return patchRequest(this.lineasRechazadas(diagnosticos));
    if (this.con_sangria) {
      return 'Reescribe el bloque entero de PACAI UI Lang, con su sangría, corrigiendo esto:\n'
        + diagnosticos.map((d) => '- ' + textoDe(d)).join('\n');
    }
    return 'Rehaz sólo estas líneas de PACAI UI Lang, sin repetir las que ya valen:\n'
      + diagnosticos.map((d) => '- ' + textoDe(d)).join('\n');
  }

  /** 1.5: los valores que se quitaron y siguen sin estar en la pantalla. */
  valoresQuitados(): Array<ValorQuitado & { line: number; source: string }> {
    const vistos = new Map((this.resultado?.[0] ?? []).map((nodo) => [nodo.id, nodo]));
    return this.quitados.filter(({ id, prop, line }) => this.lineasDeNodos.get(id) === line && vistos.has(id) && !tiene(vistos.get(id)!.props ?? {}, prop));
  }

  /** 1.5: los nodos que cuelgan de dos sitios o de ninguno. Se pide la línea de quien los lleva. `peticion` no lo incluye: está fijado en
   * los vectores. */
  peticionDeSitios(diagnosticos: Diagnostic[]): string {
    if (!ampliada(this.compat)) return '';
    const nodos = [...this.materializar(this.nodos).values()];
    const colgados = new Set(nodos.flatMap(hijosDe));
    const buenos = locations(this.resultado?.[0] ?? []);
    const sueltos = diagnosticos.filter((d) => d.line === null && d.id !== null && d.message === sinColgar(d.id)).map((d) => d.id!);
    const sinPadre = sueltos.filter((id) => !colgados.has(id));
    const pedidos = [
      ...new Set(diagnosticos.filter((d) => d.line === null && d.id !== null && d.message === enDosSitios(d.id)).flatMap(({ id }) =>
        nodos.filter((nodo) => hijosDe(nodo).includes(id!) && buenos.get(id!)?.parent !== nodo.id)
          .map((nodo) => `- ${id} is already in another place of the screen: write the line of ${nodo.id} without ${id} in its > list.`))),
      ...(sinPadre.length ? sinPadre : sueltos).map((id) => `- ${id} is not in any > list that starts at root: write the line of the node that `
        + `contains it, with ${id} in its > list.`)];
    return pedidos.length ? 'Some nodes are not in their place. Return only these lines, complete and with the same IDs. '
      + `The rest of the screen is kept: do not write it again.\n${pedidos.join('\n')}` : '';
  }

  /** 1.5: la lista de hijos de un nodo que ya valía, como la deja la corrección. No suelta a ninguno de los que ya se ven. */
  private listasCorregidas(correccion: LineaCorregida[], pendientes: Map<string, RetryLine>, publicados: Map<string, UINode>,
    padres: Map<string, { parent: string }>): Map<string, string[]> {
    const salida = new Map<string, string[]>();
    const escritas = new Set(correccion.map((l) => l.id));
    for (const { id, raw } of correccion) {
      const nodo = this.nodos.get(id);
      if (!nodo || pendientes.has(id) || salida.has(id)) continue;
      let linea: Linea;
      try {
        linea = leerLinea(this.conComponente(raw));
      } catch (error) {
        if (error instanceof ErrorDeLinea) continue;
        throw error;
      }
      if (linea.tipo !== 'alta' || !this.tabla.get(nodo.component)?.hijos) continue;
      const previos = hijosDe(nodo);
      const dichos = unicos([...linea.hijos, ...correccion.filter((l) => l.padre === id).map((l) => l.id)]);
      const suyo = (h: string) => padres.get(h)?.parent === id;
      const vale = (h: string) => h !== id && h !== 'root' && (suyo(h) || (!publicados.has(h) && (this.nodos.has(h) || escritas.has(h))));
      const hijos = dichos.filter(vale);
      const firmes = previos.filter(suyo);
      const lista = firmes.every((h) => hijos.includes(h)) ? hijos : [...firmes, ...hijos.filter((h) => !firmes.includes(h))];
      if (!pyEq(lista, previos)) salida.set(id, lista);
    }
    return salida;
  }

  /** Las líneas que manda el modelo tras `peticion`, una sola vez. */
  reintentar(texto: string): [UINode[], Diagnostic[]] {
    if (this.reintentado) throw new Error('Sólo se pide una vez.');
    this.reintentado = true;
    this.arbol = null;
    this.diario = null;
    if (this.compat !== '1.0') return this.parcheDeReintento(texto);
    if (this.con_sangria) {
      this.nodos = new Map();
      this.lineasDeNodos.clear();
      this.reparaciones = [];
      this.hijos_rechazados = new Set();
      this.root_rechazado = false;
      this.primero = null;
      this.n = 0;
    }
    this.empezarSangria();
    this.alias = new Alias();                  // el reintento reenvía el bloque entero
    this.diagnosticos = [];
    for (const linea of splitlines(texto)) this.linea(linea);
    return this.final();
  }

  /** Los hijos de una línea rechazada: los que se leyeron o, si no se leyó, los conocidos del final de su texto. */
  private hijosRechazados(): Map<string, { children: string[]; leidos: boolean }> {
    const conocidos = new Set([...this.nodos.keys(), ...[...this.rechazos.values()].map((r) => r.id)]);
    const salida = new Map<string, { children: string[]; leidos: boolean }>();
    for (const { id, children, source } of this.rechazos.values()) {
      const previo = salida.get(id);
      if (previo?.leidos || (previo?.children.length && !children?.length)) continue;
      salida.set(id, { children: children ?? hijosDelTexto(source).filter((h) => h !== id && conocidos.has(h)), leidos: children !== null });
    }
    return salida;
  }

  private lineasRechazadas(diagnosticos: Diagnostic[]): RetryLine[] {
    const nodos = new Map(this.nodos);
    for (const [id, { children }] of this.hijosRechazados()) {
      if (!nodos.has(id)) nodos.set(id, { id, component: '', children });
    }
    const lugares = locations(this.materializar(nodos).values());
    return diagnosticos.flatMap((error): RetryLine[] => {
      const rechazo = error.line === null ? undefined : this.rechazos.get(error.line);
      const id = rechazo?.id ?? error.id;
      if (!id || this.nodos.has(id) || (!rechazo && !lugares.has(id))) return [];
      return [{ line: error.line, id, source: rechazo?.source, error: error.message,
        parent: null, position: null, ...lugares.get(id) }];
    });
  }

  private parcheDeReintento(texto: string): [UINode[], Diagnostic[]] {
    const [publicadosAntes, originales] = this.resultado ?? this.cerrar();
    const pendientes = new Map(this.lineasRechazadas(originales).map((linea) => [linea.id, linea]));
    const publicados = new Map(publicadosAntes.map((nodo) => [nodo.id, nodo]));
    const padresPublicados = locations(publicados.values());
    const rechazados = this.hijosRechazados();
    const correccion = lineasCorregidas(unirLineas(texto, this.catalogo, this.tabla).lineas);
    const recuperados = new Map<string, UINode>();
    const errores = new Map<string, Diagnostic>();
    // Las reparaciones dependientes del árbol pueden modificar props. Trabajan en una copia del alta.
    this.nodos = deepCopy(this.nodos);
    for (const [id, si] of this.condiciones) {
      const nodo = this.nodos.get(id);
      if (nodo?.props) nodo.props.si = si;
    }
    // Un nodo ya publicado no cambia de padre por el reintento.
    const puedeLlevar = (id: string, hijo: string) => hijo !== id && (padresPublicados.get(hijo)?.parent ?? id) === id
      && !(hijo === 'root');
    const leer = (id: string, raw: string): void => {
      const linea = leerLinea(this.conComponente(raw));
      if (linea.tipo !== 'alta') throw new ErrorDeLinea('Un reintento lleva la línea entera del nodo.', id);
      const original = rechazados.get(id);
      const escritos = linea.hijos.filter((h) => puedeLlevar(id, h));
      const previos = (original?.children ?? []).filter((h) => puedeLlevar(id, h));
      const manda = original?.leidos || !escritos.length;
      const opciones = [manda ? hijosCorregidos(previos, escritos) : escritos];
      if (previos.length) opciones.push(escritos);   // la lista original podía ser justo el error
      const lista = [...this.implicitos].find(([, hijos]) => hijos.includes(id));
      const titulo = recuperados.has(id) ? null : this.tituloEncima(linea, lista?.[0] ?? null, this.al_margen.has(id));
      let fallo: ErrorDeLinea | null = null;
      for (const hijos of opciones) {
        const notas: string[] = [];
        const textos: TextoSuelto[] = [];
        try {
          const nodo = nodoDe({ ...linea, hijos, operador: hijos.length ? '>' : null }, this.catalogo, this.tabla,
            { reparaciones: notas, tolerar: this.tolera, avisarProps: parciales(this.compat), siEnEsquema: !parciales(this.compat), textos });
          this.textosSueltos.set(id, textos);
          for (const nota of notas) if (!this.reparaciones.includes(nota)) this.reparaciones.push(nota);
          recuperados.set(id, nodo);
          this.nodos.set(id, nodo);
          if (titulo && lista) {
            this.nodos.set(titulo.id, titulo);
            this.titulos.set(id, titulo.id);
            this.lineasDeNodos.set(titulo.id, pendientes.get(id)?.line ?? Infinity);
            lista[1].splice(lista[1].indexOf(id), 0, titulo.id);
            if (this.al_margen.has(id)) this.al_margen.add(titulo.id);
            this.reparaciones.push(`${id}: ${nodo.component} no lleva título; `
              + `${dumps(titulo.props!.text, { ensureAscii: false })} va encima, como ${titulo.id}.`);
          }
          return;
        } catch (error) {
          if (!(error instanceof ErrorDeLinea)) throw error;
          if (fallo === null || fallo === undefined) fallo = error;
        }
      }
      throw fallo!;
    };
    for (const { id, raw } of correccion) {
      const pendiente = pendientes.get(id);
      if (!pendiente || recuperados.has(id)) continue;
      try {
        leer(id, raw);
        errores.delete(id);
      } catch (error) {
        if (!(error instanceof ErrorDeLinea)) throw error;
        errores.set(id, diag(pendiente.line, id, error.motivo));
      }
    }
    const listas = ampliada(this.compat) && originales.some((error) => error.line === null)
      ? this.listasCorregidas(correccion, pendientes, publicados, padresPublicados) : new Map<string, string[]>();
    for (const [id, hijos] of listas) {
      const { children: _, ...nodo } = this.nodos.get(id)!;
      this.nodos.set(id, hijos.length ? conHijos(nodo, hijos) : nodo);
    }
    if (!recuperados.size && !listas.size) return [publicadosAntes, originales.map((error) => errores.get(error.id ?? '') ?? error)];
    // Los nodos que la corrección añade valen si cuelgan de una línea corregida, por su lista o por la sangría.
    const nuevas = new Map(correccion.filter(({ id }) => !this.nodos.has(id) && !pendientes.has(id) && id !== 'root').map((l) => [l.id, l]));
    for (let sigue = true; sigue;) {
      sigue = false;
      const nombrados = new Set([...[...recuperados.values()].flatMap(hijosDe), ...[...listas.values()].flat()]);
      for (const [id, { raw, padre }] of nuevas) {
        const cuelga = padre !== null && recuperados.has(padre);
        if (!nombrados.has(id) && !cuelga) continue;
        nuevas.delete(id);
        sigue = true;
        try {
          leer(id, raw);
          if (!nombrados.has(id)) this.colgar(padre, id, false);
        } catch (error) {
          if (!(error instanceof ErrorDeLinea)) throw error;
          this.diagnosticos.push(diag(null, id, error.motivo));
        }
        break;
      }
    }
    for (const id of nuevas.keys()) this.reparaciones.push(`${id}: no se pidió en el reintento ni cuelga de una línea corregida; se ignora.`);
    for (const id of recuperados.keys()) this.sacarHijos(id);
    // Cada línea corregida y quien la recibe tienen que seguir valiendo juntos.
    for (const nodo of this.materializar(this.nodos).values()) {
      const fallos = this.catalogo.erroresDelNodo(nodo, !parciales(this.compat));
      if (!fallos.length) continue;
      const culpables = recuperados.has(nodo.id) ? [nodo.id] : hijosDe(nodo).filter((h) => recuperados.has(h));
      for (const id of culpables) {
        recuperados.delete(id);
        this.nodos.delete(id);
        errores.set(id, diag(pendientes.get(id)?.line ?? null, id, fallos.slice(0, 3).join('; ')));
      }
    }
    if (!recuperados.size && !listas.size) return [publicadosAntes, originales.map((error) => errores.get(error.id ?? '') ?? error)];
    const orden = (id: string) => pendientes.get(id)?.line ?? this.lineasDeNodos.get(id) ?? Infinity;
    this.nodos = new Map([...this.nodos].map(([id, nodo], i) => ({ id, nodo, linea: orden(id), i }))
      .sort((a, b) => (a.linea === b.linea ? a.i - b.i : a.linea - b.linea)).map(({ id, nodo }) => [id, nodo]));
    const primera = this.rechazos.get(1)?.id;
    if (this.primero === '' && !publicados.size && primera && recuperados.has(primera)) this.primero = primera;
    this.diagnosticos = this.diagnosticos.flatMap((error) => {
      const id = this.rechazos.get(error.line ?? 0)?.id ?? error.id ?? '';
      return recuperados.has(id) ? [] : [errores.get(id) ?? error];
    });
    const [nodos, diagnosticos] = this.final();
    const padresNuevos = locations(nodos);
    if (nodos.filter((nodo) => publicados.has(nodo.id)).length !== publicados.size ||
      [...padresPublicados].some(([id, slot]) => padresNuevos.get(id)?.parent !== slot.parent)) {
      return [publicadosAntes, [...originales, diag(null, null, 'El reintento cambiaría el padre de un nodo ya publicado.')]];
    }
    // Un nodo ya publicado sólo cambia por sus hijos nuevos o por una reparación del árbol (el filtro de una tabla recuperada).
    const estables = nodos.map((nodo) => (pyEq(publicados.get(nodo.id) ?? null, nodo) ? publicados.get(nodo.id)! : nodo));
    return [estables, diagnosticos];
  }
}

/** 1.5: lo que se pide por los valores que se quitaron. La pantalla ya se ve sin ellos. */
export function peticionDeValores(quitados: Array<ValorQuitado & { line: number; source: string }>): string {
  return patchRequest(quitados.map(({ id, line, source, error }) => ({ id, line, source, error, parent: null, position: null })))
    .replaceAll(' (parent: none):', ':');
}

/** Los nodos de `ids` con las props que trae la corrección; lo que no se lea o siga sin valer se queda como estaba. */
export function valoresCorregidos(nodos: Map<string, UINode>, ids: string[], respuesta: string, catalogo: Catalogo,
  compat: ReaderCompatibility): [Map<string, UINode>, string[]] {
  const salida = new Map<string, UINode>();
  const notas: string[] = [];
  const { lineas } = unirLineas(respuesta, catalogo, fichas(catalogo), true, (id) => nodos.has(id));
  for (const { id, raw } of lineasCorregidas(lineas)) {
    const antes = nodos.get(id);
    if (!antes || !ids.includes(id) || salida.has(id)) continue;
    const [cambio] = aplicarCambio(nodos, strip(raw), catalogo, compat, true);
    const nuevo = cambio?.nodos.get(id);
    if (!cambio || !nuevo || nuevo.component !== antes.component) continue;
    notas.push(...cambio.avisos);
    const { props: _, ...resto } = antes;
    const nodo: UINode = nuevo.props ? { ...resto, props: nuevo.props } : resto;
    if (!pyEq(antes, nodo)) salida.set(id, nodo);
  }
  return [salida, notas];
}

/** Un cambio rechazado conserva sus líneas aceptadas y sólo sustituye las señaladas por el lector. */
export function reintentoDeCambio(nodos: Map<string, UINode>, texto: string, diagnosticos: Diagnostic[], catalogo: Catalogo,
  compat: ReaderCompatibility) {
  const tabla = fichas(catalogo);
  const conocido = (id: string) => nodos.has(id);
  const unir = (x: string) => {
    const { lineas } = unirLineas(x, catalogo, tabla, true, parciales(compat) ? conocido : undefined);
    return ampliada(compat) ? entrecomillarCifras(lineas, conocido) : lineas;
  };
  const lineas = unir(texto);
  const parcial = parciales(compat) ? correccionParcial(lineas, diagnosticos, conocido, unir) : null;
  if (parcial && hayParciales(lineas, conocido, catalogo, true)) return parcial;
  const estructura = new Map(nodos);
  const posiciones = new Map<string, number>();
  const hijosEscritos = new Map<string, string[]>();
  for (const [index, raw] of lineas.entries()) {
    const id = normalizarId(splitWs(raw)[0]?.replace(/^[-~]/, '') ?? '');
    if (id) posiciones.set(id, index + 1);
    try {
      const linea = leerLinea(raw);
      if (linea.tipo !== 'alta') continue;
      hijosEscritos.set(linea.ident, linea.hijos);
      estructura.set(linea.ident, { id: linea.ident, component: linea.componente!, children: linea.hijos });
    } catch (error) {
      if (!(error instanceof ErrorDeLinea)) throw error;
      // Una línea ilegible conserva en la petición el sitio de los hijos que nombra su final.
      const children = hijosDelTexto(raw);
      if (id && children.length) estructura.set(id, { id, component: '', children });
    }
  }
  const lugares = locations([...hijosEscritos.keys()].map((id) => estructura.get(id)!).concat([...estructura.values()]));
  const diagnosticados = new Set(diagnosticos.filter((error) => error.line !== null).map((error) => error.id));
  const idsPorLinea = new Map(diagnosticos.filter((error) => error.line !== null && error.id).map((error) => [error.line!, error.id!]));
  const pendientes = diagnosticos.flatMap((error): RetryLine[] => {
    const source = error.line === null ? '' : strip(lineas[error.line - 1] ?? '');
    const idOriginal = error.id ?? (error.line !== null && /^[\[\]{}",]/.test(source) ? idsPorLinea.get(error.line - 1) : undefined);
    if (!idOriginal) return [];
    if (error.line !== null) idsPorLinea.set(error.line, idOriginal);
    const hijo = error.line === null ? hijosDe(estructura.get(idOriginal))
      .find((id) => error.message === faltaHijoEnCambio(idOriginal, id)) : undefined;
    if (hijo && diagnosticados.has(hijo)) return [];
    const id = hijo ?? idOriginal;
    const line = error.line ?? posiciones.get(id) ?? null;
    const lugar = lugares.get(id);
    if (line === null && (!lugar || nodos.has(id))) return [];
    return [{ line, id, source: line === null ? undefined : strip(lineas[line - 1] ?? ''), error: error.message,
      parent: null, position: null, ...lugar }];
  });
  return {
    request: patchRequest(pendientes),
    completar(respuesta: string): string {
      // Un bloque de líneas enteras que se corrige con líneas parciales.
      if (parcial && hayParciales(unir(respuesta), conocido, catalogo)) return parcial.completar(respuesta);
      const porId = new Map<string, RetryLine[]>();
      for (const linea of pendientes) {
        const slots = porId.get(linea.id);
        if (slots) slots.push(linea);
        else porId.set(linea.id, [linea]);
      }
      const completas = [...lineas];
      const correccion = lineasCorregidas(unir(respuesta));
      const esNuevo = (id: string) => !nodos.has(id) && !posiciones.has(id);
      const pedidos = new Set(porId.keys());
      const aceptadas = new Map<string, number>();   // id → su línea en `completas`
      const leer = (raw: string): Linea | null => {
        try {
          return leerLinea(raw);
        } catch (error) {
          if (!(error instanceof ErrorDeLinea)) throw error;
          return null;
        }
      };
      const conLista = (raw: string, leida: Linea, hijos: string[]): string => {
        const corte = leida.operador ? raw.lastIndexOf(leida.operador) : strip(raw).endsWith('>') ? raw.lastIndexOf('>') : raw.length;
        // En la 1.3, `aplicarCambio` pone detrás los nodos nuevos que cuelgan de un componente sin hijos.
        const admite = tabla.get(leida.componente ?? '')?.hijos !== false || (tolera(compat) && hijos.every((h) => !nodos.has(h)));
        return strip(raw.slice(0, corte)) + (hijos.length && admite ? ' > ' + hijos.join(',') : '');
      };
      const porSangria = (id: string) => correccion.filter((l) => l.padre === id && esNuevo(l.id)).map((l) => l.id);
      for (const { id, raw } of correccion) {
        const slots = porId.get(id);
        if (!slots?.length) continue;
        const [objetivo, ...fragmentos] = slots;
        const leida = leer(raw);
        if (!leida || (leida.tipo === 'baja' && !objetivo.source?.startsWith('-'))) continue;
        let corregida = strip(raw);
        if (leida.tipo === 'alta') {
          const escritos = unicos([...leida.hijos, ...porSangria(id)]);
          const originales = hijosEscritos.get(id);
          // La lista que se leyó bien manda: la corrección sólo puede reordenarla o añadir nodos nuevos. Si la línea no se
          // leyó, manda la de la corrección.
          const hijos = originales ? hijosCorregidos(originales, escritos.filter((h) => originales.includes(h) || esNuevo(h)))
            : escritos.length ? escritos
              : objetivo.line === null ? [] : hijosDelTexto(objetivo.source ?? '').length ? hijosDelTexto(objetivo.source ?? '')
                : hijosDe(nodos.get(id));
          corregida = conLista(corregida, leida, hijos);
        }
        porId.delete(id);
        aceptadas.set(id, objetivo.line === null ? completas.push(corregida) - 1 : objetivo.line - 1);
        completas[aceptadas.get(id)!] = corregida;
        for (const fragmento of fragmentos) {
          if (fragmento.line !== null && fragmento.line !== objetivo.line) completas[fragmento.line - 1] = '';
        }
      }
      // La línea del padre que la petición manda reescribir para colgar un nodo suelto: sólo cuenta su lista de hijos.
      // También el que colgaba de una línea que, ya corregida, no lo puede llevar.
      const colgados = new Set(completas.flatMap((raw) => leer(raw)?.hijos ?? []));
      const sueltos = new Set([...pendientes.map((l) => l.id), ...posiciones.keys()].filter((id) => !nodos.has(id)
        && (!colgados.has(id) || completas.some((raw) => {
          const padre = leer(raw);
          return padre?.hijos.includes(id) && tabla.get(padre.componente ?? '')?.hijos === false;
        }))));
      for (const { id, raw } of correccion) {
        if (pedidos.has(id) || esNuevo(id) || aceptadas.has(id)) continue;
        const leida = leer(raw);
        if (leida?.tipo !== 'alta') continue;
        const escritos = unicos([...leida.hijos, ...correccion.filter((l) => l.padre === id).map((l) => l.id)]);
        if (!escritos.some((h) => sueltos.has(h))) continue;
        const k = posiciones.has(id) ? posiciones.get(id)! - 1 : -1;
        const actual = k >= 0 ? completas[k] : aLang([nodos.get(id)!], tabla);
        const linea = leer(actual);
        if (linea?.tipo !== 'alta') continue;
        const hijos = hijosCorregidos(linea.hijos, escritos.filter((h) => linea.hijos.includes(h) || sueltos.has(h) || esNuevo(h)));
        aceptadas.set(id, k >= 0 ? k : completas.push('') - 1);
        completas[aceptadas.get(id)!] = conLista(actual, linea, hijos);
      }
      // Los nodos nuevos que cuelgan de una línea aceptada.
      for (let sigue = true; sigue;) {
        sigue = false;
        const nombrados = new Set([...aceptadas.values()].flatMap((k) => leer(completas[k])?.hijos ?? []));
        for (const { id, raw } of correccion) {
          if (!nombrados.has(id) || aceptadas.has(id) || !esNuevo(id) || pedidos.has(id)) continue;
          const leida = leer(raw);
          const hijos = unicos([...(leida?.hijos ?? []), ...porSangria(id)]).filter(esNuevo);
          aceptadas.set(id, completas.push(leida?.tipo === 'alta' ? conLista(raw, leida, hijos) : strip(raw)) - 1);
          sigue = true;
        }
      }
      return completas.join('\n');
    },
  };
}

function faltaHijoEnCambio(padre: string, hijo: string): string {
  return `${hijo} no existe (hijo de ${padre}).`;
}

/** Los espacios al principio de la línea; un tabulador cuenta como dos. */
export function sangria(linea: string): number {
  const blancos = linea.slice(0, linea.length - lstrip(linea, ' \t').length);
  return blancos.length + (blancos.match(/\t/g)?.length ?? 0);
}

/** `lectura_de_cambio`: `plano`, `pantalla` (la pantalla entera desde root con sangría) o `ambiguo`. */
export function lecturaDeCambio(lineas: Iterable<string>, catalogo: Catalogo, compat: ReaderCompatibility, nodos?: Map<string, UINode>):
  { tipo: 'plano' } | { tipo: 'pantalla'; rota?: boolean } | { tipo: 'ambiguo'; line: number; id: string | null } {
  const tabla = compat !== '1.0' ? fichas(catalogo) : null;
  const filas: Array<{ nivel: number; leida: Linea | null; line: number; id: string | null }> = [];
  let line = 0;
  const conocido = parciales(compat) && nodos ? (id: string) => nodos.has(id) : undefined;
  const unidas = tabla ? unirLineas([...lineas].join('\n'), catalogo, tabla, true, conocido).lineas : [...lineas];
  // Con líneas parciales la sangría sólo dice de quién cuelga una pieza nueva, salvo en una pantalla escrita desde root.
  if (conocido && !/^\s*root\s+[A-Z]/.test(unidas[0] ?? '') && hayParciales(unidas, conocido, catalogo)) return { tipo: 'plano' };
  for (const linea of unidas) {
    if (!strip(linea)) continue;
    line++;
    let leida: Linea | null;
    let id: string | null;
    try {
      leida = leerLinea(linea);
      id = leida.ident;
    } catch (exc) {
      if (!(exc instanceof ErrorDeLinea)) throw exc;
      if (tabla && looksLikeProse(linea, tabla)) continue;
      leida = null;
      id = exc.ident;
    }
    filas.push({ nivel: sangria(linea), leida, line, id });
  }
  if (!filas.length) return { tipo: 'plano' };
  const base = filas[0].nivel;
  if (!filas.some(({ nivel }) => nivel > base)) return { tipo: 'plano' };
  const primera = filas[0].leida;
  if (primera !== null && primera.tipo === 'alta' && primera.ident === 'root'
    && filas.every(({ leida }) => leida !== null && leida.tipo === 'alta' && !leida.operador)) {
    return { tipo: 'pantalla' };
  }
  // La pantalla entera con alguna línea que no se lee: también es una pantalla, y la corrección pide sólo esas líneas.
  if (compat !== '1.0' && filas[0].id === 'root' && filas.filter(({ nivel }) => nivel === base).length === 1
    && filas.every(({ leida }) => leida === null || (leida.tipo === 'alta' && !leida.operador))) {
    return { tipo: 'pantalla', rota: true };
  }
  const pila: Array<[number, Linea | null]> = [];
  for (const fila of filas) {
    const { leida } = fila;
    const s = Math.max(0, fila.nivel - base);
    while (pila.length && pila[pila.length - 1][0] >= s) pila.pop();
    if (pila.length && s) {
      const padre = pila[pila.length - 1][1];
      if (padre === null || leida === null || !padre.hijos.includes(leida.ident)) {
        return { tipo: 'ambiguo', line: fila.line, id: fila.id };
      }
    }
    pila.push([s, leida]);
  }
  return { tipo: 'plano' };
}

/** Cierre implícito de una línea a medias: el texto entre comillas que siga abierto y los corchetes y llaves. */
export function cerrarCola(texto: string): string {
  const pila: string[] = [];
  let comillas = false;
  let i = 0;
  while (i < texto.length) {
    const c = texto[i];
    if (comillas) {
      if (c === '\\') i++;
      else if (c === '"') comillas = false;
    } else if (c === '"') comillas = true;
    else if (c === '[' || c === '{') pila.push(c === '[' ? ']' : '}');
    else if ((c === ']' || c === '}') && pila.length && pila[pila.length - 1] === c) pila.pop();
    i++;
  }
  if (comillas) texto += (texto.endsWith('\\') && !texto.endsWith('\\\\') ? '\\' : '') + '"';
  return texto + pila.reverse().join('');
}

/** El id de la raíz con otro nombre en un alta sin `root`, o null. */
export function rootRenombrado(nodos: Map<string, UINode>, catalogo: Catalogo, primero: string,
  excluir: Set<string> = new Set()): string | null {
  if (!primero || primero === 'root' || !nodos.has(primero) || excluir.has(primero)) return null;
  if ([...nodos.values()].some((n) => hijosDe(n).includes(primero))) return null;
  const componente = nodos.get(primero)!.component;
  const contenedor = CON_HIJOS.has(componente) || truthy((catalogo.propios[componente] ?? {}).children);
  return contenedor ? primero : null;
}

/** El `root` Stack vertical que envuelve los nodos de primer nivel, o null y el diagnóstico para el modelo. */
export function rootQueEnvuelve(nodos: Map<string, UINode>, catalogo: Catalogo,
  excluir: Set<string> = new Set()): [UINode | null, string] {
  const hijos = new Set<string>();
  for (const nodo of nodos.values()) for (const h of hijosDe(nodo)) hijos.add(h);
  const primeros = [...nodos.keys()].filter((i) => !hijos.has(i) && !excluir.has(i) && i !== 'root');
  if (!primeros.length) return [null, 'Falta root.'];
  if (nodos.size >= catalogo.max_nodos) {
    return [null, `Falta root, y no cabe uno nuevo: la pantalla ya tiene ${catalogo.max_nodos} nodos (el máximo).`];
  }
  const root: UINode = { id: 'root', component: 'Stack', props: { direction: 'vertical' }, children: primeros };
  return catalogo.erroresDelNodo(root).length ? [null, 'Falta root.'] : [root, ''];
}

/** `traducir`: un alta completa de una vez. */
export function traducir(texto: string, catalogo: Catalogo): [UINode[], Diagnostic[], string[]] {
  const flujo = new Flujo(catalogo);
  flujo.alimentar(texto.endsWith('\n') ? texto : texto + '\n');
  const [nodos, diagnosticos] = flujo.cerrar();
  return [nodos, diagnosticos, flujo.reparaciones];
}

// -- cambios atómicos ---------------------------------------------------------------------------------------------
export interface Cambio {
  nodos: Map<string, UINode>;                    // la pantalla resultante
  actualizados: UINode[];                        // los nodos que van en el `patch`
  borrados: string[];
  avisos: string[];
}

function padresDe(nodos: Map<string, UINode>): Map<string, string[]> {
  const padres = new Map<string, string[]>();
  for (const [ident, nodo] of nodos) {
    for (const hijo of hijosDe(nodo)) {
      if (!padres.has(hijo)) padres.set(hijo, []);
      padres.get(hijo)!.push(ident);
    }
  }
  return padres;
}

/** Los ids que se dibujan: los que cuelgan de `root`, y `root`. */
function alcanzables(nodos: Map<string, UINode>): Set<string> {
  const vistos = new Set<string>();
  const pila = ['root'];
  while (pila.length) {
    const ident = pila.pop()!;
    if (vistos.has(ident) || !nodos.has(ident)) continue;
    vistos.add(ident);
    pila.push(...hijosDe(nodos.get(ident)));
  }
  return vistos;
}

function contar(xs: string[], x: string): number {
  return xs.filter((y) => y === x).length;
}

function unicos<T>(xs: Iterable<T>): T[] {
  return [...new Set(xs)];
}

/** `un_solo_padre`: un cambio no deja un nodo en dos sitios. Cambia `nodos` y devuelve lo movido y los fallos. */
export function unSoloPadre(antes: Map<string, UINode>, nodos: Map<string, UINode>,
  escritosIt: Iterable<string>): [Array<[string, string, string]>, Array<[string, string]>] {
  const escritos = new Set(escritosIt);
  const dibujados = alcanzables(nodos);
  const movidos: Array<[string, string, string]> = [];
  const fallos: Array<[string, string]> = [];
  const visibles = new Map([...nodos].filter(([i]) => dibujados.has(i)));
  for (const [hijo, todos] of padresDe(visibles)) {
    const nuevos = todos.filter((p) => escritos.has(p));
    if (nuevos.every((p) => contar(nuevos, p) <= contar(hijosDe(antes.get(p)), hijo))) continue;  // ninguno lo estrena
    if (nuevos.length > 1) {
      fallos.push([hijo, `${hijo} cuelga de más de un sitio (${unicos(nuevos).join(', ')}): déjalo en uno solo.`]);
    } else {
      for (const viejo of unicos(todos.filter((p) => !escritos.has(p)))) {
        const nodo = nodos.get(viejo)!;
        nodos.set(viejo, conHijos(nodo, hijosDe(nodo).filter((h) => h !== hijo)));
        movidos.push([hijo, viejo, nuevos[0]]);
      }
    }
  }
  if (!fallos.length) {
    for (const ident of sorted([...escritos].filter((i) => dibujados.has(i)))) {
      const vistos = new Set<string>();
      const pila = [...hijosDe(nodos.get(ident))];
      while (pila.length && !vistos.has(ident)) {
        const otro = pila.pop()!;
        if (!vistos.has(otro) && nodos.has(otro)) {
          vistos.add(otro);
          pila.push(...hijosDe(nodos.get(otro)));
        }
      }
      if (vistos.has(ident)) {
        fallos.push([ident, `${ident} queda dentro de sí mismo: un nodo no puede colgar de uno de los que lleva dentro.`]);
        break;                                   // los demás del mismo círculo dirían lo mismo
      }
    }
  }
  return [movidos, fallos];
}

/** `aplicar_cambio`: un bloque de cambios; una línea con sólo un id se tolera si da igual ignorarla que borrarlo. */
export function aplicarCambio(nodos: Map<string, UINode>, texto: string, catalogoDado: Catalogo,
  compat: ReaderCompatibility, repetido = false): [Cambio | null, Diagnostic[]] {
  const catalogo = catalogoDado.paraCondiciones(ampliada(compat));
  if (parciales(compat)) {
    const conocido = (id: string) => nodos.has(id);
    const { lineas: unidas, notas } = unirLineas(texto, catalogo, fichas(catalogo), true, conocido);
    const lineas = ampliada(compat) ? entrecomillarCifras(unidas, conocido) : unidas;
    if (!hayParciales(lineas, conocido, catalogo)) {
      const resultado = aplicarCambioUnido(lineas, nodos, catalogo, compat);
      resultado[0]?.avisos.unshift(...notas);
      if (resultado[0] !== null || !hayParciales(lineas, conocido, catalogo, true)) return resultado;
    }
    return aplicarParciales(lineas, notas, nodos, catalogo, compat, repetido);
  }
  if (compat !== '1.0') {
    const { lineas, notas } = unirLineas(texto, catalogo, fichas(catalogo), true);
    const resultado = aplicarCambioUnido(lineas, nodos, catalogo, compat);
    resultado[0]?.avisos.unshift(...notas);
    return resultado;
  }
  return aplicarCambioUnido(splitlines(texto), nodos, catalogo, compat);
}

/** Un cambio con líneas parciales: se resuelve a líneas enteras y pasa por la lectura de siempre. */
function aplicarParciales(lineas: string[], notas: string[], nodos: Map<string, UINode>, catalogo: Catalogo,
  compat: ReaderCompatibility, repetido: boolean): [Cambio | null, Diagnostic[]] {
  const { texto, ids, lineaDe, avisos, diagnosticos } = resolverParciales(lineas, nodos, catalogo, fichas(catalogo), repetido,
    ampliada(compat));
  const [cambio, otros] = aplicarCambioInterno(texto, nodos, catalogo, compat);
  const suyos = otros.map(({ line, id, message }): Diagnostic => {
    const ident = id ?? (line === null ? null : ids[line - 1]);
    return { line: (ident !== null ? lineaDe.get(ident) : undefined) ?? null, id: ident, message };
  });
  if (diagnosticos.length) {
    // Lo que no se lee por sí mismo se pide de una vez. El resto puede ser consecuencia de las líneas que faltan.
    const malas = new Set(diagnosticos.map((d) => d.line));
    const propios = suyos.filter((d, i) => otros[i].line !== null && !malas.has(d.line));
    return [null, [...diagnosticos, ...propios].sort((a, b) => (a.line ?? 0) - (b.line ?? 0))];
  }
  if (cambio === null) return [null, suyos];
  cambio.avisos.unshift(...notas, ...avisos);
  return [cambio, []];
}

function aplicarCambioUnido(lineas: string[], nodos: Map<string, UINode>, catalogo: Catalogo,
  compat: ReaderCompatibility): [Cambio | null, Diagnostic[]] {
  const sueltos = lineas.map((x, i) => [x, i] as const).filter(([x]) => ID_ENTERO.test(strip(x))).map(([, i]) => i);
  if (sueltos.length === 1 && nodos.has(strip(lineas[sueltos[0]]))) {
    const i = sueltos[0];
    const ident = strip(lineas[i]);
    const sin = aplicarCambioInterno([...lineas.slice(0, i), ...lineas.slice(i + 1)].join('\n'), nodos, catalogo, compat);
    const comoBaja = aplicarCambioInterno([...lineas.slice(0, i), '-' + ident, ...lineas.slice(i + 1)].join('\n'), nodos,
      catalogo, compat);
    if (sin[0] !== null && comoBaja[0] !== null && pyEq(sin[0].nodos, comoBaja[0].nodos)) {
      sin[0].avisos.unshift(`${ident}: una línea con sólo el id; da lo mismo ignorarla que borrarlo, y se ignora.`);
      return sin;
    }
  }
  return aplicarCambioInterno(lineas.join('\n'), nodos, catalogo, compat);
}

/** Lectura 1.3: una línea que no dice nada de sus hijos no los borra. Siguen los que tenía, menos los que el mismo cambio
 * borra o pone en otro sitio. Para vaciar un contenedor, la línea acaba en `>` o se borran con `-id`. */
function conservarHijos(nodos: Map<string, UINode>, escritos: Map<string, UINode>, sinLista: Set<string>, bajas: Set<string>,
  tabla: Map<string, Ficha>, avisos: string[]): void {
  const colocados = new Set([...escritos.values()].flatMap(hijosDe));
  for (const ident of sinLista) {
    const nodo = escritos.get(ident);
    if (nodo === undefined || tabla.get(nodo.component)?.hijos === false) continue;
    const quedan = hijosDe(nodos.get(ident)).filter((h) => !colocados.has(h) && !bajas.has(h));
    if (!quedan.length) continue;
    escritos.set(ident, conHijos(nodo, quedan));
    avisos.push(`${ident}: la línea no trae sus hijos; se quedan ${quedan.join(', ')}.`);
  }
}

function aplicarCambioInterno(texto: string, nodos: Map<string, UINode>, catalogo: Catalogo,
  compat: ReaderCompatibility): [Cambio | null, Diagnostic[]] {
  const tabla = fichas(catalogo);
  const diagnosticos: Diagnostic[] = [];
  const avisos: string[] = [];
  const ultimo = new Map<string, [number, UINode | null]>();   // id → (línea, nodo; null si la última fue una baja)
  const alias = new Alias(nodos.keys());
  const sinLista = new Set<string>();           // 1.3: líneas de alta que no dicen nada de sus hijos
  const textosDe = new Map<string, TextoSuelto[]>();   // 1.3: los textos de props que sobran, para dibujarlos dentro
  const detras = new Map<string, string[]>();   // 1.3: nodo sin hijos → los nuevos que colgaba de él, que van detrás
  const filas: Array<[number, string]> = [];
  for (const textoLinea of splitlines(texto)) {
    if (!strip(textoLinea)) continue;
    const k = (filas[filas.length - 1]?.[0] ?? 0) + 1;
    const bajas = compat !== '1.0' && VARIAS_BAJAS.test(strip(textoLinea))
      ? strip(textoLinea).split(',').map((b) => '-' + strip(b).replace(/^-\s*/, '')) : null;
    if (bajas) avisos.push(`Línea ${k}: ${bajas.join(', ')} se leen como una baja cada una.`);
    for (const fila of bajas ?? [textoLinea]) filas.push([k, fila]);
  }
  for (const [n, textoLinea] of filas) {
    let linea: Linea;
    let nodo: UINode | null;
    try {
      linea = leerLinea(textoLinea);
      for (const nota of alias.comprobar(linea)) {
        if (!avisos.includes(`${nota}: los ids van en a-z, 0-9 y _.`)) avisos.push(`${nota}: los ids van en a-z, 0-9 y _.`);
      }
      if (linea.tipo === 'cambio') {
        throw new ErrorDeLinea('Un cambio es la línea entera del nodo («id Comp …», con todos sus hijos tras >), '
          + 'sin ~ ni +>.', linea.ident);
      }
      sinLista.delete(linea.ident);
      detras.delete(linea.ident);
      if (tolera(compat) && linea.tipo === 'alta') {
        if (!linea.operador && !linea.lista_vacia) sinLista.add(linea.ident);
        if (linea.operador === '>' && tabla.get(linea.componente ?? '')?.hijos === false && linea.hijos.every((h) => !nodos.has(h))) {
          detras.set(linea.ident, linea.hijos);
          linea = { ...linea, operador: null, hijos: [] };
        }
      }
      const textos: TextoSuelto[] = [];
      nodo = linea.tipo === 'baja' ? null : nodoDe(linea, catalogo, tabla, { avisos, tolerar: tolera(compat), avisarProps: parciales(compat), siEnEsquema: !parciales(compat), textos });
      textosDe.set(linea.ident, textos);
    } catch (exc) {
      if (!(exc instanceof ErrorDeLinea)) throw exc;
      if (compat !== '1.0' && looksLikeProse(textoLinea, tabla)) {
        avisos.push(`Línea ${n}: se descarta texto dentro del bloque.`);
        continue;
      }
      diagnosticos.push(diag(n, exc.ident, exc.motivo));
      continue;
    }
    if (ultimo.has(linea.ident) && !pyEq(ultimo.get(linea.ident)![1], nodo)) {
      const antes = ultimo.get(linea.ident)![1];
      avisos.push(`${linea.ident}: ` + (antes === null ? `se borra y se vuelve a escribir; vale la línea ${n}.`
        : nodo === null ? `se escribe y se borra; vale la baja de la línea ${n}.` : `va dos veces; vale la línea ${n}.`));
    }
    ultimo.delete(linea.ident);
    ultimo.set(linea.ident, [n, nodo]);
  }
  const escritos = new Map<string, UINode>();
  const bajas: Array<[number, string]> = [];
  for (const [i, [k, nodo]] of ultimo) {
    if (nodo !== null) escritos.set(i, nodo);
    else bajas.push([k, i]);
  }
  if (sinLista.size) conservarHijos(nodos, escritos, sinLista, new Set(bajas.map(([, i]) => i)), tabla, avisos);
  for (const [ident, textos] of textosDe) {
    for (const texto of textos) {
      const nodo = escritos.get(ident);
      if (nodo === undefined) break;
      // Si la pieza ya llevaba ese texto dentro, se cambia en su sitio.
      const suyo = (id: string) => nodos.get(id)?.component === 'Text' && hijosDe(nodos.get(ident)).includes(id);
      const id = idDeTexto(ident, texto.prop, (x) => escritos.has(x) || (nodos.has(x) && !suyo(x)));
      escritos.set(id, nodoDeTexto(id, texto));
      if (!hijosDe(nodo).includes(id)) escritos.set(ident, conHijos(nodo, [id, ...hijosDe(nodo)]));
    }
  }
  const nuevos = deepCopy(nodos);
  const tocados = new Set<string>();
  const borrados: string[] = [];
  for (const [ident, nodo] of escritos) {
    if (!pyEq(nodos.get(ident) ?? null, nodo)) {
      nuevos.set(ident, deepCopy(nodo));
      tocados.add(ident);
    }
  }
  const colgados = new Set<string>();
  for (const nodo of escritos.values()) for (const h of hijosDe(nodo)) colgados.add(h);
  // Padres cuya línea nueva deja fuera un hijo que no se ha movido a otro nodo escrito en el bloque.
  const finales = [...escritos.keys()].filter((p) => hijosDe(nodos.get(p)).some((h) => !colgados.has(h)));
  for (const [k, ident] of bajas) {
    const padre = finales.find((p) => hijosDe(escritos.get(p)).includes(ident));
    if (ident === 'root') {
      diagnosticos.push(diag(k, 'root', 'root no se borra.'));
    } else if (!nodos.has(ident)) {
      // Borrar lo que no existe no hace nada (queda en los avisos).
      if (!escritos.has(ident)) avisos.push(`${ident}: no está en la pantalla; la baja de la línea ${k} no hace nada.`);
    } else if (padre) {
      diagnosticos.push(diag(k, ident, `${ident} se borra con -${ident}, pero ${padre} lo deja en sus `
        + `hijos: si se queda, quita -${ident}; si se borra, quítalo de ${padre}.`));
    } else {
      nuevos.delete(ident);
      borrados.push(ident);
      for (const [padreId, nodo] of nuevos) {
        if (hijosDe(nodo).includes(ident)) {
          nodo.children = nodo.children!.filter((h) => h !== ident);
          tocados.add(padreId);
        }
      }
    }
  }
  for (const [ident, hijos] of detras) {
    // `titulo Text "…" > nota`: un componente sin hijos no puede llevarla; la pieza nueva va justo detrás.
    const padre = [...nuevos.values()].find((n) => hijosDe(n).includes(ident));
    const cuelgan = new Set([...nuevos.values()].flatMap(hijosDe));
    const suyos = hijos.filter((h) => escritos.has(h) && !cuelgan.has(h));
    if (!padre || !suyos.length) continue;      // sin sitio: queda el diagnóstico de que no cuelga de nadie
    const lista = [...hijosDe(padre)];
    lista.splice(lista.indexOf(ident) + 1, 0, ...suyos);
    nuevos.set(padre.id, conHijos(padre, lista));
    tocados.add(padre.id);
    avisos.push(`${suyos.join(', ')}: iba dentro de ${ident}, que no admite hijos; va detrás, en ${padre.id}.`);
  }
  const [movidos, fallos] = unSoloPadre(nodos, nuevos, escritos.keys());
  for (const [ident, motivo] of fallos) diagnosticos.push(diag(null, ident, motivo));
  for (const [hijo, viejo, padre] of movidos) {
    tocados.add(viejo);
    avisos.push(`${hijo} pasa de ${viejo} a ${padre}: un nodo cuelga de un solo sitio.`);
  }
  for (const ident of sorted(tocados)) {
    for (const hijo of hijosDe(nuevos.get(ident))) {
      if (!nuevos.has(hijo)) diagnosticos.push(diag(null, ident, faltaHijoEnCambio(ident, hijo)));
    }
  }
  const alcanza = alcanzables(nuevos);
  for (const ident of [...nuevos.keys()]) {
    if (alcanza.has(ident)) continue;
    if (escritos.has(ident) && !nodos.has(ident)) {
      diagnosticos.push(diag(null, ident, `${ident} no cuelga de ningún nodo: ponlo en los hijos de `
        + 'su padre (reescribe la línea del padre)' + (parciales(compat) ? ', o di su sitio con after=, before= o in=.' : '.')));
    } else {
      nuevos.delete(ident);                    // dejó de colgar de la pantalla
      borrados.push(ident);
    }
  }
  if (nuevos.size > catalogo.max_nodos) diagnosticos.push(diag(null, null, `La pantalla pasaría de ${catalogo.max_nodos} nodos.`));
  if (ampliada(compat) && !diagnosticos.length) avisos.push(...referenciasPorId(nuevos, catalogo, tocados));
  if (catalogo.version === '1.1' && !diagnosticos.length) {
    for (const { select, query, message } of querySelectErrors(nuevos.values(), catalogo.tools, (c) => catalogo.queryProps(c))) {
      if (!tocados.has(select) && !tocados.has(query)) continue;
      const id = escritos.has(select) ? select : query;
      diagnosticos.push(diag(ultimo.get(id)?.[0] ?? null, id, message));
    }
  }
  if (diagnosticos.length) return [null, diagnosticos];
  // 1.5: el cambio puede dejar una condición sin su campo o sin su opción, también en una línea que no toca.
  if (ampliada(compat)) avisos.push(...siQueVale(nuevos, true, tocados));
  const actualizados = [...nuevos.keys()].filter((i) => tocados.has(i) && !borrados.includes(i)).map((i) => nuevos.get(i)!);
  return [{ nodos: nuevos, actualizados, borrados: borrados.filter((i) => nodos.has(i)), avisos }, []];
}

// -- de pantalla a texto ------------------------------------------------------------------------------------------
function escribir(v: any): string {
  if (isObj(v) && Object.keys(v).length === 1 && typeof v.$ === 'string') return '$' + v.$;
  if (typeof v === 'string' && /^[A-Za-z_][A-Za-z0-9_-]*$/.test(v) && !['true', 'false', 'null'].includes(v)) return v;
  return dumpsCompacto(v);
}

/** `a_lang`: los nodos en PACAI UI Lang (en el orden dado), quitando lo que el motor hereda. */
export function aLang(nodos: UINode[], tabla: Map<string, Ficha>): string {
  const lineas: string[] = [];
  for (const nodo of nodos) {
    const ficha = tabla.get(nodo.component);
    if (ficha === undefined) throw new Error(`${nodo.component} no está en el catálogo.`);
    const props: Record<string, any> = { ...(truthy(nodo.props) ? nodo.props : {}) };
    for (const prop of Object.keys(ficha.hereda)) if (pyEq(props[prop] ?? null, { $: ficha.hereda[prop] })) delete props[prop];
    const partes = [nodo.id, nodo.component];
    if (ficha.posicional && typeof props[ficha.posicional] === 'string') {
      partes.push(dumps(props[ficha.posicional], { ensureAscii: false }));
      delete props[ficha.posicional];
    }
    const escritas = condicionEscrita(props, ficha);
    for (const k of Object.keys(escritas)) partes.push(k + '=' + escribir(escritas[k]));
    const eventos: Record<string, any> = truthy(nodo.events) ? nodo.events! : {};
    for (const k of Object.keys(eventos)) partes.push('@' + k + '=' + dumpsCompacto(eventos[k]));
    if (truthy(nodo.children)) partes.push('> ' + nodo.children!.join(','));
    lineas.push(partes.join(' '));
  }
  return lineas.join('\n');
}

/** 1.5: los nodos en el orden en que se ven, desde `root` y cada contenedor seguido de lo que tiene dentro. Los que no cuelgan de
 * nadie van detrás, en su orden. Así la última línea es la última pieza también después de mover o insertar. */
export function enOrden(nodos: UINode[]): UINode[] {
  const porId = new Map(nodos.map((n) => [n.id, n]));
  const conPadre = new Set(nodos.flatMap((n) => n.children ?? []));
  const salida = new Set<UINode>();
  const raiz = porId.get('root');
  const pendientes = [...[...nodos].reverse(), ...nodos.filter((n) => n !== raiz && !conPadre.has(n.id)).reverse(), ...(raiz ? [raiz] : [])];
  while (pendientes.length) {
    const nodo = pendientes.pop()!;
    if (salida.has(nodo)) continue;
    salida.add(nodo);
    for (const id of [...(nodo.children ?? [])].reverse()) if (porId.has(id)) pendientes.push(porId.get(id)!);
  }
  return [...salida];
}

/** `a_lang_sangria`: los nodos con sangría desde `root`, sin listas de hijos. Sin `root`, un Stack vertical los
 * envuelve (los que no cuelgan de nadie, en su orden). */
export function aLangSangria(nodos: UINode[], tabla: Map<string, Ficha>): string {
  const porId = new Map<string, UINode>();
  for (const n of nodos) porId.set(n.id, n);
  let raiz: UINode;
  if (porId.has('root')) {
    raiz = porId.get('root')!;
  } else {
    const conPadre = new Set<string>();
    for (const n of nodos) for (const h of pyIter(truthy(n.children) ? n.children : [])) conPadre.add(h);
    raiz = { id: 'root', component: 'Stack', props: { direction: 'vertical', gap: 'medium' },
      children: nodos.filter((n) => !conPadre.has(n.id)).map((n) => n.id) };
  }
  const salida: string[] = [];
  const poner = (nodo: UINode, nivel: number) => {
    const sinHijos: any = {};
    for (const k of Object.keys(nodo)) if (k !== 'children') sinHijos[k] = (nodo as any)[k];
    salida.push('  '.repeat(nivel) + aLang([sinHijos], tabla));
    for (const hijo of pyIter(truthy(nodo.children) ? nodo.children : [])) {
      if (porId.has(hijo)) poner(porId.get(hijo)!, nivel + 1);
    }
  };
  poner(raiz, 0);
  return salida.join('\n');
}

// -- prompt --------------------------------------------------------------------------------------------------------
/** La firma de cada componente, agrupadas en líneas de `ancho` caracteres. */
function firmas(tabla: Map<string, Ficha>, hijos: string, ancho: number): string[] {
  const lineas: string[] = [];
  for (const ficha of tabla.values()) {
    const texto = ficha.componente + (ficha.posicional ? ` "${ficha.posicional}"` : '')
      + (ficha.resumen ? ' ' + ficha.resumen : '') + ficha.eventos.map((e) => ' @' + e + '={…}').join('')
      + (ficha.hijos ? hijos : '');
    // `len` de Python cuenta puntos de código.
    if (lineas.length && Array.from(lineas[lineas.length - 1]).length + 2 + Array.from(texto).length <= ancho) {
      lineas[lineas.length - 1] += '; ' + texto;
    } else {
      lineas.push(texto);
    }
  }
  return lineas;
}

const IDIOMA = 'Language: every text people see on the screen (titles, labels, values, notes, options) goes in the language '
  + "of the user's message, even though these instructions are in English. If the user writes in Spanish, the "
  + 'screen is in Spanish: proxima Card "Próxima donación", not proxima Card "Next donation". If the user writes '
  + 'in English, it is in English: proxima Card "Next donation", not proxima Card "Próxima donación". Ids, view, '
  + 'action names and keys stay in ASCII.';

/** Sin esto, al pedirle que cambie un botón, el modelo no reconoce el de un formulario y deja el cambio a medias. */
const BOTON_DE_FORM = 'The text of a Form is the label of its submit button: it counts as a button of the screen, and to change '
  + 'it you rewrite the line of the Form. ';

/** `prompt_sangria`: las instrucciones para crear una pantalla con sangría, generadas del catálogo. */
export function promptSangria(catalogo: Catalogo, tablaDada?: Map<string, Ficha>, ancho = 150, compat: ReaderCompatibility = '1.5'): string {
  const tabla = tablaDada ?? fichas(catalogo);
  const lineas = [
    IDIOMA,
    `New screen: a \`\`\`${VALLA_LANG} view=name block with one line per node, id Comp ["pos"] key=value …. The root `
    + 'is called root and goes first: it is the only line without indentation. Each child goes below its parent, two '
    + 'spaces further in; the children of root take two. Do not write lists of children.',
    'Values: "text", numbers, true/false, enums without quotes, $key reads the state; objects and lists in compact '
    + 'JSON; @event={"send":"x","with":["k"]}.',
    'IDs are literal [a-z][a-z0-9_]*, each one once; no prose or comments inside the block.',
    'Tree: a line further in is a child of the closest less indented line above it, and only the components marked '
    + '(takes children) accept them. Everything goes inside root, including the fields of a Form. '
    + (tolera(compat) && tabla.has('Form') ? BOTON_DE_FORM : '') + 'The id of a field '
    + 'does not repeat the id of a section or of another field: f_email Input "Email" name=email.',
  ];
  const herencia = new Map<string, [string, string, string[]]>();
  for (const ficha of tabla.values()) {
    for (const prop of Object.keys(ficha.hereda)) {
      const clave = ficha.hereda[prop];
      const k = JSON.stringify([prop, clave]);
      if (!herencia.has(k)) herencia.set(k, [prop, clave, []]);
      herencia.get(k)![2].push(ficha.componente);
    }
  }
  if (herencia.size) {
    const pares = [...herencia.values()].sort((a, b) => cmpPar(a, b));
    const props = sorted(new Set(pares.map(([p]) => p)));
    const comps = sorted(new Set(pares.flatMap(([, , c]) => c)));
    lineas.push('Omit ' + props.join(' and ') + ': the engine sets ' + pares.map(([p, c]) => `${p}=$${c}`).join(', ')
      + ' in ' + comps.join(', ') + '.');
  }
  return [...lineas, ...firmas(tabla, ' (takes children)', ancho)].join('\n');
}

function cmpPar(a: [string, string, string[]], b: [string, string, string[]]): number {
  return cmpStr(a[0], b[0]) || cmpStr(a[1], b[1]);
}
