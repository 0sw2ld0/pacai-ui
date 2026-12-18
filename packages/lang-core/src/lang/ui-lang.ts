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
import { LineAssembler, joinNote, joinLines } from './partidas.ts';
import { extended, partialFix, quoteNumbers, hasPartials, partials, resolvePartials } from './parcial.ts';
import { ORDER_KEYS, dateOf, numberOf } from '../runtime/condition.ts';
import type { LogicalLine } from './partidas.ts';
import { BASE, WITH_CHILDREN, CatalogCore, EVENTS, asciiDe, ifErrors, asciiEvents, plain } from './catalog.ts';
import {
  WS, JsonError, cmpStr, cpSlice, deepCopy, dumps, dumpsCompact, floatRepr, hasKey, isObj, isSpace, lstrip, pyEq, pyIn,
  pyIter, pyStr, rawDecode, reEscape, setKey, stripMarks, sorted, splitlines, splitWs, strip, truthy,
} from './py.ts';

export const LANG_FENCE = 'pacai-ui-lang';
export const MAX_PROMPT_LINES = 15;

// El posicional y la línea del prompt de cada componente base.
const BASE_POSITIONAL: Record<string, string> = {
  Text: 'text', Card: 'title', Button: 'label', Input: 'label', Select: 'label', Form: 'submit_label', Code: 'code',
};
// Componentes sin título: un texto posicional es el título que el modelo quería ponerles (va encima, como Text).
const TITLE_ABOVE = ['Table', 'List', 'Chart'];
const BASE_PROMPT: Record<string, string> = {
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
const KIND_AS_TEXT: Record<string, string> = { time: 'HH:MM', tel: '', url: 'https://…' };

// Las expresiones de Python, con `\s` y `\w` como en Python (Unicode) y `.` sin salto de línea. La `y` hace de
// `patron.match(texto, i)`.
const ID = /[a-z][a-z0-9_]*/y;
const WHOLE_ID = /^[a-z][a-z0-9_]*$/;
// `[^\W\d_A-Z][\w]*`: \w de Python es letra (L), número (N) o _; \d es Nd.
const WIDE_ID = /(?:(?![A-Z])[\p{L}\p{Nl}\p{No}])[\p{L}\p{N}_]*/uy;
const WHOLE_WIDE_ID = /^(?:(?![A-Z])[\p{L}\p{Nl}\p{No}])[\p{L}\p{N}_]*$/u;
const COMP = /[A-Z][A-Za-z0-9]*/y;
const NO_COMPONENT = new RegExp(
  `^([a-z][a-z0-9_]*)[${WS}]+("(?:[^"\\\\]|\\\\[^\\n])*")(?:[${WS}]+([A-Z][A-Za-z0-9]*))?([^\\n]*)$`, 'u');
const KEY = /(@?)([A-Za-z_][A-Za-z0-9_]*)=/y;
const ENLACE = /\$([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?)/y;
const WORD = new RegExp(`[^${WS}"{}\\[\\]>,=]+`, 'uy');
const ROOT_LINE = new RegExp(`^root(?:[${WS}]|$)`, 'u');
// Una opción que quiere decir «todas»; `\b` de Python (Unicode) como «no sigue un carácter de palabra».
const ALL_OPTION = /^(?:all|any|every|tod[oa]s?|cualquiera?)(?![\p{L}\p{N}_])/iu;

function matchAt(re: RegExp, text: string, i: number): RegExpExecArray | null {
  re.lastIndex = i;
  return re.exec(text);
}

function end(m: RegExpExecArray): number {
  return m.index + m[0].length;
}

function hasOwn(o: any, k: string): boolean {
  return hasKey(o, k);
}

function childrenOf(node: any): string[] {
  return (node && Array.isArray(node.children)) ? node.children : [];
}

/** `nodo.get('children', [])` de Python: la lista de hijos si la clave está (aunque no sea una lista válida). */
function withChildren(node: any, children: string[]): UINode {
  return { ...node, children: children };
}

// -- catálogo ------------------------------------------------------------------------------------------------
/** Lo que el formato necesita saber de un componente. */
export interface ComponentCard {
  component: string;
  positional: string | null;
  inherits: Record<string, string>;
  children: boolean;
  eventos: string[];
  resumen: string;
  /** Cómo se escribe su condición: `if` (1.5) o `si` (hasta la 1.4, o si el componente tiene una prop suya llamada `if`). */
  condition: 'if' | 'si';
  /** 1.5: los operadores de la condición, en inglés. */
  ingles: boolean;
}

/** Los operadores de una condición: como los escribe el modelo desde la 1.5 → como los guarda el nodo. */
const OPERATORS: Record<string, string> = { is: 'es', not: 'no', gt: 'mayor', lt: 'menor', gte: 'desde', lte: 'hasta' };
const EN_INGLES = Object.fromEntries(Object.entries(OPERATORS).map(([en, es]) => [es, en]));

/** Las claves de un objeto con otro nombre, en su orden. Una que ya está con el nombre nuevo se queda como está. */
function renameKeys(obj: Record<string, any>, names: Record<string, string>): Record<string, any> {
  const output: Record<string, any> = {};
  for (const k of Object.keys(obj)) setKey(output, hasOwn(names, k) && !hasOwn(obj, names[k]) ? names[k] : k, obj[k]);
  return output;
}

/** Las props de una línea con su condición como la guarda el nodo: `if={"$":"k","is":"v"}` es `si={"$":"k","es":"v"}`. */
export function readCondition(props: Record<string, any>, card: ComponentCard | undefined): Record<string, any> {
  if (!card?.ingles || (!hasOwn(props, 'si') && !(card.condition === 'if' && hasOwn(props, 'if')))) return props;
  const output = card.condition === 'if' ? renameKeys(props, { if: 'si' }) : { ...props };
  if (isObj(output.si)) output.si = renameKeys(output.si, OPERATORS);
  return output;
}

/** Lo contrario de `condicionLeida`: la condición como la lee el modelo. */
function writtenCondition(props: Record<string, any>, card: ComponentCard): Record<string, any> {
  if (!card.ingles || !hasOwn(props, 'si')) return props;
  return renameKeys({ ...props, si: isObj(props.si) ? renameKeys(props.si, EN_INGLES) : props.si }, { si: card.condition });
}

/** `fichas`: las fichas de los componentes del catálogo. */
export function cards(catalog: CatalogCore): Map<string, ComponentCard> {
  const output = new Map<string, ComponentCard>();
  const ingles = !catalog.soloEs;
  if (catalog.base) {
    for (const name of BASE) {
      output.set(name, { component: name, positional: BASE_POSITIONAL[name] ?? null, inherits: {},
        children: WITH_CHILDREN.has(name), eventos: [...(EVENTS[name] ?? [])], resumen: BASE_PROMPT[name],
        condition: ingles ? 'if' : 'si', ingles });
    }
  }
  for (const name of Object.keys(catalog.propios)) {
    const spec = catalog.propios[name] ?? {};
    const inherits: Record<string, string> = isObj(spec.inherit) ? spec.inherit : {};
    const positional = typeof spec.positional === 'string' ? spec.positional : null;
    const condition = ingles && !hasOwn(spec.props?.properties, 'if') ? 'if' : 'si';
    output.set(name, { component: name, positional, inherits: { ...inherits }, children: truthy(spec.children),
      eventos: Array.from(pyIter(spec.events ?? [])), resumen: summaryOf(spec, positional, inherits, condition, ingles), condition, ingles });
  }
  return output;
}

/** La línea del prompt de un componente propio, sacada de su esquema. */
function summaryOf(spec: any, positional: string | null, inherits: Record<string, string>, condition: string, ingles: boolean): string {
  const partes: string[] = [];
  const properties = (truthy(spec.props) ? spec.props : {}).properties;
  const props: Record<string, any> = truthy(properties) ? properties : {};
  for (const prop of Object.keys(props)) {
    const schema = props[prop];
    if (prop === positional || hasOwn(inherits, prop)) continue;
    // Un esquema propio puede declarar `si`: en el manual sale como la escribe el modelo.
    const key = prop === 'si' ? condition : prop;
    const call = (k: string) => dumps(prop === 'si' && ingles && hasOwn(EN_INGLES, k) ? EN_INGLES[k] : k);
    if (Array.isArray(schema?.enum)) {
      partes.push(key + '=' + schema.enum.map(pyStr).join('|'));
    } else if (schema?.type === 'object' && isObj(schema.properties)) {
      // Una pista que ya es JSON válido: el modelo la copia tal cual.
      const interior: string[] = [];
      for (const k of Object.keys(schema.properties)) {
        const v = schema.properties[k];
        if (hasOwn(v, 'const')) interior.push(call(k) + ':' + dumps(v.const, { ensureAscii: false }));
        else if (Array.isArray(v?.enum)) interior.push(call(k) + ':"' + v.enum.map(pyStr).join('|') + '"');
        else if (v?.type === 'array') interior.push(call(k) + ':[…]');
        else interior.push(call(k) + ':…');
      }
      partes.push(key + '={' + interior.join(',') + '}');
    } else if (schema?.type === 'boolean') {
      partes.push(key + '=true');
    } else {
      partes.push(key + '=…');
    }
  }
  return partes.join(' ');
}

// -- una línea -----------------------------------------------------------------------------------------------
export class LineError extends Error {
  constructor(public reason: string, public ident: string | null = null) {
    super(reason);
  }
}

export interface Line {
  tipo: 'alta' | 'cambio' | 'baja';
  ident: string;
  component: string | null;
  leftover: string | null;                      // una palabra con mayúscula antes del componente (`riesgo Tabla Table`)
  positional: any;
  has_positional: boolean;
  props: Record<string, any>;
  eventos: Record<string, any>;
  operator: string | null;                      // null | '>' | '+>'
  empty_list: boolean;                         // acaba en `>` sin nada detrás: sin hijos, dicho a propósito
  children: string[];
  writtenIds: Map<string, string>;                // id normalizado → como lo escribió el modelo
  flotantes: Set<string>;                       // props cuyo valor era un `float` de Python (`7.0`), para escribirlo igual
}

function makeLine(type: Line['tipo'], ident: string): Line {
  return { tipo: type, ident, component: null, leftover: null, positional: null, has_positional: false, props: {}, eventos: {},
    operator: null, empty_list: false, children: [], writtenIds: new Map(), flotantes: new Set() };
}

/** El valor que empieza en `texto[i]`, dónde acaba y si es un `float` de Python. */
function value(text: string, i: number): [any, number, boolean] {
  if (text.startsWith('$', i)) {
    const m = matchAt(ENLACE, text, i);
    if (!m) throw new LineError('Un enlace es $clave (letras, cifras y _).');
    return [{ $: m[1] }, end(m), false];
  }
  const c = text[i];
  // `isdigit` de Python también es cierto con cifras no ASCII, pero el JSON no las lee y se acaba en PALABRA igual.
  if ('"{['.includes(c) || c === '-' || /^\p{Nd}$/u.test(c) || text.startsWith('true', i) || text.startsWith('false', i)
    || text.startsWith('null', i)) {
    let v: any = null;
    let f = -1;
    let isFloat = false;
    try {
      ({ value: v, end: f, isFloat } = rawDecode(text, i));
    } catch (exc) {
      if (!(exc instanceof JsonError)) throw exc;
    }
    if (f !== -1 && (f === text.length || isSpace(text[f]))) return [v, f, isFloat];
    if ('"{['.includes(c)) throw new LineError('JSON mal cerrado en «' + cpSlice(text, i, 40) + '».');
  }
  const m = matchAt(WORD, text, i);
  if (!m) throw new LineError('No entiendo «' + cpSlice(text, i, 30) + '».');
  return [m[0], end(m), false];
}

/** `previsión_panel` → `prevision_panel`, `serviceTable` → `servicetable`; null si no queda un id válido. */
export function normalizeId(text: string): string | null {
  if (WHOLE_ID.test(text)) return text;
  if (!WHOLE_WIDE_ID.test(text)) return null;
  const unaccented = stripMarks(text, 'NFD').toLowerCase();
  return WHOLE_ID.test(unaccented) ? unaccented : null;
}

function readId(text: string, output: Line): string | null {
  const ident = normalizeId(text);
  if (ident !== null && ident !== text) output.writtenIds.set(ident, text);
  return ident;
}

/** Los ids que se normalizaron en un bloque: dos formas distintas que dan el mismo id no se juntan nunca. */
export class Alias {
  forms = new Map<string, string>();

  constructor(existentes: Iterable<string> = []) {
    for (const i of existentes) this.forms.set(i, i);
  }

  /** `nueva`: se llama con cada id que no estaba, para poder quitarlo. */
  check(line: Line, fresh?: (ident: string) => void): string[] {
    const notes: string[] = [];
    for (const ident of [line.ident, ...line.children]) {
      const form = line.writtenIds.get(ident) ?? ident;
      if (!this.forms.has(ident)) {
        this.forms.set(ident, form);
        fresh?.(ident);
      }
      const before = this.forms.get(ident)!;
      if (before !== form) {
        throw new LineError(`«${before}» y «${form}» son ids distintos que sólo cambian en tildes o mayúsculas; `
          + 'los ids van en a-z, 0-9 y _.', line.ident);
      }
      if (line.writtenIds.has(ident) && !notes.includes(`${form} → ${ident}`)) notes.push(`${form} → ${ident}`);
    }
    return notes;
  }
}

/** `leer_linea`: una línea de PACAI UI Lang, sin mirar el catálogo. `ErrorDeLinea` si no sigue la gramática. */
export function readLine(line: string): Line {
  const text = strip(line);
  let output: Line;
  let i: number;
  if (text.startsWith('-')) {
    const raw = strip(text.slice(1));          // `- fuente` también: el espacio no cambia lo que pide
    output = makeLine('baja', raw);
    const ident = readId(raw, output);
    if (ident === null) throw new LineError('Una baja es -id, sin nada más.');
    output.ident = ident;
    return output;
  }
  if (text.startsWith('~')) {
    const m = matchAt(ID, text, 1);
    if (!m) throw new LineError('Un cambio empieza por ~id.');
    output = makeLine('cambio', m[0]);
    i = end(m);
  } else {
    const m = matchAt(WIDE_ID, text, 0);
    output = makeLine('alta', '');
    const ident = m ? readId(m[0], output) : null;
    if (ident === null || (end(m!) < text.length && !isSpace(text[end(m!)]))) {
      throw new LineError('Una línea empieza por un id [a-z][a-z0-9_]*.');
    }
    output.ident = ident;
    let j = end(m!);
    while (j < text.length && isSpace(text[j])) j++;
    const c = j > end(m!) ? matchAt(COMP, text, j) : null;
    if (!c || (end(c) < text.length && !isSpace(text[end(c)]))) {
      throw new LineError('Falta el componente después del id.', output.ident);
    }
    output.component = c[0];
    i = end(c);
    // `riesgo Tabla Table …`: el nombre traducido delante del de verdad. Lo decide `nodoDe`, que mira el catálogo.
    let k = i;
    while (k < text.length && isSpace(text[k])) k++;
    const other = k > i ? matchAt(COMP, text, k) : null;
    if (other && (end(other) === text.length || isSpace(text[end(other)]))) {
      output.leftover = output.component;
      output.component = other[0];
      i = end(other);
    }
  }
  let first = true;
  try {
    while (i < text.length) {
      if (isSpace(text[i])) {
        i++;
        continue;
      }
      if (text.startsWith('+>', i) || text.startsWith('>', i)) {
        output.operator = text[i] === '+' ? '+>' : '>';
        const rest = strip(text.slice(i + output.operator.length));
        if (!rest && output.operator === '>') {
          output.operator = null;               // `>` sin nada detrás: sin hijos, como si no estuviera
          output.empty_list = true;
          break;
        }
        const children = rest ? rest.split(',').map((h) => readId(strip(h), output)) : [];
        if (!children.length || children.some((h) => h === null)) {
          throw new LineError('Los hijos van como id,id tras ' + output.operator + ', al final de la línea.');
        }
        if (new Set(children).size !== children.length) throw new LineError('Un hijo repetido en la lista.');
        output.children = children as string[];
        break;
      }
      if (text[i] === '"' || (text[i] === '$' && first && !matchAt(KEY, text, i))) {
        if (!first) throw new LineError('Un texto suelto sólo va justo después del componente.');
        [output.positional, i] = value(text, i);  // un texto o un enlace $clave
        output.has_positional = true;
        first = false;
        continue;
      }
      const m = matchAt(KEY, text, i);
      if (!m) throw new LineError('Esperaba clave=valor en «' + cpSlice(text, i, 30) + '».');
      if (end(m) >= text.length || isSpace(text[end(m)])) throw new LineError(m[2] + '= sin valor.');
      const [v, j, isFloat] = value(text, end(m));
      i = j;
      const target = m[1] ? output.eventos : output.props;
      if (hasOwn(target, m[2])) throw new LineError(m[2] + ' repetida.');
      if (m[1] && !(isObj(v) || Array.isArray(v))) throw new LineError('@' + m[2] + ' lleva acciones en JSON: {"send":"…"}.');
      setKey(target, m[2], v);
      if (!m[1] && isFloat) output.flotantes.add(m[2]);
      first = false;
    }
  } catch (exc) {
    if (exc instanceof LineError) exc.ident = output.ident;
    throw exc;
  }
  return output;
}

/** `filter` y `search` de Table y List como los admite el esquema; lo que no se puede leer se quita con una nota. */
function validFilter(ident: string, component: string, props: Record<string, any>, notes: string[] | null): void {
  const remove = (prop: string, reason: string) => {
    delete props[prop];
    const note = `${ident}: ${prop} ignorado, ${reason}.`;
    if (notes !== null && !notes.includes(note)) notes.push(note);
  };
  if (hasOwn(props, 'filter')) {
    const filter = props.filter;
    const columns: any[] = [];
    for (const c of pyIter(truthy(props.columns) ? props.columns : [])) if (isObj(c)) columns.push(c.key ?? null);
    if (component !== 'Table') {
      remove('filter', 'sólo una Table filtra por columna; List admite search');
    } else if (!(isObj(filter) && typeof filter.$ === 'string' && typeof filter.key === 'string'
      && Object.keys(filter).length === 2)) {
      remove('filter', 'se escribe filter={"$":"clave","key":"columna"}');
    } else if (!pyIn(filter.key, columns)) {
      remove('filter', `${filter.key} no es una columna`);
    } else {
      filter.$ = asciiDe(filter.$);
    }
  }
  if (hasOwn(props, 'search')) {
    const search = props.search;
    if (!(isObj(search) && Object.keys(search).length === 1 && typeof search.$ === 'string')) {
      remove('search', 'se escribe search=$clave, la de un Input');
    } else {
      search.$ = asciiDe(search.$);
    }
  }
}

function rowValue(f: any, key: any): any {
  return isObj(f) && typeof key === 'string' && hasOwn(f, key) ? f[key] : null;
}

/** `filtros_que_casan`: lo que hace que el filtro de una Table esconda filas sin querer, arreglado en la pantalla
 * entera. Devuelve las notas; cambia los nodos en su sitio. */
export function matchingFilters(nodes: Map<string, any>, version: LanguageVersion = '1.0', conditions = false): string[] {
  const notes: string[] = [];
  const padres = new Map<string, string>();
  for (const n of nodes.values()) for (const h of pyIter(truthy(n.children) ? n.children : [])) padres.set(h, n.id);

  const enForm = (ident: string): boolean => {
    const vistos = new Set<string>();
    while (padres.has(ident) && !vistos.has(ident)) {
      vistos.add(ident);
      ident = padres.get(ident)!;
      if ((nodes.get(ident) ?? {}).component === 'Form') return true;
    }
    return false;
  };

  for (const tabla of nodes.values()) {
    const props = truthy(tabla.props) ? tabla.props : {};
    const filter = props.filter;
    if (tabla.component !== 'Table' || !isObj(filter) || typeof filter.$ !== 'string') continue;
    let key: string = filter.$;
    const campos = [...nodes.values()].filter((n) => (n.component === 'Select' || n.component === 'Input')
      && pyEq((truthy(n.props) ? n.props : {}).name, key));
    const selects = campos.filter((n) => n.component === 'Select' && !enForm(n.id));
    if (campos.length > 1 && selects.length === 1 && campos.some((n) => enForm(n.id))) {
      const fresh = key + '_filtro';
      selects[0].props.name = fresh;
      for (const other of nodes.values()) {
        if (version === '1.1') renameQueryReference(other, key, fresh);
        for (const prop of ['filter', 'search']) {
          const enlace = (truthy(other.props) ? other.props : {})[prop];
          if (isObj(enlace) && pyEq(enlace.$, key)) enlace.$ = fresh;
        }
        const si = conditions && truthy(other.props) ? other.props.si : null;
        if (isObj(si) && pyEq(si.$, key) && (hasOwn(si, 'es') || hasOwn(si, 'no'))) si.$ = fresh;   // sólo un Select los guarda
      }
      notes.push(`${selects[0].id}: name=${key} también es un campo de un Form; el filtro pasa a ${fresh}.`);
      key = fresh;
    }
    const rows = props.rows;
    if (!Array.isArray(rows) || selects.length !== 1) continue;
    const exact = new Map<string, any>();
    for (const f of rows) {
      const v = rowValue(f, filter.key);
      if (typeof v === 'string' && plain(v) && !exact.has(plain(v))) exact.set(plain(v), v);
    }
    const valores = new Set(rows.filter(isObj).map((f) => plain(rowValue(f, filter.key))));
    for (const option of pyIter(truthy(selects[0].props.options) ? selects[0].props.options : [])) {
      if (!isObj(option)) continue;
      const o: any = option;
      if (pyIn(o.value ?? null, exact.values()) || plain(o.value) === '') continue;
      let equals: any;
      for (const x of [o.value, o.label]) {
        if (exact.has(plain(x))) {
          equals = exact.get(plain(x));
          break;
        }
      }
      if (equals !== undefined) {
        // El filtro ya la encuentra, pero quien lee la pantalla vería dos textos distintos: se escribe como en la fila.
        notes.push(`${selects[0].id}: la opción ${dumps(o.value ?? null, { ensureAscii: false })} `
          + `se escribe como en las filas, ${dumps(equals, { ensureAscii: false })}.`);
        o.value = equals;
        continue;
      }
      if (valores.has(plain(o.value))) continue;
      const text = strip(`${truthy(o.label) ? pyStr(o.label) : ''} ${truthy(o.value) ? pyStr(o.value) : ''}`);
      if (ALL_OPTION.test(text)) {
        notes.push(`${selects[0].id}: la opción ${dumps(o.value ?? null, { ensureAscii: false })} `
          + '(todas) no está en las filas; pasa a valor vacío, que las deja ver todas.');
        o.value = '';
      }
    }
  }
  return notes;
}

/** El Select de una sola opción elegida que escribe cada clave (el primero, si hay varios). */
function selectsByName(nodes: Map<string, any>): Map<string, any> {
  const output = new Map<string, any>();
  for (const node of nodes.values()) {
    const p = truthy(node.props) ? node.props : {};
    if (node.component === 'Select' && typeof p.name === 'string' && !truthy(p.multiple) && !output.has(p.name)) {
      output.set(p.name, node);
    }
  }
  return output;
}

/** 1.5: una consulta o un `si` que nombra un campo por su id pasa a nombrarlo por su `name`, si no hay otra lectura. */
function referencesById(nodes: Map<string, any>, catalog: CatalogCore, touched?: Set<string>): string[] {
  const notes: string[] = [];
  const campos = [...nodes.values()].filter((n) => n.component === 'Input' || n.component === 'Select');
  const names = new Set(campos.map((n) => n.props?.name));
  const changes = new Map<string, string>(campos.flatMap((n): [string, string][] =>
    (typeof n.props?.name === 'string' && n.props.name && !names.has(n.id) ? [[n.id, n.props.name]] : [])));
  if (!changes.size) return notes;
  for (const node of nodes.values()) {
    const { si } = node.props ?? {};
    const used = new Set(nodeQueries(node, catalog.queryProps(node.component)).flatMap(([, q]) => [...queryArgs(q, {}).keys]));
    if (isObj(si) && typeof si.$ === 'string') used.add(si.$);
    for (const id of used) {
      const name = changes.get(id);
      if (name === undefined) continue;
      renameQueryReference(node, id, name);
      if (isObj(si) && si.$ === id) node.props.si = { ...si, $: name };
      touched?.add(node.id);
      notes.push(`${node.id}: ${id} es el id de un campo; se usa su nombre, ${name}.`);
    }
  }
  return notes;
}

function optionsOf(select: any): any[] {
  return Array.from(pyIter(truthy(select.props.options) ? select.props.options : [])).filter(isObj);
}

/** Si un nodo guarda en su `name` algo que se pueda comparar con un límite de ese tipo. */
function isComparable(node: any, withNumber: boolean): boolean {
  const p = truthy(node.props) ? node.props : {};
  if (node.component === 'Input') return p.kind === (withNumber ? 'number' : 'date');
  return withNumber && node.component === 'Select' && !truthy(p.multiple) && optionsOf(node).some((o) => numberOf(o.value) !== null);
}

/** `si_que_vale`: cada `si` casado con las opciones de su Select (`es` y `no`) o con su campo (en la 1.5, un Input de número o de fecha), o
 * quitado si no hay con qué compararlo. Cambia los nodos y deja en `tocados` cuáles. */
export function keepValidIfs(nodes: Map<string, any>, conditions = false, touched?: Set<string>): string[] {
  const notes: string[] = [];
  const selects = selectsByName(nodes);
  const keyword = conditions ? 'if' : 'si';
  for (const node of nodes.values()) {
    const props = truthy(node.props) ? node.props : {};
    const si = props.si;
    if (si === null || si === undefined) continue;
    const remove = (reason: string) => {
      delete props.si;
      touched?.add(node.id);
      notes.push(`${node.id}: ${keyword} ignorado, ${reason}.`);
    };
    if (conditions ? ifErrors(si).length : !(isObj(si) && typeof si.$ === 'string' && typeof si.es === 'string')) {
      remove(conditions ? 'se escribe if={"$":"clave","is":"valor"}' : 'se escribe si={"$":"clave","es":"valor"}');
      continue;
    }
    const limit = conditions ? ORDER_KEYS.map((k) => si[k]).find((x) => x !== undefined) : undefined;
    if (limit !== undefined) {
      const campos = [...nodes.values()].filter((n) => (n.component === 'Input' || n.component === 'Select')
        && (truthy(n.props) ? n.props : {}).name === si.$);
      const withNumber = typeof limit === 'number';
      if (!campos.length) remove(`ningún campo guarda ${si.$}; se ve siempre`);
      else if (!campos.some((n) => isComparable(n, withNumber))) remove(`${si.$} no guarda ${withNumber ? 'un número' : 'una fecha'}; se ve siempre`);
      continue;
    }
    const op = conditions && hasOwn(si, 'no') ? 'no' : 'es';
    const select = selects.get(si.$);
    if (select === undefined) {
      const field = conditions ? [...nodes.values()].find((n) => n.component === 'Input' && n.props?.name === si.$
        && (n.props.kind === 'number' || n.props.kind === 'date')) : undefined;
      if (field === undefined) {
        remove(`ningún Select guarda ${si.$}; se ve siempre`);
        continue;
      }
      const withNumber = field.props.kind === 'number';
      const value = (withNumber ? numberOf : dateOf)(si[op]);
      if (value === null) remove(`${dumps(si[op], { ensureAscii: false })} no es ${withNumber ? 'un número' : 'una fecha'}, que es lo que guarda ${si.$}; se ve siempre`);
      else if (value !== si[op]) {
        notes.push(`${node.id}: ${keyword} ${EN_INGLES[op]}=${dumps(si[op], { ensureAscii: false })} se lee como ${withNumber ? 'el número' : 'la fecha'} ${value}.`);
        si[op] = value;
        touched?.add(node.id);
      }
      continue;
    }
    const options = optionsOf(select);
    if (options.some((o) => pyEq(o.value ?? null, si[op]))) continue;
    let equals: any = null;
    buscar: for (const o of options) {
      for (const x of [o.value, o.label]) {
        if (plain(x) && plain(x) === plain(si[op])) {
          equals = o.value ?? null;
          break buscar;
        }
      }
    }
    if (typeof equals === 'string') {
      notes.push(`${node.id}: ${keyword} ${conditions ? EN_INGLES[op] : op}="${si[op]}" se escribe como la opción, "${equals}".`);
      si[op] = equals;
      touched?.add(node.id);
    } else remove(`"${si[op]}" no es una opción de ${si.$}; se ve siempre`);
  }
  return notes;
}

/** `estado_de_si`: el valor de partida de cada Select del que depende un `si` y que aún no está en `estado`. */
export function estadoDeSi(nodes: Map<string, any>, estado: Record<string, any>): Record<string, any> {
  const claves: any[] = [];
  for (const n of nodes.values()) {
    const si = (truthy(n.props) ? n.props : {}).si;
    if (isObj(si)) claves.push(si.$ ?? null);
  }
  const output: Record<string, any> = {};
  for (const [name, select] of selectsByName(nodes)) {
    if (!claves.includes(name) || hasOwn(estado, name)) continue;
    const options = optionsOf(select);
    setKey(output, name, select.props.required === true || !options.length ? '' : (options[0].value ?? null));
  }
  return output;
}

export interface NodeOptions { card?: ComponentCard; reparaciones?: string[] | null; avisos?: string[] | null; tolerate?: boolean;
  /** 1.4: avisa de las props que el esquema de un componente propio no declara. */
  notifyProps?: boolean;
  /** Hasta la 1.3: `si` tiene que estar en el esquema de un componente propio. */
  ifInSchema?: boolean;
  /** 1.3: aquí quedan los textos de props que sobran y que la pieza lleva dentro, como un Text. */
  textos?: StrayText[];
  /** 1.5: aquí quedan los valores que se quitaron y que hay que pedir otra vez. */
  dropped?: RemovedValue[] }

/** `nodo_de`: el nodo `pacai.ui/1` de una línea de alta, ya validado contra el catálogo. `ErrorDeLinea` si no vale. */
export function nodeFromLine(line: Line, catalog: CatalogCore, tabla: Map<string, ComponentCard>, op: NodeOptions = {}): UINode {
  const repairs = op.reparaciones ?? null;
  const notes = op.avisos === undefined || op.avisos === null ? repairs : op.avisos;
  const addNote = (note: string) => {
    if (notes !== null && !notes.includes(note)) notes.push(note);
  };
  if (line.leftover !== null) {
    // Sólo si la palabra de delante no es un componente y la de detrás sí: si no, es un valor sin `clave=`.
    if (tabla.has(line.leftover) || !tabla.has(line.component!)) {
      throw new LineError(`Esperaba clave=valor en «${line.component}».`, line.ident);
    }
    addNote(`${line.ident}: «${line.leftover}» sobraba antes de ${line.component}.`);
  }
  const card = op.card ?? tabla.get(line.component ?? '');
  if (card === undefined) throw new LineError(`${line.component} no está en el catálogo.`, line.ident);
  const props = propsWithPositional(line, card, repairs);
  if (card.component === 'Input' && typeof props.kind === 'string' && hasOwn(KIND_AS_TEXT, props.kind)) {
    // Un tipo de campo que el catálogo no tiene: se pide como texto, con un ejemplo de la forma si no lo trae.
    const example = KIND_AS_TEXT[props.kind];
    const note = `${line.ident}: kind=${props.kind} se pide como texto.`;
    props.kind = 'text';
    if (example && !hasOwn(props, 'placeholder')) props.placeholder = example;
    addNote(note);
  }
  if (card.component === 'Select' && props.kind === 'text') {
    delete props.kind;
    addNote(`${line.ident}: kind=text ignorado, Select no lo tiene.`);
  }
  for (const prop of Object.keys(card.inherits)) if (!hasOwn(props, prop)) setKey(props, prop, { $: card.inherits[prop] });
  const spec = hasOwn(catalog.propios, card.component) && truthy(catalog.propios[card.component])
    ? catalog.propios[card.component] : {};
  const schema = truthy(spec.props) ? spec.props : {};
  const properties: Record<string, any> = truthy(schema.properties) ? schema.properties : {};
  for (const prop of pyIter(truthy(schema.required) ? schema.required : [])) {
    const propSchema = hasOwn(properties, prop) ? properties[prop] : {};
    if (!hasOwn(props, prop) && hasOwn(propSchema, 'default')) setKey(props, prop, deepCopy(propSchema.default));
  }
  for (const prop of Object.keys(props)) {
    // Un número sin comillas donde el componente propio pide texto se lee como el mismo texto.
    const propValue = props[prop];
    const type = hasOwn(properties, prop) && truthy(properties[prop]) ? properties[prop].type : undefined;
    if (type === 'string' && typeof propValue === 'number') {
      const isFloat = line.flotantes.has(prop) && line.props[prop] === propValue;
      props[prop] = isFloat ? floatRepr(propValue) : dumps(propValue);
      addNote(`${line.ident}: ${prop}=${props[prop]} se lee como texto.`);
    }
  }
  if (hasOwn(props, 'gap') && truthy(spec) && schema.additionalProperties === false && !hasOwn(properties, 'gap')) {
    // El espacio entre hijos de Stack en un componente propio que no lo tiene: se quita en vez de perder la pieza.
    delete props.gap;
    addNote(`${line.ident}: gap ignorado, ${card.component} no lo tiene.`);
  }
  if ((card.component === 'Table' || card.component === 'List') && !truthy(spec)) {
    validFilter(line.ident, card.component, props, notes);
  }
  if (typeof props.name === 'string' && asciiDe(props.name) !== props.name) {
    // El campo pasa a ASCII, como en JSON (`ui._normalizar_nodo`).
    if (repairs !== null) repairs.push(`${props.name} → ${asciiDe(props.name)}: los nombres van en a-z, 0-9 y _.`);
    props.name = asciiDe(props.name);
  }
  const node: UINode = { id: line.ident, component: card.component };
  if (Object.keys(props).length) node.props = props;
  if (line.operator === '+>') throw new LineError('+> sólo va en un cambio (~id); en un alta los hijos van con >.', line.ident);
  if (line.children.length) {
    if (!card.children) throw new LineError(`${card.component} no admite hijos.`, line.ident);
    node.children = [...line.children];
  }
  if (Object.keys(line.eventos).length) {
    const undeclared = sorted(Object.keys(line.eventos).filter((e) => !card.eventos.includes(e)));
    if (undeclared.length) {
      throw new LineError(`${card.component} no tiene el evento ` + undeclared.join(', ')
        + (card.eventos.length ? ' (tiene ' + card.eventos.join(', ') + ')' : '') + '.', line.ident);
    }
    const events = asciiEvents(line.eventos, catalog.version);
    node.events = events;
    if (repairs !== null) {
      for (const note of actionsInAscii(line.eventos, events)) if (!repairs.includes(note)) repairs.push(note);
    }
    const change = events.change;
    const acciones = Array.isArray(change) ? change : [change];
    const remaining = acciones.filter((a: any) => !(isObj(a) && hasOwn(a, 'send')));
    if (change !== undefined && change !== null && remaining.length < acciones.length) {
      // `@change={"send":…}` en un Select: change sólo admite set. Sin el send la pieza no se pierde.
      if (remaining.length) events.change = Array.isArray(change) ? remaining : remaining[0];
      else delete events.change;
      if (!Object.keys(events).length) delete node.events;
      addNote(`${line.ident}: @change no llama al modelo (sólo admite set); se quita el send.`);
    }
  }
  if (catalog.version === '1.1') {
    if (normalizeToolQueries(node, catalog.queryProps(node.component), catalog.ampliado)) addNote(`${line.ident}: ${CANONICAL_QUERY_NOTE}`);
    for (const note of catalog.completarField(node)) addNote(note);
    const repair = repairFormCall(node, catalog.tools);
    if (repair) addNote(repair);
  }
  if (op.tolerate) for (const note of dropProps(node, card, catalog, op.ifInSchema, tabla.has('Text') ? op.textos : undefined,
    op.dropped)) addNote(note);
  validate(node, catalog, line.ident, op.ifInSchema);
  if (op.notifyProps) for (const k of undeclaredProps(node, catalog)) addNote(`${node.id}: ${node.component} no declara ${k}; llega igual al componente.`);
  return node;
}

const PROP_RULES = ['additionalProperties', 'unevaluatedProperties', 'patternProperties', 'propertyNames', '$ref', 'allOf', 'anyOf', 'oneOf', 'if', 'dependentSchemas'];

/** Las props que el esquema de un componente propio no nombra, si tampoco dice qué hacer con ellas. */
function undeclaredProps(node: UINode, catalog: CatalogCore): string[] {
  const schema: any = hasOwn(catalog.propios, node.component) ? catalog.propios[node.component].props : null;
  if (!node.props || !isObj(schema) || !isObj(schema.properties) || PROP_RULES.some((k) => hasOwn(schema, k))) return [];
  return Object.keys(node.props).filter((k) => k !== 'si' && !hasOwn(schema.properties as Record<string, any>, k));
}

/** Props que cambian lo que se ve o lo que se puede hacer: sin ellas la pantalla engañaría. Se piden al modelo. */
const BEHAVIOR_PROPS = new Set(['si', 'filter', 'search', 'name', 'kind', 'disabled', 'required', 'multiple']);
/** Lo mismo con una prop que el componente no tiene: el modelo quería una condición o una acción. */
const ACTING_PROPS = /^(?:si|filter|search|href|url|link|to|action|on[A-Z_].*)$/;

/** Si el valor lleva un enlace de estado, una consulta, una acción o una dirección. */
function acts(v: any): boolean {
  if (typeof v === 'string') return /^\s*(?:[a-z][a-z0-9+.-]*:\/\/|mailto:|tel:|\$[A-Za-z_])/i.test(v);
  if (Array.isArray(v)) return v.some(acts);
  if (!isObj(v)) return false;
  return Object.entries(v as Record<string, any>).some(([k, x]) => ['$', 'tool', 'call', 'send', 'set', 'open_url'].includes(k) || acts(x));
}

/** Props de un componente propio que sólo cambian su aspecto: un valor que no vale se quita sin gastar otra llamada. */
const STYLE_PROPS = /(?:^|_|[a-z](?=[A-Z]))(?:style|variant|tone|colou?r|size|align|alignment|icon|gap|spacing|padding|margin|theme|emphasis|weight|shape|density|width|height|radius|layout|direction|orientation)$/i;

/** 1.5: un valor que se quitó de un componente propio para no perder la pieza. */
export interface RemovedValue { id: string; prop: string; error: string }

/** El texto de una prop que el componente no tiene y que se dibuja dentro de él. */
export interface StrayText { prop: string; texto: string }

/** Props con las que un modelo escribe algo que se lee, aunque el componente no las tenga (`value`, `mant_meta`…). El resto
 * (`color`, `size`, `icon`…) es aspecto. */
const TEXT_PROPS = /(?:^|_)(?:title|subtitle|heading|header|label|text|description|details?|meta|note|caption|body|content|message|summary|footer|value|amount|total|count|tags)$/;
const TITLE_PROPS = /(?:^|_)(?:title|heading|header|label)$/;
const NUMBER_PROPS = /(?:^|_)(?:value|amount|total|count)$/;
/** Los huecos de texto de una pieza, por orden, para el texto de una prop que no tiene. `detail` va el último porque una
 * tarjeta lo esconde tras «Ver más»: si la pieza puede llevar el texto dentro, no se usa. */
const TEXT_SLOTS = ['subtitle', 'meta', 'description', 'caption', 'note', 'detail'];

/** Lo que se leería de una prop que sobra, o '' si no es un texto. */
function visibleText(prop: string, value: any): string {
  if (!TEXT_PROPS.test(prop)) return '';
  if (typeof value === 'number') return dumps(value);
  if (typeof value === 'string') return strip(value);
  return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value.map((v) => strip(v)).filter(Boolean).join(' · ') : '';
}

/** El Text con que se dibuja un texto suelto dentro de su pieza. */
function nodeFromText(id: string, { prop, texto: text }: StrayText): UINode {
  const style = TITLE_PROPS.test(prop) ? 'subtitle' : NUMBER_PROPS.test(prop) ? null : 'caption';
  return { id, component: 'Text', props: style ? { text: text, style } : { text: text } };
}

/** `panel_subtitle`, o `panel_subtitle_2` si ese id ya es de otra pieza. */
function textNodeId(id: string, prop: string, taken: (id: string) => boolean): string {
  const base = `${id}_${asciiDe(prop)}`;
  let ident = base;
  for (let n = 2; taken(ident); n++) ident = `${base}_${n}`;
  return ident;
}

/** Lectura 1.3: las props que sobran o traen un valor que no vale se quitan si el nodo vale sin ellas. El texto de una que
 * sobra no se pierde: va a un hueco libre de la pieza o, si lleva hijos, a `textos`. Devuelve las notas; si no hay forma de
 * que valga, el nodo queda como estaba. */
function dropProps(node: UINode, card: ComponentCard, catalog: CatalogCore, ifInSchema = false, texts?: StrayText[],
  dropped?: RemovedValue[]): string[] {
  if (!node.props || !catalog.erroresDelNodo(node, ifInSchema).length) return [];
  const originales: Record<string, any> = node.props;
  const withKeys = (claves: string[]): UINode => {
    const props: Record<string, any> = {};
    for (const k of claves) setKey(props, k, originales[k]);
    const { props: _, ...rest } = node;
    return claves.length ? { ...rest, props } : rest;
  };
  const errors = (claves: string[]) => catalog.erroresDelNodo(withKeys(claves), ifInSchema);
  const todas = Object.keys(originales);
  // Las obligatorias no se tocan. Una prop sobra, en vez de traer un mal valor, si el componente no la tiene con ninguno.
  const isRequired = (k: string) => errors(todas.filter((x) => x !== k)).some((e) => e.includes(`'${k}' is a required property`));
  const candidates = todas.filter((k) => !isRequired(k));
  const surplus = (k: string) => errors(todas).some((e) => e.startsWith('Additional properties') && e.includes(`'${k}'`));
  const settled = todas.filter((k) => !candidates.includes(k) || acts(originales[k]) || card.eventos.includes(k)
    || (surplus(k) ? ACTING_PROPS.test(k) : BEHAVIOR_PROPS.has(k)));
  if (errors(settled).length) return [];
  const remaining = [...settled];
  const added: Record<string, any> = {};
  const notes: string[] = [];
  const move = (k: string): string => {
    const text = surplus(k) ? visibleText(k, originales[k]) : '';
    if (!text || Object.entries({ ...originales, ...added }).some(([x, v]) => x !== k && v === text)) return '';
    for (const gap of TITLE_PROPS.test(k) ? ['title', ...TEXT_SLOTS] : TEXT_SLOTS) {
      if (hasOwn(originales, gap) || hasOwn(added, gap) || (gap === 'detail' && texts && card.children)) continue;
      const probe: UINode = { ...node, props: { ...withKeys(remaining).props, ...added, [gap]: text } };
      if (catalog.erroresDelNodo(probe, ifInSchema).length) continue;
      added[gap] = text;
      return ` y su texto va en ${gap}`;
    }
    if (!texts || !card.children) return '';
    texts.push({ prop: k, texto: text });
    return ' y su texto va dentro';
  };
  for (const k of todas) {
    if (settled.includes(k)) continue;
    if (!errors([...remaining, k]).length) {
      remaining.push(k);
      continue;
    }
    const value = cpSlice(dumps(originales[k], { ensureAscii: false }), 0, 80);
    // De un componente propio no se sabe qué hace cada prop: si no es sólo aspecto, quitarla puede cambiar lo que hace la pieza.
    if (dropped && !surplus(k) && hasOwn(catalog.propios, node.component) && !STYLE_PROPS.test(k)) {
      dropped.push({ id: node.id, prop: k, error: `${k}=${value}: ${errors([...remaining, k])[0]}` });
    }
    notes.push(surplus(k) ? `${node.id}: ${node.component} no tiene ${k}; se quita ${k}=${value}${move(k)}.`
      : `${node.id}: ${k}=${value} no vale en ${node.component}; se quita.`);
  }
  const final = withKeys(todas.filter((k) => remaining.includes(k)));
  const props = { ...final.props, ...added };
  if (Object.keys(props).length) node.props = props;
  else delete node.props;
  return notes;
}

/** Las reparaciones de los nombres de acción que se pasaron a ASCII: `añadir_gasto → anadir_gasto`. */
function actionsInAscii(writtenIds: Record<string, any>, read: Record<string, any>): string[] {
  function* names(events: Record<string, any>): Generator<any> {
    for (const spec of Object.values(events)) {
      for (const action of Array.isArray(spec) ? spec : [spec]) {
        if (isObj(action)) {
          const a: any = action;
          yield a.send ?? null;
          if (isObj(a.with) && hasKey(a, 'call')) yield* Object.values(a.with);
          else yield* pyIter(truthy(a.with) ? a.with : []);
          yield* pyIter(truthy(a.set) ? a.set : {});
          if (isObj(a.fromItem)) yield* Object.keys(a.fromItem);
        }
      }
    }
  }
  const a = Array.from(names(writtenIds));
  const b = Array.from(names(read));
  const output: string[] = [];
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (typeof a[i] === 'string' && !pyEq(a[i], b[i])) output.push(`${a[i]} → ${pyStr(b[i])}: los nombres van en a-z, 0-9 y _.`);
  }
  return output;
}

function propsWithPositional(line: Line, card: ComponentCard, repairs: string[] | null): Record<string, any> {
  let props: Record<string, any> = { ...readCondition(line.props, card) };
  if (line.has_positional) {
    if (card.positional === null) {
      if (repairs !== null && TITLE_ABOVE.includes(card.component) && typeof line.positional === 'string') {
        repairs.push(`${line.ident}: ${card.component} no lleva título; se quita `
          + `${dumps(line.positional, { ensureAscii: false })}.`);
        return props;
      }
      throw new LineError(`${card.component} no tiene texto posicional; nombra la prop.`, line.ident);
    }
    if (hasOwn(props, card.positional)) {
      if (repairs === null) throw new LineError(`${card.positional} va posicional o nombrada, no las dos.`, line.ident);
      repairs.push(`${line.ident}: ${card.positional} iba posicional y nombrada; se queda la nombrada.`);
      return props;
    }
    const withPositional: Record<string, any> = {};
    setKey(withPositional, card.positional, line.positional);
    for (const k of Object.keys(props)) setKey(withPositional, k, props[k]);
    props = withPositional;
  }
  return props;
}

function validate(node: UINode, catalog: CatalogCore, ident: string, ifInSchema = false): void {
  const errors = catalog.erroresDelNodo(node, ifInSchema);
  if (errors.length) throw new LineError(errors.slice(0, 3).join('; '), ident);
}

// -- alta completa en streaming --------------------------------------------------------------------------------
/** `Diagnostico.texto()`: «línea 3 (id): motivo». */
export function textOf(d: Diagnostic): string {
  const location = strip((d.line ? `línea ${d.line}` : '') + (d.id ? ` (${d.id})` : ''));
  return (location ? location + ': ' : '') + d.message;
}

const enDosSitios = (id: string): string => `${id} cuelga de más de un sitio.`;
const notAttached = (id: string): string => `${id} no cuelga de root.`;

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
    childrenOf(node).forEach((id, index) => {
      if (!positions.has(id)) positions.set(id, { parent: node.id, position: index + 1 });
    });
  }
  return positions;
}

/** `-b, -c`: varias bajas en una línea. */
const MULTIPLE_REMOVALS = /^-\s*[a-z][a-z0-9_]*(?:\s*,\s*-?\s*[a-z][a-z0-9_]*)+$/;

/** Lo que sigue al componente en una línea de nodo: un texto, un enlace, una prop, un evento, los hijos o nada. */
const AFTER_COMPONENT = /^\s*(?:$|["$>]|@?[\p{L}_][\p{L}\p{N}_]*=)/u;

/** Una línea que no se lee como nodo y es texto para el usuario. Ante la duda no es prosa: un nodo mal escrito tiene que
 * dejar un diagnóstico, nunca perderse como una reparación. */
export function looksLikeProse(line: string, table: Map<string, ComponentCard>): boolean {
  const text = strip(line);
  if (/^(?:root\b|[~\[{"@]|-[\p{L}\p{N}_]+(?:[\s,]+-?[\p{L}\p{N}_]+)*$)/u.test(text) || /[\w@]=|\s[>]/.test(text)) return false;
  const words = text.split(/\s+/);
  if (table.has(words[0]) || /^(?:[A-Z][A-Za-z0-9]*$|["$])/.test(words[1] ?? '')) return false;
  if (/^\p{Ll}/u.test(words[0])) {
    const components = new Set([...table.keys()].map((name) => name.toLowerCase()));
    const rest = text.slice(words[0].length).trimStart();
    // `t text "Hola"`: el componente en minúscula. `t texto "Hola"`: el componente traducido.
    if (components.has((words[1] ?? '').toLowerCase()) && AFTER_COMPONENT.test(rest.slice(words[1].length))) return false;
    if (/^\S+\s+"[^"]*"?$/.test(rest)) return false;
    // `main title Text "T"`: un id con espacios delante de un componente de verdad.
    if ([2, 3].some((k) => table.has(words[k] ?? '') && /^["$]/.test(words[k + 1] ?? ''))) return false;
  }
  return /\p{L}/u.test(text) && (words.length > 1 || /[.:!?…]$/.test(text));
}

/** Los ids de una lista `> a,b` al final de una línea que no se pudo leer entera. */
function childrenFromText(text: string): string[] {
  const m = /(?:^|\s)>\s*([^>"{}[\]=]+)$/.exec(strip(text));
  if (!m) return [];
  return unique(m[1].split(',').map((h) => normalizeId(strip(h))).filter((h): h is string => h !== null));
}

/** Los hijos de una línea corregida: los suyos si trae todos los de la original; si no, los originales y los que añade. */
function fixedChildren(originales: string[], writtenIds: string[]): string[] {
  if (originales.every((h) => writtenIds.includes(h))) return writtenIds;
  return [...originales, ...writtenIds.filter((h) => !originales.includes(h))];
}

interface FixedLine { id: string; raw: string; parent: string | null }

/** Las líneas de la respuesta a un reintento, con su id y el de la línea de la que cuelgan por la sangría. */
function fixedLines(lines: string[]): FixedLine[] {
  const stack: Array<[number, string]> = [];
  const output: FixedLine[] = [];
  for (const raw of lines) {
    const id = normalizeId(splitWs(raw)[0]?.replace(/^-/, '') ?? '');
    if (!id) continue;
    const level = indent(raw);
    while (stack.length && stack[stack.length - 1][0] >= level) stack.pop();
    output.push({ id, raw, parent: stack.length ? stack[stack.length - 1][1] : null });
    stack.push([level, id]);
  }
  return output;
}

/** Las reglas que añade la lectura 1.3. */
export const tolerant = (compat: ReaderCompatibility): boolean => compat !== '1.0' && compat !== '1.2';

/** El id de un nodo, como lo valida el esquema. */
const NODE_ID = /^[a-z][a-z0-9_]{0,63}$/;

/** Lo que se ve de una pantalla a medio llegar: los nodos a los que se llega desde root, en orden. */
interface Tree {
  children: Map<string, string[]>;                 // nodo visible → sus hijos visibles
  level: Map<string, number>;
  wholeLists: Set<string>;                         // los que enseñan su lista entera
  withList: Set<string>;                        // los que se publican con `children`, aunque esté vacía
  namedBy: Map<string, string | null>;           // hijo de una lista `>` → quién lo nombra; null: más de uno
}

/** `Flujo`: un alta completa que llega por trozos. `alimentar` devuelve las publicaciones nuevas; `cerrar` da el árbol
 * final y lo que hay que pedirle al modelo. */
export class Flow {
  readonly tabla: Map<string, ComponentCard>;
  pending = '';
  nodos = new Map<string, UINode>();            // válidos, en orden de llegada
  published = new Map<string, UINode>();        // id → el nodo tal como se publicó
  diagnosticos: Diagnostic[] = [];
  private nodeLines = new Map<string, number>();
  private rejections = new Map<number, { id: string; source: string; children: string[] | null }>();  // null: no se leyó su lista
  private syntaxGaps = new Set<string>();
  private parentsByIndent = new Map<string, string | null>();
  private result: [UINode[], Diagnostic[]] | null = null;
  n = 0;
  cerrado = false;
  retried = false;
  reparaciones: string[] = [];                  // lo que el motor arregló sin cambiar lo pedido
  root_rejected = false;
  rejected_children = new Set<string>();
  first: string | null = null;                // el id de la primera línea si valió; '' si no valió
  provisional = new Map<string, UINode>();      // el nodo de la línea que aún no llegó entera, si ya se lee
  alias = new Alias();
  titles = new Map<string, string>();          // id de una tabla, lista o gráfica → el Text de su título encima
  // El árbol que dice la sangría.
  base: number | null = null;
  stack: Array<[number, string | null]> = [];
  implicit = new Map<string, string[]>();
  at_margin = new Set<string>();
  indented = false;
  has_root = false;
  provisional_parent: string | null = null;
  // Nodo sin hijos → lo último que se escribió dentro de él y va detrás, con su sangría y si puede llevar hijos.
  private moved = new Map<string, { id: string; relative: number; acceptsChildren: boolean }>();
  private readonly assembler: LineAssembler;
  private readonly tolerant: boolean;
  private strayTexts = new Map<string, StrayText[]>();   // 1.3: los textos que cada pieza dibuja dentro, delante de sus hijos
  private startsOver = false;               // root va dos veces: el modelo reescribe la pantalla y vale lo último
  private deshacer: (() => void) | null = null;  // vuelve a antes de la última línea, si la siguiente la completa
  private journal: Array<() => void> | null = null;   // cómo deshacer cada cosa que toca la línea en curso
  private tree: Tree | null = null;            // lo que se ve sin la línea a medias; null: hay que recorrerlo entero
  private touched: string[] = [];                // lo que cambió la última línea en `arbol`: el padre y el nodo nuevo
  private dirty = new Set<string>();            // lo que se publicó con la línea a medias y puede no estar como en `arbol`
  private hasTexts = false;
  private dropped: Array<RemovedValue & { line: number; source: string }> = [];
  private conditions = new Map<string, any>();  // 1.5: el `si` de cada nodo tal como se escribió
  private accepting = new Set<UINode>();           // nodos que ya se comprobó que llevan hijos
  private oddIds = false;

  readonly catalogo: CatalogCore;

  constructor(givenCatalog: CatalogCore, readonly compat: ReaderCompatibility = '1.5') {
    const catalog = givenCatalog.paraCondiciones(extended(compat));
    this.catalogo = catalog;
    this.tabla = cards(catalog);
    this.assembler = new LineAssembler(catalog, this.tabla);
    this.tolerant = tolerant(compat);
    this.startIndent();
  }

  private put<V>(map: Map<any, V>, key: string | number, value: V): void {
    if (this.journal && map.has(key)) {
      const before = map.get(key)!;
      this.journal.push(() => map.set(key, before));
    } else this.journal?.push(() => map.delete(key));
    map.set(key, value);
  }

  private add(set: Set<string>, value: string): void {
    if (set.has(value)) return;
    this.journal?.push(() => set.delete(value));
    set.add(value);
  }

  private remove(de: Map<string, any> | Set<string>, key: string): void {
    if (!de.has(key)) return;
    if (this.journal) {
      // El orden de llegada importa: se guarda entero. Quitar algo es raro.
      const before = [...de as Iterable<any>];
      this.journal.push(() => {
        de.clear();
        for (const x of before) if (de instanceof Map) de.set(x[0], x[1]); else de.add(x);
      });
    }
    de.delete(key);
  }

  private startIndent(): void {
    this.base = null;
    this.stack = [];
    this.implicit = new Map();
    this.moved = new Map();
    this.at_margin = new Set();
    this.indented = false;
    this.has_root = false;
    this.provisional_parent = null;
  }

  /** La sangría relativa, el padre que le da la sangría y si va al margen después de root. No cambia nada. */
  private locate(lineIndent: number, ident: string | null): [number, string | null, boolean] {
    const base = this.base === null ? lineIndent : this.base;
    const relative = Math.max(0, lineIndent - base);
    if (ident === 'root') return [relative, null, false];
    const stack = [...this.stack];
    while (stack.length && stack[stack.length - 1][0] >= relative) stack.pop();
    if (stack.length) return [relative, stack[stack.length - 1][1], false];
    if (relative === 0 && this.has_root) return [relative, 'root', true];
    return [relative, null, false];
  }

  private pushIndent(relative: number, ident: string | null): void {
    while (this.stack.length && this.stack[this.stack.length - 1][0] >= relative) this.stack.pop();
    this.stack.push([relative, ident]);
    if (ident !== null) this.remove(this.moved, ident);
    this.indented = this.indented || relative > 0;
    this.has_root = this.has_root || ident === 'root';
  }

  /** `hijo` pasa a colgar, por la sangría, de `padre`: la última línea de un id decide dónde va. */
  private attach(parent: string | null, child: string, atMargin: boolean): void {
    for (const [id, children] of this.implicit) {
      if (children.includes(child)) this.put(this.implicit, id, children.filter((h) => h !== child));
    }
    this.remove(this.at_margin, child);
    if (parent === null) return;
    this.put(this.implicit, parent, [...(this.implicit.get(parent) ?? []), child]);
    if (!NODE_ID.test(child)) this.oddIds = true;
    if (atMargin) this.add(this.at_margin, child);
    if (!this.nodos.has(parent)) this.add(this.rejected_children, child);   // su padre no valió: no sube a una raíz nueva
  }

  /** `ErrorDeLinea` si el nodo `padre` no admite a `hijo` debajo. */
  private checkCanAttach(parent: string, child: string): void {
    const node = this.nodos.get(parent);
    if (node === undefined) return;
    // Llevar hijos depende del nodo; de cada hijo sólo cuenta que su id valga. Comprobado una vez, no se repite con todos.
    const safe = !this.oddIds && !this.strayTexts.get(parent)?.length && NODE_ID.test(child);
    if (safe && this.accepting.has(node)) return;
    const children = childrenOf(this.materialize(new Map([[parent, node]])).get(parent)).filter((h) => h !== child);
    const errors = this.catalogo.erroresDelNodo(withChildren(node, [...children, child]));
    if (errors.length) {
      throw new LineError(`${child} va más adentro que ${parent}, pero ` + errors.slice(0, 2).join('; ').replace(/\.+$/, '')
        + ': sácalo de su sangría o ponlo dentro de un contenedor.', child);
    }
    if (safe) this.accepting.add(node);
  }

  /** El contenedor que iba demasiado adentro de `padre` y ya se puso detrás, si por su sangría `hijo` es suyo: menos que el
   * contenedor y más que `padre`. Con la misma sangría que el contenedor es su hermano. */
  private movedContainer(parent: string | null, relative: number, child: string): string | null {
    const box = parent === null ? undefined : this.moved.get(parent);
    if (!box?.acceptsChildren || relative >= box.relative || box.id === child) return null;
    try {
      this.checkCanAttach(box.id, child);
      return box.id;
    } catch (exc) {
      if (exc instanceof LineError) return null;
      throw exc;
    }
  }

  /** `contenedorRecolocado`, que desde ahora ocupa en la pila el nivel de `padre`: lo siguiente también va dentro. */
  private enterMoved(parent: string | null, relative: number, child: string): string | null {
    const box = this.movedContainer(parent, relative, child);
    if (box === null) return null;
    this.stack = this.stack.map(([level, id]) => [level, id === parent ? box : id]);
    this.reparaciones.push(`Línea ${this.n} (${child}): va dentro de ${box}, que tenía sangría de más.`);
    return box;
  }

  private move(parent: string, id: string, relative: number, component: string | null): void {
    if (this.compat !== '1.0') this.put(this.moved, parent, { id, relative, acceptsChildren: this.tabla.get(component ?? '')?.children !== false });
  }

  /** De quién cuelga `hijo`, que por la sangría va dentro de `padre`, y la nota si cambia. */
  private acceptingParent(parent: string, child: string): [string, string | null] {
    try {
      this.checkCanAttach(parent, child);
      return [parent, null];
    } catch (exc) {
      if (!(exc instanceof LineError)) throw exc;
      const card = this.tabla.get(this.nodos.get(parent)!.component ?? '');
      if (card === undefined || card.children) throw exc;
      const idents = this.stack.map(([, i]) => i);
      const end = idents.includes(parent) ? idents.lastIndexOf(parent) : 0;
      for (const arriba of idents.slice(0, end).reverse()) {
        if (arriba === null || !this.nodos.has(arriba)) break;
        try {
          this.checkCanAttach(arriba, child);
        } catch (other) {
          if (other instanceof LineError) continue;
          throw other;
        }
        return [arriba, `${child} iba dentro de ${parent}, que no admite hijos: va detrás, en ${arriba}.`];
      }
      throw exc;
    }
  }

  /** El Text del título de una tabla, lista o gráfica con texto posicional, para ponerlo encima en el mismo padre. */
  private titleAbove(parsed: Line, parent: string | null, atMargin: boolean): UINode | null {
    const card = this.tabla.get(parsed.component ?? '');
    const text = parsed.positional;
    if (card === undefined || !TITLE_ABOVE.includes(card.component) || card.positional !== null
      || !parsed.has_positional || typeof text !== 'string' || !strip(text) || !this.tabla.has('Text') || parent === null
      || parent === parsed.ident || parsed.ident === 'root'
      || [...this.nodos.values()].some((n) => childrenOf(n).includes(parsed.ident))) {
      return null;
    }
    let ident = this.titles.get(parsed.ident);
    if (ident === undefined) {
      ident = `${parsed.ident}_titulo`;
      let n = 2;
      while (this.nodos.has(ident) || this.alias.forms.has(ident)) {
        ident = `${parsed.ident}_titulo_${n}`;
        n++;
      }
    }
    const props: Record<string, any> = { text: text, style: 'subtitle' };
    const { si } = readCondition(parsed.props, card);
    if (si !== undefined) props.si = deepCopy(si);   // se ve y se esconde con su tabla
    const titulo: UINode = { id: ident, component: 'Text', props };
    try {
      validate(titulo, this.catalogo, ident);
      if (!atMargin) this.checkCanAttach(parent, ident);
    } catch (exc) {
      if (exc instanceof LineError) return null;
      throw exc;
    }
    parsed.positional = null;
    parsed.has_positional = false;
    return titulo;
  }

  /** Los nodos con los hijos que dice la sangría añadidos tras los de su lista `>`. */
  private materialize(nodes: Map<string, UINode>, extra: [string, string] | null = null, forPublishing = false): Map<string, UINode> {
    const implicit = new Map<string, string[]>();
    for (const [p, h] of this.implicit) implicit.set(p, [...h]);
    if (extra !== null) {
      if (!implicit.has(extra[0])) implicit.set(extra[0], []);
      implicit.get(extra[0])!.push(extra[1]);
    }
    const hasText = [...nodes.keys()].some((id) => this.strayTexts.get(id)?.length);
    if (!hasText && ![...implicit.values()].some((h) => h.length)) return nodes;
    const named = new Set<string>();
    for (const node of nodes.values()) for (const h of childrenOf(node)) named.add(h);
    const output = new Map<string, UINode>();
    for (const [ident, node] of nodes) {
      const propios = [...childrenOf(node)];
      const more = (implicit.get(ident) ?? []).filter((h) => !named.has(h) && !propios.includes(h)
        && (!forPublishing || !this.syntaxGaps.has(h) || nodes.has(h))
        && (!this.at_margin.has(h) || this.indented)
        && (this.compat === '1.0' || this.tabla.get(node.component)?.children !== false));
      const texts = (this.strayTexts.get(ident) ?? []).map((text) =>
        nodeFromText(textNodeId(ident, text.prop, (id) => nodes.has(id) || output.has(id)), text));
      output.set(ident, more.length || texts.length ? withChildren(node, [...texts.map((x) => x.id), ...propios, ...more]) : node);
      for (const text of texts) output.set(text.id, text);
    }
    return output;
  }

  /** Las publicaciones que deja este trozo. */
  feed(chunk: string): UINode[][] {
    this.pending += chunk;
    const publications: UINode[][] = [];
    while (this.pending.includes('\n')) {
      const k = this.pending.indexOf('\n');
      const line = this.pending.slice(0, k);
      this.pending = this.pending.slice(k + 1);
      this.provisional = new Map();
      this.provisional_parent = null;
      for (const publication of this.receive(line)) if (publication.length) publications.push(publication);
    }
    // Lo que lleva una línea partida sólo cambia al llegar otra línea entera.
    if (this.assembler.open === null || chunk.includes('\n')) this.provisional = this.readPending();
    const publication = this.publish();
    if (publication.length) publications.push(publication);
    return publications;
  }

  /** Una línea escrita: puede quedar a la espera de las siguientes o completar la anterior. */
  private receive(line: string): UINode[][] {
    return this.compat === '1.0' ? [this.line(line)] : this.assembler.put(line).map((logicalLine) => this.logicalLine(logicalLine));
  }

  private logicalLine(logicalLine: LogicalLine): UINode[] {
    if (logicalLine.replaces) this.deshacer?.();
    this.deshacer = this.remember();
    const publication = this.line(logicalLine.raw);
    if (logicalLine.joined) this.reparaciones.push(joinNote(logicalLine, this.n));
    this.n += logicalLine.n - 1;
    return publication;
  }

  /** Cómo volver al estado de ahora: lo que toque la línea queda en `diario`. Lo publicado no se recuerda: ya se vio. */
  private remember(): () => void {
    const { n, base, indented, has_root, root_rejected, first, startsOver } = this;
    const stack = [...this.stack];
    const diagnostics = this.diagnosticos.length;
    const repairs = this.reparaciones.length;
    const journal: Array<() => void> = [];
    this.journal = journal;
    return () => {
      while (journal.length) journal.pop()!();
      Object.assign(this, { n, base, con_sangria: indented, hay_root: has_root, root_rechazado: root_rejected, primero: first, vuelveAEmpezar: startsOver, pila: stack });
      this.diagnosticos.length = diagnostics;
      this.reparaciones.length = repairs;
      this.tree = null;
    };
  }

  private readPending(): Map<string, UINode> {
    // Una línea partida se enseña con lo que lleva, sin la línea que está llegando.
    const rawLine = this.assembler.open?.replace(/,\s*$/, '') ?? this.pending;
    const text = strip(rawLine);
    if (this.cerrado || !text) return new Map();
    try {
      const parsed = readLine(closeTail(text));
      if (parsed.tipo !== 'alta' || this.nodos.has(parsed.ident)) return new Map();   // nunca pisa una línea entera
      // Sin tolerancia: `style=ti` es un valor a medias, no uno que no vale.
      const node = nodeFromLine(parsed, this.catalogo, this.tabla, { reparaciones: [], ifInSchema: !partials(this.compat) });
      if (this.catalogo.version === '1.1' && nodeQueries(node, this.catalogo.queryProps(node.component)).length) {
        // Una consulta no se enseña hasta que llega su línea entera. Una pieza propia puede verse ya sin ella: no se quita.
        return this.catalogo.ampliado ? this.lastGood(text) : new Map();
      }
      let [, parent, atMargin] = this.locate(indent(rawLine), parsed.ident);
      if (atMargin && !this.indented) parent = null;
      parent = this.movedContainer(parent, indent(rawLine) - (this.base ?? 0), parsed.ident) ?? parent;
      if (parent !== null) [parent] = this.acceptingParent(parent, parsed.ident);
      this.provisional_parent = parent;          // la sangría llega antes que el resto: ya se sabe dónde va
      return new Map([[parsed.ident, node]]);
    } catch (exc) {
      if (!(exc instanceof LineError)) throw exc;
      return this.lastGood(text);
    }
  }

  /** A medias de una palabra no se lee: se queda la última lectura buena de esta línea. */
  private lastGood(text: string): Map<string, UINode> {
    const output = new Map<string, UINode>();
    for (const [i, n] of this.provisional) {
      if (new RegExp(`^${reEscape(i)}(?:[${WS}]|$)`, 'u').test(text)) output.set(i, n);
    }
    return output;
  }

  private line(line: string): UINode[] {
    if (!strip(line)) return [];
    this.n += 1;
    // Salvo que la línea sólo añada un nodo nuevo, lo que se ve se vuelve a recorrer.
    let tree = this.tree;
    this.tree = null;
    this.touched = [];
    let parsed: Line | null = null;
    const lineIndent = indent(line);
    const previousBase = this.base;
    if (this.base === null) this.base = lineIndent;
    let [relative, parent, atMargin] = this.locate(lineIndent, null);
    let titulo: UINode | null = null;
    let indentRepaired = false;
    let node: UINode;
    try {
      parsed = readLine(this.withComponent(this.withId(line, relative)));
      [relative, parent, atMargin] = this.locate(lineIndent, parsed.ident);
      if (parsed.tipo !== 'alta') {
        throw new LineError('En una pantalla nueva sólo van líneas de nodo (para borrar, la vista tiene que existir).',
          parsed.ident);
      }
      for (const note of this.alias.check(parsed, (ident) => this.journal?.push(() => this.alias.forms.delete(ident)))) {
        if (!this.reparaciones.includes(`${note}: los ids van en a-z, 0-9 y _.`)) {
          this.reparaciones.push(`${note}: los ids van en a-z, 0-9 y _.`);
        }
      }
      if (this.nodos.has(parsed.ident) && this.stack.some(([s, i]) => s < relative && i === parsed!.ident)) {
        // Por la sangría va dentro de otro nodo con su mismo id: es otro y se numera.
        const old = parsed.ident;
        let n = 2;
        while (this.nodos.has(`${old}_${n}`)) n++;
        parsed.ident = `${old}_${n}`;
        this.reparaciones.push(`${old} va dentro de otro ${old}: el de dentro se llama ${parsed.ident}.`);
      }
      if (parsed.ident === 'root' && this.nodos.has('root')) this.startsOver = true;
      if (this.isOtherNode(parsed, parent, atMargin)) {
        const old = parsed.ident;
        let n = 2;
        while (this.nodos.has(`${old}_${n}`) || this.alias.forms.has(`${old}_${n}`)) n++;
        parsed.ident = `${old}_${n}`;
        this.reparaciones.push(`Línea ${this.n} (${old}): el id ya es de otro nodo; éste se llama ${parsed.ident}.`);
      }
      if (parent !== null && parent !== parsed.ident && !atMargin) {
        let note: string | null;
        const box = this.enterMoved(parent, relative, parsed.ident);
        if (box !== null) indentRepaired = true;
        const written: string = box ?? parent;
        [parent, note] = this.acceptingParent(written, parsed.ident);
        if (note) {
          this.move(written, parsed.ident, relative, parsed.component);
          indentRepaired = true;
          const repair = this.compat !== '1.0' ? `Línea ${this.n} (${parsed.ident}): ${note}` : note;
          if (!this.reparaciones.includes(repair)) this.reparaciones.push(repair);
        }
      }
      titulo = this.titleAbove(parsed, parent, atMargin);
      const texts: StrayText[] = [];
      const dropped: RemovedValue[] = [];
      node = nodeFromLine(parsed, this.catalogo, this.tabla, { reparaciones: this.reparaciones, tolerate: this.tolerant, notifyProps: partials(this.compat), ifInSchema: !partials(this.compat), textos: texts, dropped });
      for (const q of dropped) this.dropped.push({ ...q, line: this.n, source: strip(line) });
      this.strayTexts.set(node.id, texts);
      this.hasTexts = this.hasTexts || texts.length > 0;
      if (this.compat !== '1.0') this.recordIndent(relative, node.id, parent, indentRepaired);
      if (this.compat !== '1.0' || this.catalogo.version === '1.1') this.put(this.nodeLines, node.id, this.n);
      if (this.nodos.has(parsed.ident)) {
        if (pyEq(this.nodos.get(parsed.ident), node)) {
          this.pushIndent(relative, parsed.ident);  // la misma línea otra vez: sólo cuenta su sitio
          if (titulo !== null) {
            this.put(this.nodos, titulo.id, titulo);
            this.attach(parent, titulo.id, atMargin);
          }
          this.attach(parent, parsed.ident, atMargin);
          return this.publish();
        }
        // La última línea de un id gana (también en el reintento).
        if (!this.retried) this.reparaciones.push(`${parsed.ident} va dos veces: vale la línea ${this.n}.`);
        this.remove(this.nodos, parsed.ident);        // vuelve a entrar al final, en el orden de llegada
        tree = null;                          // el de antes podía nombrar hijos
      }
    } catch (exc) {
      if (!(exc instanceof LineError)) throw exc;
      if (this.compat !== '1.0' && parsed === null && looksLikeProse(line, this.tabla)) {
        this.base = previousBase;
        this.reparaciones.push(`Línea ${this.n}: se descarta texto dentro del bloque.`);
        this.tree = tree;
        return [];
      }
      this.diagnosticos.push(diag(this.n, exc.ident, exc.reason));
      if (this.first === null) this.first = '';
      if (exc.ident === 'root' || ROOT_LINE.test(strip(line))) this.root_rejected = true;
      if (parsed !== null && parsed.tipo === 'alta' && !this.nodos.has(parsed.ident)) {
        for (const h of parsed.children) this.add(this.rejected_children, h);
      }
      if (this.compat !== '1.0' && parsed === null) for (const h of childrenFromText(line)) this.add(this.rejected_children, h);
      // Lo que va más adentro que una línea rechazada cuelga de ella (y tampoco se ve), no de su abuelo.
      const failed = parsed?.ident ?? (this.compat !== '1.0' ? exc.ident : null);
      const ident = failed !== null && !this.nodos.has(failed) ? failed : null;
      if (this.compat !== '1.0') {
        if (parsed === null && ident !== null) this.add(this.syntaxGaps, ident);
        const anterior = this.rejections.get(this.n - 1);
        const id = ident ?? (exc.ident === null && /^[\s]*[\[\]{}",]/.test(line) ? anterior?.id : undefined);
        // Un nodo al que se le cambió el id se pide ya con el nuevo.
        const source = this.tolerant && id && id === parsed?.ident ? strip(line).replace(/^\S+/, (written) =>
          (new RegExp(`^${reEscape(written)}_\\d+$`).test(id) ? id : written)) : strip(line);
        if (id) this.put(this.rejections, this.n, { id, source,
          children: parsed?.children ?? (ident === null ? anterior?.children : undefined) ?? null });
        if (ident !== null && parent !== null && parent !== ident && !atMargin) {
          // Su hueco queda donde iría la línea corregida: nunca dentro de un nodo que no admite hijos.
          try {
            const written: string = this.enterMoved(parent, relative, ident) ?? parent;
            const [slot, note] = this.acceptingParent(written, ident);
            parent = slot;
            if (note) this.move(written, ident, relative, parsed?.component ?? splitWs(line)[1] ?? '');
            if (note) this.reparaciones.push(`Línea ${this.n} (${ident}): ${note}`);
          } catch (other) {
            if (!(other instanceof LineError)) throw other;
            parent = null;
          }
        }
      }
      this.pushIndent(relative, ident);
      if (ident !== null && parent !== null && parent !== ident) this.attach(parent, ident, atMargin);
      return [];
    }
    if (titulo !== null) {
      this.put(this.nodos, titulo.id, titulo);
      this.put(this.titles, node.id, titulo.id);
      if (this.compat !== '1.0') this.put(this.nodeLines, titulo.id, this.n);
      this.attach(parent, titulo.id, atMargin);
      this.reparaciones.push(`${node.id}: ${node.component} no lleva título; `
        + `${dumps(titulo.props!.text, { ensureAscii: false })} va encima, como ${titulo.id}.`);
    }
    // Un nodo que no estaba, del que nadie esperaba nada y sin cambios en la regla del margen: basta con añadirlo.
    const hadIndent = this.indented;
    const fresh = titulo === null && !this.nodos.has(node.id) && !this.wasAttached(node.id);
    this.put(this.nodos, node.id, node);
    if (this.first === null) this.first = node.id;
    this.pushIndent(relative, node.id);
    if (tree !== null && fresh && this.indented === hadIndent) {
      const slot = this.slotOf(tree, node, atMargin && !this.indented ? null : parent);
      if (slot !== null) {
        this.tree = tree;
        this.extendTree(tree, node, slot);
      }
    }
    this.attach(parent !== node.id ? parent : null, node.id, atMargin);
    if (this.compat !== '1.0') this.evictChildren(node.id);
    return this.publish();
  }

  /** Lectura 1.3: si una línea con un id que ya existe es otro nodo y no la misma línea reescrita. Cada uno cuelga de su
   * sitio por la sangría y cambia el padre, el componente o el texto con que se reconoce. */
  private isOtherNode(parsed: Line, parent: string | null, atMargin: boolean): boolean {
    const id = parsed.ident;
    const before = this.nodos.get(id);
    if (!this.tolerant || this.startsOver || before === undefined || id === 'root' || parent === null || parent === id || atMargin) return false;
    const owner = [...this.implicit].find(([, children]) => children.includes(id))?.[0];
    if (owner === undefined || this.at_margin.has(id) || [...this.nodos.values()].some((n) => childrenOf(n).includes(id))) return false;
    if (parsed.component !== before.component) return true;
    const card = this.tabla.get(before.component);
    const claves = [card?.positional, 'name', 'title', 'text', 'label'].filter((k): k is string => typeof k === 'string');
    const value = (k: string) => (k === card?.positional && parsed.has_positional ? parsed.positional : parsed.props[k]);
    const common = claves.filter((k) => value(k) !== undefined && before.props?.[k] !== undefined);
    // Sin un texto con que reconocerlas (dos tablas, dos gráficas), son la misma si traen lo mismo.
    const differs = common.length ? common.some((k) => !pyEq(value(k), before.props![k])) : !pyEq(readCondition(parsed.props, card), before.props ?? {});
    return differs || parent !== owner;
  }

  /** Lo que esperaba dentro de `id` cuando su línea no valía, si al final es un componente sin hijos, va detrás. */
  private evictChildren(id: string): void {
    const children = this.implicit.get(id);
    if (!children?.length || this.tabla.get(this.nodos.get(id)!.component)?.children !== false) return;
    this.remove(this.implicit, id);
    const list = [...this.implicit].find(([, others]) => others.includes(id));
    const parent = list?.[0] ?? [...this.nodos.values()].find((n) => childrenOf(n).includes(id))?.id ?? null;
    for (const child of children) {
      if (parent === null || this.nodos.has(parent)) this.remove(this.rejected_children, child);
      if (this.at_margin.has(id)) this.add(this.at_margin, child);
      this.put(this.parentsByIndent, child, parent);
      if (parent !== null) {
        this.reparaciones.push(`Línea ${this.nodeLines.get(child) ?? this.n} (${child}): ${child} iba dentro de ${id}, `
          + `que no admite hijos: va detrás, en ${parent}.`);
      }
    }
    if (list) {
      const k = list[1].indexOf(id) + 1;
      this.put(this.implicit, list[0], [...list[1].slice(0, k), ...children, ...list[1].slice(k)]);
    } else if (parent !== null) this.put(this.implicit, parent, [...children, ...(this.implicit.get(parent) ?? [])]);
  }

  private recordIndent(relative: number, id: string, parent: string | null, repaired: boolean): void {
    const anterior = this.parentsByIndent.get(id);
    const parentLevel = [...this.stack].reverse().find(([, i]) => i === parent)?.[0];
    if (!repaired && relative > 0 && parentLevel !== undefined && relative !== parentLevel + 2) {
      this.reparaciones.push(`Línea ${this.n} (${id}): sangría ambigua, se lee bajo ${parent}.`);
    }
    if (anterior !== undefined && anterior !== parent) {
      this.reparaciones.push(`Línea ${this.n} (${id}): la sangría cambia el padre de ${anterior ?? 'ninguno'} a ${parent ?? 'ninguno'}.`);
    }
    this.put(this.parentsByIndent, id, parent);
  }

  /** `p_turno "En turno"` se lee como un Card con ese título; `comida "Comidas" Panel …` pone el componente delante. */
  private withComponent(line: string): string {
    const text = strip(line);
    const m = NO_COMPONENT.exec(text);
    if (!m) return line;
    const [, ident, quoted, comp, rest] = m;
    let fresh: string;
    let note: string;
    if (comp !== undefined && this.tabla.has(comp) && (!rest || isSpace(rest[0]))) {
      fresh = `${ident} ${comp} ${quoted}${rest}`;
      note = `${ident}: ${comp} iba detrás del texto.`;
    } else if (comp === undefined && !strip(rest) && this.tabla.has('Card')) {
      fresh = `${ident} Card ${quoted}`;
      note = `${ident}: sin componente; con su texto, se lee como Card.`;
    } else {
      return line;
    }
    this.reparaciones.push(note);
    return line.slice(0, line.length - lstrip(line).length) + fresh;
  }

  /** Una línea con sangría que empieza por un componente del catálogo, sin id: se le pone uno (`grid_1`). */
  private withId(line: string, relative: number): string {
    const text = strip(line);
    const comp = matchAt(COMP, text, 0);
    if (relative <= 0 || !comp || !this.tabla.has(comp[0]) || (end(comp) < text.length && !' \t"'.includes(text[end(comp)]))) {
      return line;
    }
    const base = comp[0].toLowerCase();
    let k = 1;
    while (this.nodos.has(`${base}_${k}`) || this.alias.forms.has(`${base}_${k}`)) k++;
    const ident = `${base}_${k}`;
    this.reparaciones.push(`Una línea ${comp[0]} sin id: se llama ${ident}.`);
    return line.slice(0, line.length - lstrip(line).length) + ident + ' ' + text;
  }

  private visible(): [string[], Map<string, string[]>, Map<string, UINode>] {
    const order: string[] = [];
    const children = new Map<string, string[]>();
    let extra: [string, string] | null = null;
    if (this.provisional.size && this.provisional_parent !== null) {
      extra = [this.provisional_parent, this.provisional.keys().next().value as string];
    }
    // Los huecos de sintaxis guardan su lugar para reintentar. Los hermanos listos siguen llegando al renderizador.
    const nodes = this.materialize(new Map([...this.provisional, ...this.nodos]), extra, this.compat !== '1.0');
    const walk = (ident: string, depth: number) => {
      order.push(ident);
      children.set(ident, []);
      for (const child of childrenOf(nodes.get(ident))) {
        if (!nodes.has(child) || children.has(child) || depth >= this.catalogo.max_profundidad) break;
        children.get(ident)!.push(child);
        walk(child, depth + 1);
      }
    };
    if (nodes.has('root')) walk('root', 0);
    return [order, children, nodes];
  }

  /** `publicar` recorriendo todo: la 1.0, y las pantallas con textos sueltos. */
  private publishAll(): UINode[] {
    const [order, children, nodes] = this.visible();
    const output: UINode[] = [];
    for (const ident of order) {
      let node = nodes.get(ident)!;
      if (hasOwn(node, 'children')) node = withChildren(node, [...children.get(ident)!]);
      if (!pyEq(this.published.get(ident) ?? null, node)) {
        output.push(node);
        this.published.set(ident, node);
      }
    }
    return output;
  }

  /** Si algún nodo espera a `id` entre los que le cuelgan por la sangría, o `id` espera hijos. */
  private wasAttached(id: string): boolean {
    if (this.implicit.get(id)?.length || this.syntaxGaps.has(id)) return true;
    for (const children of this.implicit.values()) if (children.includes(id)) return true;
    return false;
  }

  /** Los hijos que la sangría añade a `nodo`, en la forma en que se publican. */
  private attachedChildren(node: UINode, nodes: Map<string, UINode>, namedBy: Map<string, string | null>, extra: [string, string] | null): string[] {
    const owned = this.implicit.get(node.id) ?? [];
    const list = extra?.[0] === node.id ? [...owned, extra[1]] : owned;
    if (!list.length || this.tabla.get(node.component)?.children === false) return [];
    return list.filter((h) => !namedBy.has(h) && (!this.syntaxGaps.has(h) || nodes.has(h))
      && (this.indented || !this.at_margin.has(h)));
  }

  /** Lo que se ve de `nodos` desde root. Un hijo que falta corta la lista: los de detrás esperan. */
  private walk(nodes: Map<string, UINode>, extra: [string, string] | null): Tree {
    const namedBy = new Map<string, string | null>();
    for (const [id, node] of nodes) for (const h of childrenOf(node)) namedBy.set(h, namedBy.has(h) ? null : id);
    const tree: Tree = { children: new Map(), level: new Map(), wholeLists: new Set(), withList: new Set(), namedBy };
    const visit = (id: string, level: number) => {
      const node = nodes.get(id)!;
      const vistos: string[] = [];
      tree.children.set(id, vistos);
      tree.level.set(id, level);
      const all = [...childrenOf(node), ...this.attachedChildren(node, nodes, namedBy, extra)];
      if (all.length || hasOwn(node, 'children')) tree.withList.add(id);
      for (const child of all) {
        if (!nodes.has(child) || tree.children.has(child) || level >= this.catalogo.max_profundidad) return;
        vistos.push(child);
        visit(child, level + 1);
      }
      tree.wholeLists.add(id);
    };
    if (nodes.has('root')) visit('root', 0);
    return tree;
  }

  /** Dónde aparece en `arbol` un nodo que llega nuevo: en quién, o '' si todavía no se ve. Null si cambia algo más. */
  private slotOf(tree: Tree, node: UINode, parent: string | null): { en: string; entero: boolean } | '' | null {
    const { id } = node;
    if (id === 'root' || tree.children.has(id)) return null;
    const propios = childrenOf(node);
    for (const [k, h] of propios.entries()) {
      if (h === id || this.nodos.has(h) || tree.namedBy.has(h) || this.wasAttached(h) || propios.indexOf(h) !== k) return null;
    }
    const namer = tree.namedBy.get(id);
    if (namer === null) return null;
    const en = namer ?? parent;
    if (en === null) return '';
    const vistos = tree.children.get(en);
    if (vistos === undefined || tree.level.get(en)! >= this.catalogo.max_profundidad) return vistos === undefined ? '' : null;
    const owner = this.nodos.get(en)!;
    if (namer === undefined) {
      if (this.tabla.get(owner.component)?.children === false) return null;
      return tree.wholeLists.has(en) ? { en, entero: true } : '';
    }
    // Va en la lista `>` de otro: se ve si es justo el que faltaba, y el siguiente también falta o no hay más.
    const list = childrenOf(owner);
    if (list[vistos.length] !== id) return '';
    const following = list[vistos.length + 1];
    if (following !== undefined) return this.nodos.has(following) ? null : { en, entero: false };
    return this.attachedChildren(owner, this.nodos, tree.namedBy, null).length ? null : { en, entero: true };
  }

  private extendTree(tree: Tree, node: UINode, slot: { en: string; entero: boolean } | ''): void {
    for (const h of childrenOf(node)) tree.namedBy.set(h, node.id);
    if (slot === '') return;
    const { en, entero: whole } = slot;
    tree.children.get(en)!.push(node.id);
    tree.withList.add(en);
    if (whole) tree.wholeLists.add(en);
    tree.children.set(node.id, []);
    tree.level.set(node.id, tree.level.get(en)! + 1);
    if (hasOwn(node, 'children')) tree.withList.add(node.id);
    if (!childrenOf(node).length) tree.wholeLists.add(node.id);
    this.touched = [en, node.id];
  }

  /** Los nodos visibles que cambiaron desde la última publicación. */
  private publish(): UINode[] {
    if (this.compat === '1.0' || this.hasTexts) return this.publishAll();
    const output: UINode[] = [];
    const view = (tree: Tree, node: UINode): UINode => (tree.withList.has(node.id) ? withChildren(node, [...tree.children.get(node.id)!]) : node);
    const differs = (node: UINode) => !pyEq(this.published.get(node.id) ?? null, node);
    const emit = (node: UINode) => {
      if (!differs(node)) return;
      output.push(node);
      this.published.set(node.id, node);
    };
    const aMedias: UINode | undefined = this.provisional.values().next().value;
    const { tree: arbol, touched: tocados } = this;
    this.touched = [];
    if (arbol !== null && (!aMedias || (!tocados.length && !this.wasAttached(aMedias.id)))) {
      const slot = aMedias ? this.slotOf(arbol, aMedias, this.provisional_parent) : '';
      const now = slot ? [slot.en, aMedias!.id] : tocados;
      const others = [...this.dirty].some((id) => !now.includes(id) && arbol.children.has(id) && differs(view(arbol, this.nodos.get(id)!)));
      if (slot !== null && !others) {
        if (slot) {
          emit(withChildren(this.nodos.get(slot.en)!, [...arbol.children.get(slot.en)!, aMedias!.id]));
          emit(hasOwn(aMedias!, 'children') ? withChildren(aMedias!, []) : aMedias!);
        } else for (const id of now) emit(view(arbol, this.nodos.get(id)!));
        this.dirty = new Set(slot ? now : []);
        return output;
      }
    }
    this.tree = this.walk(this.nodos, null);
    this.dirty = new Set();
    if (!aMedias) {
      for (const id of this.tree.children.keys()) emit(view(this.tree, this.nodos.get(id)!));
      return output;
    }
    const extra: [string, string] | null = this.provisional_parent === null ? null : [this.provisional_parent, aMedias.id];
    const nodes = new Map([...this.provisional, ...this.nodos]);
    const full = this.walk(nodes, extra);
    for (const id of full.children.keys()) emit(view(full, nodes.get(id)!));
    for (const id of this.tree.children.keys()) if (differs(view(this.tree, this.nodos.get(id)!))) this.dirty.add(id);
    return output;
  }

  /** El árbol final (hijos que no llegaron, fuera) y los diagnósticos que quedan. */
  cerrar(): [UINode[], Diagnostic[]] {
    this.provisional = new Map();
    this.provisional_parent = null;
    if (strip(this.pending)) this.receive(this.pending);
    for (const logicalLine of this.assembler.cerrar()) this.logicalLine(logicalLine);
    this.pending = '';
    this.cerrado = true;
    const result = this.final();
    if (this.compat !== '1.0') this.result = result;
    return result;
  }

  private final(): [UINode[], Diagnostic[]] {
    const diagnostics = [...this.diagnosticos];
    const nodes = this.materialize(new Map(this.nodos));
    if (this.compat !== '1.0' && !this.retried) {
      for (const [id, { parent }] of locations(nodes.values())) {
        const inferred = this.parentsByIndent.get(id);
        if (inferred && inferred !== parent && !this.at_margin.has(id)) {
          const note = `Línea ${this.nodeLines.get(id)} (${id}): la lista de ${parent} prevalece sobre la sangría bajo ${inferred}.`;
          if (!this.reparaciones.includes(note)) this.reparaciones.push(note);
        }
      }
    }
    if (!nodes.has('root')) {
      const attempted = this.nodos.has('root') || this.root_rejected || diagnostics.some((d) => d.id === 'root');
      const reason = attempted ? 'Falta root.' : this.repairRoot(nodes);
      if (reason) {
        diagnostics.push(diag(null, 'root', reason));
        return [[], diagnostics];
      }
    }
    const order = new Set<string>();
    const output = new Map<string, UINode>();
    const walk = (ident: string, depth: number) => {
      order.add(ident);
      const node = nodes.get(ident)!;
      const presentes: string[] = [];
      for (const child of childrenOf(node)) {
        if (order.has(child)) {
          diagnostics.push(diag(null, child, enDosSitios(child)));
        } else if (!nodes.has(child)) {
          if (!diagnostics.some((d) => d.id === child)) {
            diagnostics.push(diag(null, child, `Falta la línea de ${child} (hijo de ${ident}).`));
          }
        } else if (depth + 1 >= this.catalogo.max_profundidad) {
          diagnostics.push(diag(null, child, 'Demasiada profundidad.'));
        } else {
          presentes.push(child);
          walk(child, depth + 1);
        }
      }
      output.set(ident, hasOwn(node, 'children') ? withChildren(node, presentes) : node);
    };
    walk('root', 0);
    for (const ident of nodes.keys()) {
      if (!output.has(ident)) diagnostics.push(diag(null, ident, notAttached(ident)));
    }
    // Al quitar un `si` se pierde lo escrito: se guarda por si el campo que le falta llega en el reintento.
    if (extended(this.compat)) {
      for (const [id, { props }] of this.nodos) if (props && hasOwn(props, 'si')) this.conditions.set(id, deepCopy(props.si));
    }
    const notes = [...(extended(this.compat) ? referencesById(output, this.catalogo) : []),
      ...matchingFilters(output, this.catalogo.version, extended(this.compat)), ...keepValidIfs(output, extended(this.compat))];
    for (const note of notes) if (!this.reparaciones.includes(note)) this.reparaciones.push(note);
    if (this.catalogo.version === '1.1') {
      for (const { select, message } of querySelectErrors(output.values(), this.catalogo.tools, (c) => this.catalogo.queryProps(c))) {
        diagnostics.push(diag(this.nodeLines.get(select) ?? null, select, message));
      }
    }
    return [[...order].map((i) => output.get(i)!), diagnostics];
  }

  /** Un alta sin `root`: la primera línea, si es un contenedor que no cuelga de nadie, pasa a llamarse root; si no,
   * un Stack vertical envuelve los nodos de primer nivel. '' si lo hizo, o el diagnóstico. */
  private repairRoot(nodes: Map<string, UINode>): string {
    const old = renamedRoot(nodes, this.catalogo, this.first || '', this.rejected_children);
    if (old === null) return this.wrapInRoot(nodes);
    const node = nodes.get(old)!;
    nodes.delete(old);
    nodes.set('root', { ...node, id: 'root' });
    const notice = `Faltaba root: ${old} va primero, no cuelga de nadie y es un contenedor; pasa a llamarse root.`;
    if (!this.reparaciones.includes(notice)) this.reparaciones.push(notice);
    return '';
  }

  private wrapInRoot(nodes: Map<string, UINode>): string {
    const [root, reason] = wrappingRoot(nodes, this.catalogo, this.rejected_children);
    if (root === null) return reason;
    nodes.set('root', root);
    const notice = 'Faltaba root: un Stack vertical envuelve ' + root.children!.join(', ') + '.';
    if (!this.reparaciones.includes(notice)) this.reparaciones.push(notice);
    return '';
  }

  /** Lo que se le pide al modelo, una vez: sólo esas líneas o, si el bloque usa la sangría, el bloque entero. */
  peticion(diagnostics: Diagnostic[]): string {
    if (this.compat !== '1.0') return patchRequest(this.rejectedLines(diagnostics));
    if (this.indented) {
      return 'Reescribe el bloque entero de PACAI UI Lang, con su sangría, corrigiendo esto:\n'
        + diagnostics.map((d) => '- ' + textOf(d)).join('\n');
    }
    return 'Rehaz sólo estas líneas de PACAI UI Lang, sin repetir las que ya valen:\n'
      + diagnostics.map((d) => '- ' + textOf(d)).join('\n');
  }

  /** 1.5: los valores que se quitaron y siguen sin estar en la pantalla. */
  droppedValues(): Array<RemovedValue & { line: number; source: string }> {
    const vistos = new Map((this.result?.[0] ?? []).map((node) => [node.id, node]));
    return this.dropped.filter(({ id, prop, line }) => this.nodeLines.get(id) === line && vistos.has(id) && !hasOwn(vistos.get(id)!.props ?? {}, prop));
  }

  /** 1.5: los nodos que cuelgan de dos sitios o de ninguno. Se pide la línea de quien los lleva. `peticion` no lo incluye: está fijado en
   * los vectores. */
  slotsRequest(diagnostics: Diagnostic[]): string {
    if (!extended(this.compat)) return '';
    const nodes = [...this.materialize(this.nodos).values()];
    const attached = new Set(nodes.flatMap(childrenOf));
    const goodLocations = locations(this.result?.[0] ?? []);
    const strays = diagnostics.filter((d) => d.line === null && d.id !== null && d.message === notAttached(d.id)).map((d) => d.id!);
    const orphans = strays.filter((id) => !attached.has(id));
    const requested = [
      ...new Set(diagnostics.filter((d) => d.line === null && d.id !== null && d.message === enDosSitios(d.id)).flatMap(({ id }) =>
        nodes.filter((node) => childrenOf(node).includes(id!) && goodLocations.get(id!)?.parent !== node.id)
          .map((node) => `- ${id} is already in another place of the screen: write the line of ${node.id} without ${id} in its > list.`))),
      ...(orphans.length ? orphans : strays).map((id) => `- ${id} is not in any > list that starts at root: write the line of the node that `
        + `contains it, with ${id} in its > list.`)];
    return requested.length ? 'Some nodes are not in their place. Return only these lines, complete and with the same IDs. '
      + `The rest of the screen is kept: do not write it again.\n${requested.join('\n')}` : '';
  }

  /** 1.5: la lista de hijos de un nodo que ya valía, como la deja la corrección. No suelta a ninguno de los que ya se ven. */
  private fixedLists(fix: FixedLine[], pendingLines: Map<string, RetryLine>, publishedNodes: Map<string, UINode>,
    padres: Map<string, { parent: string }>): Map<string, string[]> {
    const output = new Map<string, string[]>();
    const writtenProps = new Set(fix.map((l) => l.id));
    for (const { id, raw } of fix) {
      const node = this.nodos.get(id);
      if (!node || pendingLines.has(id) || output.has(id)) continue;
      let line: Line;
      try {
        line = readLine(this.withComponent(raw));
      } catch (error) {
        if (error instanceof LineError) continue;
        throw error;
      }
      if (line.tipo !== 'alta' || !this.tabla.get(node.component)?.children) continue;
      const previousOnes = childrenOf(node);
      const mentioned = unique([...line.children, ...fix.filter((l) => l.parent === id).map((l) => l.id)]);
      const owner = (h: string) => padres.get(h)?.parent === id;
      const vale = (h: string) => h !== id && h !== 'root' && (owner(h) || (!publishedNodes.has(h) && (this.nodos.has(h) || writtenProps.has(h))));
      const children = mentioned.filter(vale);
      const firmes = previousOnes.filter(owner);
      const list = firmes.every((h) => children.includes(h)) ? children : [...firmes, ...children.filter((h) => !firmes.includes(h))];
      if (!pyEq(list, previousOnes)) output.set(id, list);
    }
    return output;
  }

  /** Las líneas que manda el modelo tras `peticion`, una sola vez. */
  retry(text: string): [UINode[], Diagnostic[]] {
    if (this.retried) throw new Error('Sólo se pide una vez.');
    this.retried = true;
    this.tree = null;
    this.journal = null;
    if (this.compat !== '1.0') return this.retryPatch(text);
    if (this.indented) {
      this.nodos = new Map();
      this.nodeLines.clear();
      this.reparaciones = [];
      this.rejected_children = new Set();
      this.root_rejected = false;
      this.first = null;
      this.n = 0;
    }
    this.startIndent();
    this.alias = new Alias();                  // el reintento reenvía el bloque entero
    this.diagnosticos = [];
    for (const line of splitlines(text)) this.line(line);
    return this.final();
  }

  /** Los hijos de una línea rechazada: los que se leyeron o, si no se leyó, los conocidos del final de su texto. */
  private rejectedChildren(): Map<string, { children: string[]; read: boolean }> {
    const knownIds = new Set([...this.nodos.keys(), ...[...this.rejections.values()].map((r) => r.id)]);
    const output = new Map<string, { children: string[]; read: boolean }>();
    for (const { id, children, source } of this.rejections.values()) {
      const prior = output.get(id);
      if (prior?.read || (prior?.children.length && !children?.length)) continue;
      output.set(id, { children: children ?? childrenFromText(source).filter((h) => h !== id && knownIds.has(h)), read: children !== null });
    }
    return output;
  }

  private rejectedLines(diagnostics: Diagnostic[]): RetryLine[] {
    const nodes = new Map(this.nodos);
    for (const [id, { children }] of this.rejectedChildren()) {
      if (!nodes.has(id)) nodes.set(id, { id, component: '', children });
    }
    const places = locations(this.materialize(nodes).values());
    return diagnostics.flatMap((error): RetryLine[] => {
      const rejection = error.line === null ? undefined : this.rejections.get(error.line);
      const id = rejection?.id ?? error.id;
      if (!id || this.nodos.has(id) || (!rejection && !places.has(id))) return [];
      return [{ line: error.line, id, source: rejection?.source, error: error.message,
        parent: null, position: null, ...places.get(id) }];
    });
  }

  private retryPatch(text: string): [UINode[], Diagnostic[]] {
    const [publishedBefore, originales] = this.result ?? this.cerrar();
    const pendingLines = new Map(this.rejectedLines(originales).map((line) => [line.id, line]));
    const publishedNodes = new Map(publishedBefore.map((node) => [node.id, node]));
    const publishedParents = locations(publishedNodes.values());
    const rejected = this.rejectedChildren();
    const fix = fixedLines(joinLines(text, this.catalogo, this.tabla).lineas);
    const recovered = new Map<string, UINode>();
    const errors = new Map<string, Diagnostic>();
    // Las reparaciones dependientes del árbol pueden modificar props. Trabajan en una copia del alta.
    this.nodos = deepCopy(this.nodos);
    for (const [id, si] of this.conditions) {
      const node = this.nodos.get(id);
      if (node?.props) node.props.si = si;
    }
    // Un nodo ya publicado no cambia de padre por el reintento.
    const canHold = (id: string, child: string) => child !== id && (publishedParents.get(child)?.parent ?? id) === id
      && !(child === 'root');
    const read = (id: string, raw: string): void => {
      const line = readLine(this.withComponent(raw));
      if (line.tipo !== 'alta') throw new LineError('Un reintento lleva la línea entera del nodo.', id);
      const original = rejected.get(id);
      const writtenIds = line.children.filter((h) => canHold(id, h));
      const previousOnes = (original?.children ?? []).filter((h) => canHold(id, h));
      const wins = original?.read || !writtenIds.length;
      const options = [wins ? fixedChildren(previousOnes, writtenIds) : writtenIds];
      if (previousOnes.length) options.push(writtenIds);   // la lista original podía ser justo el error
      const list = [...this.implicit].find(([, children]) => children.includes(id));
      const titulo = recovered.has(id) ? null : this.titleAbove(line, list?.[0] ?? null, this.at_margin.has(id));
      let failure: LineError | null = null;
      for (const children of options) {
        const notes: string[] = [];
        const texts: StrayText[] = [];
        try {
          const node = nodeFromLine({ ...line, children, operator: children.length ? '>' : null }, this.catalogo, this.tabla,
            { reparaciones: notes, tolerate: this.tolerant, notifyProps: partials(this.compat), ifInSchema: !partials(this.compat), textos: texts });
          this.strayTexts.set(id, texts);
          for (const note of notes) if (!this.reparaciones.includes(note)) this.reparaciones.push(note);
          recovered.set(id, node);
          this.nodos.set(id, node);
          if (titulo && list) {
            this.nodos.set(titulo.id, titulo);
            this.titles.set(id, titulo.id);
            this.nodeLines.set(titulo.id, pendingLines.get(id)?.line ?? Infinity);
            list[1].splice(list[1].indexOf(id), 0, titulo.id);
            if (this.at_margin.has(id)) this.at_margin.add(titulo.id);
            this.reparaciones.push(`${id}: ${node.component} no lleva título; `
              + `${dumps(titulo.props!.text, { ensureAscii: false })} va encima, como ${titulo.id}.`);
          }
          return;
        } catch (error) {
          if (!(error instanceof LineError)) throw error;
          if (failure === null || failure === undefined) failure = error;
        }
      }
      throw failure!;
    };
    for (const { id, raw } of fix) {
      const pending = pendingLines.get(id);
      if (!pending || recovered.has(id)) continue;
      try {
        read(id, raw);
        errors.delete(id);
      } catch (error) {
        if (!(error instanceof LineError)) throw error;
        errors.set(id, diag(pending.line, id, error.reason));
      }
    }
    const lists = extended(this.compat) && originales.some((error) => error.line === null)
      ? this.fixedLists(fix, pendingLines, publishedNodes, publishedParents) : new Map<string, string[]>();
    for (const [id, children] of lists) {
      const { children: _, ...node } = this.nodos.get(id)!;
      this.nodos.set(id, children.length ? withChildren(node, children) : node);
    }
    if (!recovered.size && !lists.size) return [publishedBefore, originales.map((error) => errors.get(error.id ?? '') ?? error)];
    // Los nodos que la corrección añade valen si cuelgan de una línea corregida, por su lista o por la sangría.
    const added = new Map(fix.filter(({ id }) => !this.nodos.has(id) && !pendingLines.has(id) && id !== 'root').map((l) => [l.id, l]));
    for (let following = true; following;) {
      following = false;
      const named = new Set([...[...recovered.values()].flatMap(childrenOf), ...[...lists.values()].flat()]);
      for (const [id, { raw, parent: padre }] of added) {
        const isAttached = padre !== null && recovered.has(padre);
        if (!named.has(id) && !isAttached) continue;
        added.delete(id);
        following = true;
        try {
          read(id, raw);
          if (!named.has(id)) this.attach(padre, id, false);
        } catch (error) {
          if (!(error instanceof LineError)) throw error;
          this.diagnosticos.push(diag(null, id, error.reason));
        }
        break;
      }
    }
    for (const id of added.keys()) this.reparaciones.push(`${id}: no se pidió en el reintento ni cuelga de una línea corregida; se ignora.`);
    for (const id of recovered.keys()) this.evictChildren(id);
    // Cada línea corregida y quien la recibe tienen que seguir valiendo juntos.
    for (const node of this.materialize(this.nodos).values()) {
      const failures = this.catalogo.erroresDelNodo(node, !partials(this.compat));
      if (!failures.length) continue;
      const culpables = recovered.has(node.id) ? [node.id] : childrenOf(node).filter((h) => recovered.has(h));
      for (const id of culpables) {
        recovered.delete(id);
        this.nodos.delete(id);
        errors.set(id, diag(pendingLines.get(id)?.line ?? null, id, failures.slice(0, 3).join('; ')));
      }
    }
    if (!recovered.size && !lists.size) return [publishedBefore, originales.map((error) => errors.get(error.id ?? '') ?? error)];
    const order = (id: string) => pendingLines.get(id)?.line ?? this.nodeLines.get(id) ?? Infinity;
    this.nodos = new Map([...this.nodos].map(([id, node], i) => ({ id, nodo: node, line: order(id), i }))
      .sort((a, b) => (a.line === b.line ? a.i - b.i : a.line - b.line)).map(({ id, nodo: node }) => [id, node]));
    const firstLine = this.rejections.get(1)?.id;
    if (this.first === '' && !publishedNodes.size && firstLine && recovered.has(firstLine)) this.first = firstLine;
    this.diagnosticos = this.diagnosticos.flatMap((error) => {
      const id = this.rejections.get(error.line ?? 0)?.id ?? error.id ?? '';
      return recovered.has(id) ? [] : [errors.get(id) ?? error];
    });
    const [nodes, diagnostics] = this.final();
    const newParents = locations(nodes);
    if (nodes.filter((node) => publishedNodes.has(node.id)).length !== publishedNodes.size ||
      [...publishedParents].some(([id, slot]) => newParents.get(id)?.parent !== slot.parent)) {
      return [publishedBefore, [...originales, diag(null, null, 'El reintento cambiaría el padre de un nodo ya publicado.')]];
    }
    // Un nodo ya publicado sólo cambia por sus hijos nuevos o por una reparación del árbol (el filtro de una tabla recuperada).
    const stable = nodes.map((node) => (pyEq(publishedNodes.get(node.id) ?? null, node) ? publishedNodes.get(node.id)! : node));
    return [stable, diagnostics];
  }
}

/** 1.5: lo que se pide por los valores que se quitaron. La pantalla ya se ve sin ellos. */
export function valuesRequest(dropped: Array<RemovedValue & { line: number; source: string }>): string {
  return patchRequest(dropped.map(({ id, line, source, error }) => ({ id, line, source, error, parent: null, position: null })))
    .replaceAll(' (parent: none):', ':');
}

/** Los nodos de `ids` con las props que trae la corrección; lo que no se lea o siga sin valer se queda como estaba. */
export function fixedValues(nodes: Map<string, UINode>, ids: string[], reply: string, catalog: CatalogCore,
  compat: ReaderCompatibility): [Map<string, UINode>, string[]] {
  const output = new Map<string, UINode>();
  const notes: string[] = [];
  const { lineas: lines } = joinLines(reply, catalog, cards(catalog), true, (id) => nodes.has(id));
  for (const { id, raw } of fixedLines(lines)) {
    const before = nodes.get(id);
    if (!before || !ids.includes(id) || output.has(id)) continue;
    const [change] = applyChangeBlock(nodes, strip(raw), catalog, compat, true);
    const fresh = change?.nodos.get(id);
    if (!change || !fresh || fresh.component !== before.component) continue;
    notes.push(...change.avisos);
    const { props: _, ...rest } = before;
    const node: UINode = fresh.props ? { ...rest, props: fresh.props } : rest;
    if (!pyEq(before, node)) output.set(id, node);
  }
  return [output, notes];
}

/** Un cambio rechazado conserva sus líneas aceptadas y sólo sustituye las señaladas por el lector. */
export function changeRetry(nodes: Map<string, UINode>, text: string, diagnostics: Diagnostic[], catalog: CatalogCore,
  compat: ReaderCompatibility) {
  const tabla = cards(catalog);
  const isKnown = (id: string) => nodes.has(id);
  const join = (x: string) => {
    const { lineas: lines } = joinLines(x, catalog, tabla, true, partials(compat) ? isKnown : undefined);
    return extended(compat) ? quoteNumbers(lines, isKnown) : lines;
  };
  const lines = join(text);
  const partial = partials(compat) ? partialFix(lines, diagnostics, isKnown, join) : null;
  if (partial && hasPartials(lines, isKnown, catalog, true)) return partial;
  const structure = new Map(nodes);
  const positions = new Map<string, number>();
  const writtenChildren = new Map<string, string[]>();
  for (const [index, raw] of lines.entries()) {
    const id = normalizeId(splitWs(raw)[0]?.replace(/^[-~]/, '') ?? '');
    if (id) positions.set(id, index + 1);
    try {
      const line = readLine(raw);
      if (line.tipo !== 'alta') continue;
      writtenChildren.set(line.ident, line.children);
      structure.set(line.ident, { id: line.ident, component: line.component!, children: line.children });
    } catch (error) {
      if (!(error instanceof LineError)) throw error;
      // Una línea ilegible conserva en la petición el sitio de los hijos que nombra su final.
      const children = childrenFromText(raw);
      if (id && children.length) structure.set(id, { id, component: '', children });
    }
  }
  const places = locations([...writtenChildren.keys()].map((id) => structure.get(id)!).concat([...structure.values()]));
  const diagnosed = new Set(diagnostics.filter((error) => error.line !== null).map((error) => error.id));
  const idsByLine = new Map(diagnostics.filter((error) => error.line !== null && error.id).map((error) => [error.line!, error.id!]));
  const pendingLines = diagnostics.flatMap((error): RetryLine[] => {
    const source = error.line === null ? '' : strip(lines[error.line - 1] ?? '');
    const idOriginal = error.id ?? (error.line !== null && /^[\[\]{}",]/.test(source) ? idsByLine.get(error.line - 1) : undefined);
    if (!idOriginal) return [];
    if (error.line !== null) idsByLine.set(error.line, idOriginal);
    const child = error.line === null ? childrenOf(structure.get(idOriginal))
      .find((id) => error.message === missingChildInChange(idOriginal, id)) : undefined;
    if (child && diagnosed.has(child)) return [];
    const id = child ?? idOriginal;
    const line = error.line ?? positions.get(id) ?? null;
    const place = places.get(id);
    if (line === null && (!place || nodes.has(id))) return [];
    return [{ line, id, source: line === null ? undefined : strip(lines[line - 1] ?? ''), error: error.message,
      parent: null, position: null, ...place }];
  });
  return {
    request: patchRequest(pendingLines),
    complete(reply: string): string {
      // Un bloque de líneas enteras que se corrige con líneas parciales.
      if (partial && hasPartials(join(reply), isKnown, catalog)) return partial.complete(reply);
      const byId = new Map<string, RetryLine[]>();
      for (const line of pendingLines) {
        const slots = byId.get(line.id);
        if (slots) slots.push(line);
        else byId.set(line.id, [line]);
      }
      const completeLines = [...lines];
      const fix = fixedLines(join(reply));
      const isNew = (id: string) => !nodes.has(id) && !positions.has(id);
      const requested = new Set(byId.keys());
      const accepted = new Map<string, number>();   // id → su línea en `completas`
      const read = (raw: string): Line | null => {
        try {
          return readLine(raw);
        } catch (error) {
          if (!(error instanceof LineError)) throw error;
          return null;
        }
      };
      const withList = (raw: string, parsed: Line, children: string[]): string => {
        const cut = parsed.operator ? raw.lastIndexOf(parsed.operator) : strip(raw).endsWith('>') ? raw.lastIndexOf('>') : raw.length;
        // En la 1.3, `aplicarCambio` pone detrás los nodos nuevos que cuelgan de un componente sin hijos.
        const acceptsChildren = tabla.get(parsed.component ?? '')?.children !== false || (tolerant(compat) && children.every((h) => !nodes.has(h)));
        return strip(raw.slice(0, cut)) + (children.length && acceptsChildren ? ' > ' + children.join(',') : '');
      };
      const byIndent = (id: string) => fix.filter((l) => l.parent === id && isNew(l.id)).map((l) => l.id);
      for (const { id, raw } of fix) {
        const slots = byId.get(id);
        if (!slots?.length) continue;
        const [target, ...fragments] = slots;
        const parsed = read(raw);
        if (!parsed || (parsed.tipo === 'baja' && !target.source?.startsWith('-'))) continue;
        let fixedLine = strip(raw);
        if (parsed.tipo === 'alta') {
          const writtenIds = unique([...parsed.children, ...byIndent(id)]);
          const originales = writtenChildren.get(id);
          // La lista que se leyó bien manda: la corrección sólo puede reordenarla o añadir nodos nuevos. Si la línea no se
          // leyó, manda la de la corrección.
          const children = originales ? fixedChildren(originales, writtenIds.filter((h) => originales.includes(h) || isNew(h)))
            : writtenIds.length ? writtenIds
              : target.line === null ? [] : childrenFromText(target.source ?? '').length ? childrenFromText(target.source ?? '')
                : childrenOf(nodes.get(id));
          fixedLine = withList(fixedLine, parsed, children);
        }
        byId.delete(id);
        accepted.set(id, target.line === null ? completeLines.push(fixedLine) - 1 : target.line - 1);
        completeLines[accepted.get(id)!] = fixedLine;
        for (const fragment of fragments) {
          if (fragment.line !== null && fragment.line !== target.line) completeLines[fragment.line - 1] = '';
        }
      }
      // La línea del padre que la petición manda reescribir para colgar un nodo suelto: sólo cuenta su lista de hijos.
      // También el que colgaba de una línea que, ya corregida, no lo puede llevar.
      const attached = new Set(completeLines.flatMap((raw) => read(raw)?.children ?? []));
      const strays = new Set([...pendingLines.map((l) => l.id), ...positions.keys()].filter((id) => !nodes.has(id)
        && (!attached.has(id) || completeLines.some((raw) => {
          const parent = read(raw);
          return parent?.children.includes(id) && tabla.get(parent.component ?? '')?.children === false;
        }))));
      for (const { id, raw } of fix) {
        if (requested.has(id) || isNew(id) || accepted.has(id)) continue;
        const parsed = read(raw);
        if (parsed?.tipo !== 'alta') continue;
        const writtenIds = unique([...parsed.children, ...fix.filter((l) => l.parent === id).map((l) => l.id)]);
        if (!writtenIds.some((h) => strays.has(h))) continue;
        const k = positions.has(id) ? positions.get(id)! - 1 : -1;
        const current = k >= 0 ? completeLines[k] : toFlatLang([nodes.get(id)!], tabla);
        const line = read(current);
        if (line?.tipo !== 'alta') continue;
        const children = fixedChildren(line.children, writtenIds.filter((h) => line.children.includes(h) || strays.has(h) || isNew(h)));
        accepted.set(id, k >= 0 ? k : completeLines.push('') - 1);
        completeLines[accepted.get(id)!] = withList(current, line, children);
      }
      // Los nodos nuevos que cuelgan de una línea aceptada.
      for (let following = true; following;) {
        following = false;
        const named = new Set([...accepted.values()].flatMap((k) => read(completeLines[k])?.children ?? []));
        for (const { id, raw } of fix) {
          if (!named.has(id) || accepted.has(id) || !isNew(id) || requested.has(id)) continue;
          const parsed = read(raw);
          const children = unique([...(parsed?.children ?? []), ...byIndent(id)]).filter(isNew);
          accepted.set(id, completeLines.push(parsed?.tipo === 'alta' ? withList(raw, parsed, children) : strip(raw)) - 1);
          following = true;
        }
      }
      return completeLines.join('\n');
    },
  };
}

function missingChildInChange(parent: string, child: string): string {
  return `${child} no existe (hijo de ${parent}).`;
}

/** Los espacios al principio de la línea; un tabulador cuenta como dos. */
export function indent(line: string): number {
  const blancos = line.slice(0, line.length - lstrip(line, ' \t').length);
  return blancos.length + (blancos.match(/\t/g)?.length ?? 0);
}

/** `lectura_de_cambio`: `plano`, `pantalla` (la pantalla entera desde root con sangría) o `ambiguo`. */
export function changeReading(lines: Iterable<string>, catalog: CatalogCore, compat: ReaderCompatibility, nodes?: Map<string, UINode>):
  { tipo: 'plano' } | { tipo: 'pantalla'; rota?: boolean } | { tipo: 'ambiguo'; line: number; id: string | null } {
  const tabla = compat !== '1.0' ? cards(catalog) : null;
  const rows: Array<{ level: number; parsed: Line | null; line: number; id: string | null }> = [];
  let line = 0;
  const isKnown = partials(compat) && nodes ? (id: string) => nodes.has(id) : undefined;
  const joinedLines = tabla ? joinLines([...lines].join('\n'), catalog, tabla, true, isKnown).lineas : [...lines];
  // Con líneas parciales la sangría sólo dice de quién cuelga una pieza nueva, salvo en una pantalla escrita desde root.
  if (isKnown && !/^\s*root\s+[A-Z]/.test(joinedLines[0] ?? '') && hasPartials(joinedLines, isKnown, catalog)) return { tipo: 'plano' };
  for (const rawLine of joinedLines) {
    if (!strip(rawLine)) continue;
    line++;
    let parsed: Line | null;
    let id: string | null;
    try {
      parsed = readLine(rawLine);
      id = parsed.ident;
    } catch (exc) {
      if (!(exc instanceof LineError)) throw exc;
      if (tabla && looksLikeProse(rawLine, tabla)) continue;
      parsed = null;
      id = exc.ident;
    }
    rows.push({ level: indent(rawLine), parsed, line, id });
  }
  if (!rows.length) return { tipo: 'plano' };
  const base = rows[0].level;
  if (!rows.some(({ level: nivel }) => nivel > base)) return { tipo: 'plano' };
  const firstLine = rows[0].parsed;
  if (firstLine !== null && firstLine.tipo === 'alta' && firstLine.ident === 'root'
    && rows.every(({ parsed: leida }) => leida !== null && leida.tipo === 'alta' && !leida.operator)) {
    return { tipo: 'pantalla' };
  }
  // La pantalla entera con alguna línea que no se lee: también es una pantalla, y la corrección pide sólo esas líneas.
  if (compat !== '1.0' && rows[0].id === 'root' && rows.filter(({ level: nivel }) => nivel === base).length === 1
    && rows.every(({ parsed: leida }) => leida === null || (leida.tipo === 'alta' && !leida.operator))) {
    return { tipo: 'pantalla', rota: true };
  }
  const stack: Array<[number, Line | null]> = [];
  for (const row of rows) {
    const { parsed: leida } = row;
    const s = Math.max(0, row.level - base);
    while (stack.length && stack[stack.length - 1][0] >= s) stack.pop();
    if (stack.length && s) {
      const parent = stack[stack.length - 1][1];
      if (parent === null || leida === null || !parent.children.includes(leida.ident)) {
        return { tipo: 'ambiguo', line: row.line, id: row.id };
      }
    }
    stack.push([s, leida]);
  }
  return { tipo: 'plano' };
}

/** Cierre implícito de una línea a medias: el texto entre comillas que siga abierto y los corchetes y llaves. */
export function closeTail(text: string): string {
  const stack: string[] = [];
  let inQuotes = false;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (inQuotes) {
      if (c === '\\') i++;
      else if (c === '"') inQuotes = false;
    } else if (c === '"') inQuotes = true;
    else if (c === '[' || c === '{') stack.push(c === '[' ? ']' : '}');
    else if ((c === ']' || c === '}') && stack.length && stack[stack.length - 1] === c) stack.pop();
    i++;
  }
  if (inQuotes) text += (text.endsWith('\\') && !text.endsWith('\\\\') ? '\\' : '') + '"';
  return text + stack.reverse().join('');
}

/** El id de la raíz con otro nombre en un alta sin `root`, o null. */
export function renamedRoot(nodes: Map<string, UINode>, catalog: CatalogCore, first: string,
  exclude: Set<string> = new Set()): string | null {
  if (!first || first === 'root' || !nodes.has(first) || exclude.has(first)) return null;
  if ([...nodes.values()].some((n) => childrenOf(n).includes(first))) return null;
  const component = nodes.get(first)!.component;
  const isContainer = WITH_CHILDREN.has(component) || truthy((catalog.propios[component] ?? {}).children);
  return isContainer ? first : null;
}

/** El `root` Stack vertical que envuelve los nodos de primer nivel, o null y el diagnóstico para el modelo. */
export function wrappingRoot(nodes: Map<string, UINode>, catalog: CatalogCore,
  exclude: Set<string> = new Set()): [UINode | null, string] {
  const children = new Set<string>();
  for (const node of nodes.values()) for (const h of childrenOf(node)) children.add(h);
  const primeros = [...nodes.keys()].filter((i) => !children.has(i) && !exclude.has(i) && i !== 'root');
  if (!primeros.length) return [null, 'Falta root.'];
  if (nodes.size >= catalog.max_nodos) {
    return [null, `Falta root, y no cabe uno nuevo: la pantalla ya tiene ${catalog.max_nodos} nodos (el máximo).`];
  }
  const root: UINode = { id: 'root', component: 'Stack', props: { direction: 'vertical' }, children: primeros };
  return catalog.erroresDelNodo(root).length ? [null, 'Falta root.'] : [root, ''];
}

/** `traducir`: un alta completa de una vez. */
export function translate(text: string, catalog: CatalogCore): [UINode[], Diagnostic[], string[]] {
  const stream = new Flow(catalog);
  stream.feed(text.endsWith('\n') ? text : text + '\n');
  const [nodes, diagnostics] = stream.cerrar();
  return [nodes, diagnostics, stream.reparaciones];
}

// -- cambios atómicos ---------------------------------------------------------------------------------------------
export interface Change {
  nodos: Map<string, UINode>;                    // la pantalla resultante
  actualizados: UINode[];                        // los nodos que van en el `patch`
  borrados: string[];
  avisos: string[];
}

function padresDe(nodes: Map<string, UINode>): Map<string, string[]> {
  const padres = new Map<string, string[]>();
  for (const [ident, node] of nodes) {
    for (const child of childrenOf(node)) {
      if (!padres.has(child)) padres.set(child, []);
      padres.get(child)!.push(ident);
    }
  }
  return padres;
}

/** Los ids que se dibujan: los que cuelgan de `root`, y `root`. */
function reachable(nodes: Map<string, UINode>): Set<string> {
  const vistos = new Set<string>();
  const stack = ['root'];
  while (stack.length) {
    const ident = stack.pop()!;
    if (vistos.has(ident) || !nodes.has(ident)) continue;
    vistos.add(ident);
    stack.push(...childrenOf(nodes.get(ident)));
  }
  return vistos;
}

function count(xs: string[], x: string): number {
  return xs.filter((y) => y === x).length;
}

function unique<T>(xs: Iterable<T>): T[] {
  return [...new Set(xs)];
}

/** `un_solo_padre`: un cambio no deja un nodo en dos sitios. Cambia `nodos` y devuelve lo movido y los fallos. */
export function singleParent(before: Map<string, UINode>, nodes: Map<string, UINode>,
  writtenIdsIt: Iterable<string>): [Array<[string, string, string]>, Array<[string, string]>] {
  const writtenIds = new Set(writtenIdsIt);
  const rendered = reachable(nodes);
  const moved: Array<[string, string, string]> = [];
  const failures: Array<[string, string]> = [];
  const visibles = new Map([...nodes].filter(([i]) => rendered.has(i)));
  for (const [child, all] of padresDe(visibles)) {
    const added = all.filter((p) => writtenIds.has(p));
    if (added.every((p) => count(added, p) <= count(childrenOf(before.get(p)), child))) continue;  // ninguno lo estrena
    if (added.length > 1) {
      failures.push([child, `${child} cuelga de más de un sitio (${unique(added).join(', ')}): déjalo en uno solo.`]);
    } else {
      for (const old of unique(all.filter((p) => !writtenIds.has(p)))) {
        const node = nodes.get(old)!;
        nodes.set(old, withChildren(node, childrenOf(node).filter((h) => h !== child)));
        moved.push([child, old, added[0]]);
      }
    }
  }
  if (!failures.length) {
    for (const ident of sorted([...writtenIds].filter((i) => rendered.has(i)))) {
      const vistos = new Set<string>();
      const stack = [...childrenOf(nodes.get(ident))];
      while (stack.length && !vistos.has(ident)) {
        const other = stack.pop()!;
        if (!vistos.has(other) && nodes.has(other)) {
          vistos.add(other);
          stack.push(...childrenOf(nodes.get(other)));
        }
      }
      if (vistos.has(ident)) {
        failures.push([ident, `${ident} queda dentro de sí mismo: un nodo no puede colgar de uno de los que lleva dentro.`]);
        break;                                   // los demás del mismo círculo dirían lo mismo
      }
    }
  }
  return [moved, failures];
}

/** `aplicar_cambio`: un bloque de cambios; una línea con sólo un id se tolera si da igual ignorarla que borrarlo. */
export function applyChangeBlock(nodes: Map<string, UINode>, text: string, givenCatalog: CatalogCore,
  compat: ReaderCompatibility, repeated = false): [Change | null, Diagnostic[]] {
  const catalog = givenCatalog.paraCondiciones(extended(compat));
  if (partials(compat)) {
    const isKnown = (id: string) => nodes.has(id);
    const { lineas: joinedLines, notes: notas } = joinLines(text, catalog, cards(catalog), true, isKnown);
    const lines = extended(compat) ? quoteNumbers(joinedLines, isKnown) : joinedLines;
    if (!hasPartials(lines, isKnown, catalog)) {
      const result = applyJoinedChange(lines, nodes, catalog, compat);
      result[0]?.avisos.unshift(...notas);
      if (result[0] !== null || !hasPartials(lines, isKnown, catalog, true)) return result;
    }
    return applyPartials(lines, notas, nodes, catalog, compat, repeated);
  }
  if (compat !== '1.0') {
    const { lineas: lines, notes: notas } = joinLines(text, catalog, cards(catalog), true);
    const result = applyJoinedChange(lines, nodes, catalog, compat);
    result[0]?.avisos.unshift(...notas);
    return result;
  }
  return applyJoinedChange(splitlines(text), nodes, catalog, compat);
}

/** Un cambio con líneas parciales: se resuelve a líneas enteras y pasa por la lectura de siempre. */
function applyPartials(lines: string[], notes: string[], nodes: Map<string, UINode>, catalog: CatalogCore,
  compat: ReaderCompatibility, repeated: boolean): [Change | null, Diagnostic[]] {
  const { texto: text, ids, lineOf: lineaDe, avisos: notices, diagnosticos: diagnostics } = resolvePartials(lines, nodes, catalog, cards(catalog), repeated,
    extended(compat));
  const [change, others] = applyChangeBlockInternal(text, nodes, catalog, compat);
  const owned = others.map(({ line, id, message }): Diagnostic => {
    const ident = id ?? (line === null ? null : ids[line - 1]);
    return { line: (ident !== null ? lineaDe.get(ident) : undefined) ?? null, id: ident, message };
  });
  if (diagnostics.length) {
    // Lo que no se lee por sí mismo se pide de una vez. El resto puede ser consecuencia de las líneas que faltan.
    const malas = new Set(diagnostics.map((d) => d.line));
    const propios = owned.filter((d, i) => others[i].line !== null && !malas.has(d.line));
    return [null, [...diagnostics, ...propios].sort((a, b) => (a.line ?? 0) - (b.line ?? 0))];
  }
  if (change === null) return [null, owned];
  change.avisos.unshift(...notes, ...notices);
  return [change, []];
}

function applyJoinedChange(lines: string[], nodes: Map<string, UINode>, catalog: CatalogCore,
  compat: ReaderCompatibility): [Change | null, Diagnostic[]] {
  const strays = lines.map((x, i) => [x, i] as const).filter(([x]) => WHOLE_ID.test(strip(x))).map(([, i]) => i);
  if (strays.length === 1 && nodes.has(strip(lines[strays[0]]))) {
    const i = strays[0];
    const ident = strip(lines[i]);
    const without = applyChangeBlockInternal([...lines.slice(0, i), ...lines.slice(i + 1)].join('\n'), nodes, catalog, compat);
    const asRemoval = applyChangeBlockInternal([...lines.slice(0, i), '-' + ident, ...lines.slice(i + 1)].join('\n'), nodes,
      catalog, compat);
    if (without[0] !== null && asRemoval[0] !== null && pyEq(without[0].nodos, asRemoval[0].nodos)) {
      without[0].avisos.unshift(`${ident}: una línea con sólo el id; da lo mismo ignorarla que borrarlo, y se ignora.`);
      return without;
    }
  }
  return applyChangeBlockInternal(lines.join('\n'), nodes, catalog, compat);
}

/** Lectura 1.3: una línea que no dice nada de sus hijos no los borra. Siguen los que tenía, menos los que el mismo cambio
 * borra o pone en otro sitio. Para vaciar un contenedor, la línea acaba en `>` o se borran con `-id`. */
function keepChildren(nodes: Map<string, UINode>, writtenIds: Map<string, UINode>, withoutList: Set<string>, removals: Set<string>,
  tabla: Map<string, ComponentCard>, notices: string[]): void {
  const placed = new Set([...writtenIds.values()].flatMap(childrenOf));
  for (const ident of withoutList) {
    const node = writtenIds.get(ident);
    if (node === undefined || tabla.get(node.component)?.children === false) continue;
    const remaining = childrenOf(nodes.get(ident)).filter((h) => !placed.has(h) && !removals.has(h));
    if (!remaining.length) continue;
    writtenIds.set(ident, withChildren(node, remaining));
    notices.push(`${ident}: la línea no trae sus hijos; se quedan ${remaining.join(', ')}.`);
  }
}

function applyChangeBlockInternal(text: string, nodes: Map<string, UINode>, catalog: CatalogCore,
  compat: ReaderCompatibility): [Change | null, Diagnostic[]] {
  const tabla = cards(catalog);
  const diagnostics: Diagnostic[] = [];
  const notices: string[] = [];
  const latest = new Map<string, [number, UINode | null]>();   // id → (línea, nodo; null si la última fue una baja)
  const alias = new Alias(nodes.keys());
  const withoutList = new Set<string>();           // 1.3: líneas de alta que no dicen nada de sus hijos
  const textsOf = new Map<string, StrayText[]>();   // 1.3: los textos de props que sobran, para dibujarlos dentro
  const trailing = new Map<string, string[]>();   // 1.3: nodo sin hijos → los nuevos que colgaba de él, que van detrás
  const rows: Array<[number, string]> = [];
  for (const lineText of splitlines(text)) {
    if (!strip(lineText)) continue;
    const k = (rows[rows.length - 1]?.[0] ?? 0) + 1;
    const removals = compat !== '1.0' && MULTIPLE_REMOVALS.test(strip(lineText))
      ? strip(lineText).split(',').map((b) => '-' + strip(b).replace(/^-\s*/, '')) : null;
    if (removals) notices.push(`Línea ${k}: ${removals.join(', ')} se leen como una baja cada una.`);
    for (const row of removals ?? [lineText]) rows.push([k, row]);
  }
  for (const [n, lineText] of rows) {
    let line: Line;
    let node: UINode | null;
    try {
      line = readLine(lineText);
      for (const note of alias.check(line)) {
        if (!notices.includes(`${note}: los ids van en a-z, 0-9 y _.`)) notices.push(`${note}: los ids van en a-z, 0-9 y _.`);
      }
      if (line.tipo === 'cambio') {
        throw new LineError('Un cambio es la línea entera del nodo («id Comp …», con todos sus hijos tras >), '
          + 'sin ~ ni +>.', line.ident);
      }
      withoutList.delete(line.ident);
      trailing.delete(line.ident);
      if (tolerant(compat) && line.tipo === 'alta') {
        if (!line.operator && !line.empty_list) withoutList.add(line.ident);
        if (line.operator === '>' && tabla.get(line.component ?? '')?.children === false && line.children.every((h) => !nodes.has(h))) {
          trailing.set(line.ident, line.children);
          line = { ...line, operator: null, children: [] };
        }
      }
      const texts: StrayText[] = [];
      node = line.tipo === 'baja' ? null : nodeFromLine(line, catalog, tabla, { avisos: notices, tolerate: tolerant(compat), notifyProps: partials(compat), ifInSchema: !partials(compat), textos: texts });
      textsOf.set(line.ident, texts);
    } catch (exc) {
      if (!(exc instanceof LineError)) throw exc;
      if (compat !== '1.0' && looksLikeProse(lineText, tabla)) {
        notices.push(`Línea ${n}: se descarta texto dentro del bloque.`);
        continue;
      }
      diagnostics.push(diag(n, exc.ident, exc.reason));
      continue;
    }
    if (latest.has(line.ident) && !pyEq(latest.get(line.ident)![1], node)) {
      const before = latest.get(line.ident)![1];
      notices.push(`${line.ident}: ` + (before === null ? `se borra y se vuelve a escribir; vale la línea ${n}.`
        : node === null ? `se escribe y se borra; vale la baja de la línea ${n}.` : `va dos veces; vale la línea ${n}.`));
    }
    latest.delete(line.ident);
    latest.set(line.ident, [n, node]);
  }
  const writtenIds = new Map<string, UINode>();
  const removals: Array<[number, string]> = [];
  for (const [i, [k, node]] of latest) {
    if (node !== null) writtenIds.set(i, node);
    else removals.push([k, i]);
  }
  if (withoutList.size) keepChildren(nodes, writtenIds, withoutList, new Set(removals.map(([, i]) => i)), tabla, notices);
  for (const [ident, texts] of textsOf) {
    for (const text of texts) {
      const node = writtenIds.get(ident);
      if (node === undefined) break;
      // Si la pieza ya llevaba ese texto dentro, se cambia en su sitio.
      const owner = (id: string) => nodes.get(id)?.component === 'Text' && childrenOf(nodes.get(ident)).includes(id);
      const id = textNodeId(ident, text.prop, (x) => writtenIds.has(x) || (nodes.has(x) && !owner(x)));
      writtenIds.set(id, nodeFromText(id, text));
      if (!childrenOf(node).includes(id)) writtenIds.set(ident, withChildren(node, [id, ...childrenOf(node)]));
    }
  }
  const added = deepCopy(nodes);
  const touched = new Set<string>();
  const removed: string[] = [];
  for (const [ident, node] of writtenIds) {
    if (!pyEq(nodes.get(ident) ?? null, node)) {
      added.set(ident, deepCopy(node));
      touched.add(ident);
    }
  }
  const attached = new Set<string>();
  for (const node of writtenIds.values()) for (const h of childrenOf(node)) attached.add(h);
  // Padres cuya línea nueva deja fuera un hijo que no se ha movido a otro nodo escrito en el bloque.
  const finales = [...writtenIds.keys()].filter((p) => childrenOf(nodes.get(p)).some((h) => !attached.has(h)));
  for (const [k, ident] of removals) {
    const parent = finales.find((p) => childrenOf(writtenIds.get(p)).includes(ident));
    if (ident === 'root') {
      diagnostics.push(diag(k, 'root', 'root no se borra.'));
    } else if (!nodes.has(ident)) {
      // Borrar lo que no existe no hace nada (queda en los avisos).
      if (!writtenIds.has(ident)) notices.push(`${ident}: no está en la pantalla; la baja de la línea ${k} no hace nada.`);
    } else if (parent) {
      diagnostics.push(diag(k, ident, `${ident} se borra con -${ident}, pero ${parent} lo deja en sus `
        + `hijos: si se queda, quita -${ident}; si se borra, quítalo de ${parent}.`));
    } else {
      added.delete(ident);
      removed.push(ident);
      for (const [parentId, node] of added) {
        if (childrenOf(node).includes(ident)) {
          node.children = node.children!.filter((h) => h !== ident);
          touched.add(parentId);
        }
      }
    }
  }
  for (const [ident, children] of trailing) {
    // `titulo Text "…" > nota`: un componente sin hijos no puede llevarla; la pieza nueva va justo detrás.
    const parent = [...added.values()].find((n) => childrenOf(n).includes(ident));
    const attachedChildren = new Set([...added.values()].flatMap(childrenOf));
    const owned = children.filter((h) => writtenIds.has(h) && !attachedChildren.has(h));
    if (!parent || !owned.length) continue;      // sin sitio: queda el diagnóstico de que no cuelga de nadie
    const list = [...childrenOf(parent)];
    list.splice(list.indexOf(ident) + 1, 0, ...owned);
    added.set(parent.id, withChildren(parent, list));
    touched.add(parent.id);
    notices.push(`${owned.join(', ')}: iba dentro de ${ident}, que no admite hijos; va detrás, en ${parent.id}.`);
  }
  const [moved, failures] = singleParent(nodes, added, writtenIds.keys());
  for (const [ident, reason] of failures) diagnostics.push(diag(null, ident, reason));
  for (const [child, old, parent] of moved) {
    touched.add(old);
    notices.push(`${child} pasa de ${old} a ${parent}: un nodo cuelga de un solo sitio.`);
  }
  for (const ident of sorted(touched)) {
    for (const child of childrenOf(added.get(ident))) {
      if (!added.has(child)) diagnostics.push(diag(null, ident, missingChildInChange(ident, child)));
    }
  }
  const reached = reachable(added);
  for (const ident of [...added.keys()]) {
    if (reached.has(ident)) continue;
    if (writtenIds.has(ident) && !nodes.has(ident)) {
      diagnostics.push(diag(null, ident, `${ident} no cuelga de ningún nodo: ponlo en los hijos de `
        + 'su padre (reescribe la línea del padre)' + (partials(compat) ? ', o di su sitio con after=, before= o in=.' : '.')));
    } else {
      added.delete(ident);                    // dejó de colgar de la pantalla
      removed.push(ident);
    }
  }
  if (added.size > catalog.max_nodos) diagnostics.push(diag(null, null, `La pantalla pasaría de ${catalog.max_nodos} nodos.`));
  if (extended(compat) && !diagnostics.length) notices.push(...referencesById(added, catalog, touched));
  if (catalog.version === '1.1' && !diagnostics.length) {
    for (const { select, query, message } of querySelectErrors(added.values(), catalog.tools, (c) => catalog.queryProps(c))) {
      if (!touched.has(select) && !touched.has(query)) continue;
      const id = writtenIds.has(select) ? select : query;
      diagnostics.push(diag(latest.get(id)?.[0] ?? null, id, message));
    }
  }
  if (diagnostics.length) return [null, diagnostics];
  // 1.5: el cambio puede dejar una condición sin su campo o sin su opción, también en una línea que no toca.
  if (extended(compat)) notices.push(...keepValidIfs(added, true, touched));
  const updated = [...added.keys()].filter((i) => touched.has(i) && !removed.includes(i)).map((i) => added.get(i)!);
  return [{ nodos: added, actualizados: updated, borrados: removed.filter((i) => nodes.has(i)), avisos: notices }, []];
}

// -- de pantalla a texto ------------------------------------------------------------------------------------------
function write(v: any): string {
  if (isObj(v) && Object.keys(v).length === 1 && typeof v.$ === 'string') return '$' + v.$;
  if (typeof v === 'string' && /^[A-Za-z_][A-Za-z0-9_-]*$/.test(v) && !['true', 'false', 'null'].includes(v)) return v;
  return dumpsCompact(v);
}

/** `a_lang`: los nodos en PACAI UI Lang (en el orden dado), quitando lo que el motor hereda. */
export function toFlatLang(nodes: UINode[], tabla: Map<string, ComponentCard>): string {
  const lines: string[] = [];
  for (const node of nodes) {
    const card = tabla.get(node.component);
    if (card === undefined) throw new Error(`${node.component} no está en el catálogo.`);
    const props: Record<string, any> = { ...(truthy(node.props) ? node.props : {}) };
    for (const prop of Object.keys(card.inherits)) if (pyEq(props[prop] ?? null, { $: card.inherits[prop] })) delete props[prop];
    const partes = [node.id, node.component];
    if (card.positional && typeof props[card.positional] === 'string') {
      partes.push(dumps(props[card.positional], { ensureAscii: false }));
      delete props[card.positional];
    }
    const writtenProps = writtenCondition(props, card);
    for (const k of Object.keys(writtenProps)) partes.push(k + '=' + write(writtenProps[k]));
    const events: Record<string, any> = truthy(node.events) ? node.events! : {};
    for (const k of Object.keys(events)) partes.push('@' + k + '=' + dumpsCompact(events[k]));
    if (truthy(node.children)) partes.push('> ' + node.children!.join(','));
    lines.push(partes.join(' '));
  }
  return lines.join('\n');
}

/** 1.5: los nodos en el orden en que se ven, desde `root` y cada contenedor seguido de lo que tiene dentro. Los que no cuelgan de
 * nadie van detrás, en su orden. Así la última línea es la última pieza también después de mover o insertar. */
export function inOrder(nodes: UINode[]): UINode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const withParent = new Set(nodes.flatMap((n) => n.children ?? []));
  const output = new Set<UINode>();
  const root = byId.get('root');
  const pendingLines = [...[...nodes].reverse(), ...nodes.filter((n) => n !== root && !withParent.has(n.id)).reverse(), ...(root ? [root] : [])];
  while (pendingLines.length) {
    const node = pendingLines.pop()!;
    if (output.has(node)) continue;
    output.add(node);
    for (const id of [...(node.children ?? [])].reverse()) if (byId.has(id)) pendingLines.push(byId.get(id)!);
  }
  return [...output];
}

/** `a_lang_sangria`: los nodos con sangría desde `root`, sin listas de hijos. Sin `root`, un Stack vertical los
 * envuelve (los que no cuelgan de nadie, en su orden). */
export function toIndentedLang(nodes: UINode[], tabla: Map<string, ComponentCard>): string {
  const byId = new Map<string, UINode>();
  for (const n of nodes) byId.set(n.id, n);
  let root: UINode;
  if (byId.has('root')) {
    root = byId.get('root')!;
  } else {
    const withParent = new Set<string>();
    for (const n of nodes) for (const h of pyIter(truthy(n.children) ? n.children : [])) withParent.add(h);
    root = { id: 'root', component: 'Stack', props: { direction: 'vertical', gap: 'medium' },
      children: nodes.filter((n) => !withParent.has(n.id)).map((n) => n.id) };
  }
  const output: string[] = [];
  const put = (node: UINode, level: number) => {
    const withoutChildren: any = {};
    for (const k of Object.keys(node)) if (k !== 'children') withoutChildren[k] = (node as any)[k];
    output.push('  '.repeat(level) + toFlatLang([withoutChildren], tabla));
    for (const child of pyIter(truthy(node.children) ? node.children : [])) {
      if (byId.has(child)) put(byId.get(child)!, level + 1);
    }
  };
  put(root, 0);
  return output.join('\n');
}

// -- prompt --------------------------------------------------------------------------------------------------------
/** La firma de cada componente, agrupadas en líneas de `ancho` caracteres. */
function signatures(tabla: Map<string, ComponentCard>, children: string, width: number): string[] {
  const lines: string[] = [];
  for (const card of tabla.values()) {
    const text = card.component + (card.positional ? ` "${card.positional}"` : '')
      + (card.resumen ? ' ' + card.resumen : '') + card.eventos.map((e) => ' @' + e + '={…}').join('')
      + (card.children ? children : '');
    // `len` de Python cuenta puntos de código.
    if (lines.length && Array.from(lines[lines.length - 1]).length + 2 + Array.from(text).length <= width) {
      lines[lines.length - 1] += '; ' + text;
    } else {
      lines.push(text);
    }
  }
  return lines;
}

const LANGUAGE = 'Language: every text people see on the screen (titles, labels, values, notes, options) goes in the language '
  + "of the user's message, even though these instructions are in English. If the user writes in Spanish, the "
  + 'screen is in Spanish: proxima Card "Próxima donación", not proxima Card "Next donation". If the user writes '
  + 'in English, it is in English: proxima Card "Next donation", not proxima Card "Próxima donación". Ids, view, '
  + 'action names and keys stay in ASCII.';

/** Sin esto, al pedirle que cambie un botón, el modelo no reconoce el de un formulario y deja el cambio a medias. */
const FORM_BUTTON = 'The text of a Form is the label of its submit button: it counts as a button of the screen, and to change '
  + 'it you rewrite the line of the Form. ';

/** `prompt_sangria`: las instrucciones para crear una pantalla con sangría, generadas del catálogo. */
export function indentPrompt(catalog: CatalogCore, tablaDada?: Map<string, ComponentCard>, width = 150, compat: ReaderCompatibility = '1.5'): string {
  const tabla = tablaDada ?? cards(catalog);
  const lines = [
    LANGUAGE,
    `New screen: a \`\`\`${LANG_FENCE} view=name block with one line per node, id Comp ["pos"] key=value …. The root `
    + 'is called root and goes first: it is the only line without indentation. Each child goes below its parent, two '
    + 'spaces further in; the children of root take two. Do not write lists of children.',
    'Values: "text", numbers, true/false, enums without quotes, $key reads the state; objects and lists in compact '
    + 'JSON; @event={"send":"x","with":["k"]}.',
    'IDs are literal [a-z][a-z0-9_]*, each one once; no prose or comments inside the block.',
    'Tree: a line further in is a child of the closest less indented line above it, and only the components marked '
    + '(takes children) accept them. Everything goes inside root, including the fields of a Form. '
    + (tolerant(compat) && tabla.has('Form') ? FORM_BUTTON : '') + 'The id of a field '
    + 'does not repeat the id of a section or of another field: f_email Input "Email" name=email.',
  ];
  const inheritance = new Map<string, [string, string, string[]]>();
  for (const card of tabla.values()) {
    for (const prop of Object.keys(card.inherits)) {
      const key = card.inherits[prop];
      const k = JSON.stringify([prop, key]);
      if (!inheritance.has(k)) inheritance.set(k, [prop, key, []]);
      inheritance.get(k)![2].push(card.component);
    }
  }
  if (inheritance.size) {
    const pares = [...inheritance.values()].sort((a, b) => cmpPair(a, b));
    const props = sorted(new Set(pares.map(([p]) => p)));
    const comps = sorted(new Set(pares.flatMap(([, , c]) => c)));
    lines.push('Omit ' + props.join(' and ') + ': the engine sets ' + pares.map(([p, c]) => `${p}=$${c}`).join(', ')
      + ' in ' + comps.join(', ') + '.');
  }
  return [...lines, ...signatures(tabla, ' (takes children)', width)].join('\n');
}

function cmpPair(a: [string, string, string[]], b: [string, string, string[]]): number {
  return cmpStr(a[0], b[0]) || cmpStr(a[1], b[1]);
}
