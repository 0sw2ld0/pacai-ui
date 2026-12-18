/**
 * Reader and writer of PACAI UI Lang 1.0 according to spec/ and the conformance vectors.
 *
 * One line per node (`id Comp ["posicional"] clave=valor … > hijo,hijo`), with the tree in the indent in a creation.
 * `Flow` reads a creation in chunks and publishes only valid trees that grow; `applyChangeBlock` applies a block of
 * changes whole or not at all; `toIndentedLang` writes nodes in the format and `indentPrompt` explains it to the model.
 *
 * Node collections are `Map`s (the insertion order of a Python `dict`, also with ids such as `1`). Shallow copies
 * (`dict(nodo, children=…)`) and deep copies (`copy.deepcopy`) are made in the same places as in Python:
 * publications share their props with the nodes, as they do there.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Diagnostic, LanguageVersion, ReaderCompatibility, UINode } from '../types.ts';
import { CANONICAL_QUERY_NOTE, nodeQueries, normalizeToolQueries, queryArgs, querySelectErrors, renameQueryReference,
  repairFormCall } from './tools.ts';
import { LineAssembler, joinNote, joinLines } from './split-lines.ts';
import { extended, partialFix, quoteNumbers, hasPartials, partials, resolvePartials } from './partial.ts';
import { ORDER_KEYS, dateOf, numberOf } from '../runtime/condition.ts';
import type { LogicalLine } from './split-lines.ts';
import { BASE, WITH_CHILDREN, CatalogCore, EVENTS, asciiOf, ifErrors, asciiEvents, plain } from './catalog.ts';
import {
  WS, JsonError, cmpStr, cpSlice, deepCopy, dumps, dumpsCompact, floatRepr, hasKey, isObj, isSpace, lstrip, pyEq, pyIn,
  pyIter, pyStr, rawDecode, reEscape, setKey, stripMarks, sorted, splitlines, splitWs, strip, truthy,
} from './py.ts';

export const LANG_FENCE = 'pacai-ui-lang';
export const MAX_PROMPT_LINES = 15;

// The positional and the prompt line of each base component.
const BASE_POSITIONAL: Record<string, string> = {
  Text: 'text', Card: 'title', Button: 'label', Input: 'label', Select: 'label', Form: 'submit_label', Code: 'code',
};
// Components without a title: a positional text is the title the model meant to give them (it goes above, as Text).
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
// Field kinds the base catalog lacks, requested as text, with the example added when one is missing.
const KIND_AS_TEXT: Record<string, string> = { time: 'HH:MM', tel: '', url: 'https://…' };

// The Python expressions, with `\s` and `\w` as in Python (Unicode) and `.` without newline. The `y` flag plays the
// role of `patron.match(texto, i)`.
const ID = /[a-z][a-z0-9_]*/y;
const WHOLE_ID = /^[a-z][a-z0-9_]*$/;
// `[^\W\d_A-Z][\w]*`: Python's \w is a letter (L), a number (N) or _; \d is Nd.
const WIDE_ID = /(?:(?![A-Z])[\p{L}\p{Nl}\p{No}])[\p{L}\p{N}_]*/uy;
const WHOLE_WIDE_ID = /^(?:(?![A-Z])[\p{L}\p{Nl}\p{No}])[\p{L}\p{N}_]*$/u;
const COMP = /[A-Z][A-Za-z0-9]*/y;
const NO_COMPONENT = new RegExp(
  `^([a-z][a-z0-9_]*)[${WS}]+("(?:[^"\\\\]|\\\\[^\\n])*")(?:[${WS}]+([A-Z][A-Za-z0-9]*))?([^\\n]*)$`, 'u');
const KEY = /(@?)([A-Za-z_][A-Za-z0-9_]*)=/y;
const LINK = /\$([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)?)/y;
const WORD = new RegExp(`[^${WS}"{}\\[\\]>,=]+`, 'uy');
const ROOT_LINE = new RegExp(`^root(?:[${WS}]|$)`, 'u');
// An option that means "all"; Python's `\b` (Unicode) as "not followed by a word character".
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

/** Python's `nodo.get('children', [])`: the list of children if the key is there (even if it is not a valid list). */
function withChildren(node: any, children: string[]): UINode {
  return { ...node, children };
}

// -- catalog -------------------------------------------------------------------------------------------------
/** What the format needs to know about a component. */
export interface ComponentCard {
  component: string;
  positional: string | null;
  inherits: Record<string, string>;
  children: boolean;
  events: string[];
  summary: string;
  /** How its condition is written: `if` (1.5) or `si` (up to 1.4, or if the component has its own prop named `if`). */
  condition: 'if' | 'si';
  /** 1.5: the condition operators, in English. */
  english: boolean;
}

/** The operators of a condition: as the model writes them since 1.5 → as the node stores them. */
const OPERATORS: Record<string, string> = { is: 'es', not: 'no', gt: 'mayor', lt: 'menor', gte: 'desde', lte: 'hasta' };
const IN_ENGLISH = Object.fromEntries(Object.entries(OPERATORS).map(([en, es]) => [es, en]));

/** An object's keys under other names, in their order. A key already present under the new name stays as it is. */
function renameKeys(obj: Record<string, any>, names: Record<string, string>): Record<string, any> {
  const output: Record<string, any> = {};
  for (const k of Object.keys(obj)) setKey(output, hasOwn(names, k) && !hasOwn(obj, names[k]) ? names[k] : k, obj[k]);
  return output;
}

/** A line's props with its condition as the node stores it: `if={"$":"k","is":"v"}` is `si={"$":"k","es":"v"}`. */
export function readCondition(props: Record<string, any>, card: ComponentCard | undefined): Record<string, any> {
  if (!card?.english || (!hasOwn(props, 'si') && !(card.condition === 'if' && hasOwn(props, 'if')))) return props;
  const output = card.condition === 'if' ? renameKeys(props, { if: 'si' }) : { ...props };
  if (isObj(output.si)) output.si = renameKeys(output.si, OPERATORS);
  return output;
}

/** The reverse of `readCondition`: the condition as the model reads it. */
function writtenCondition(props: Record<string, any>, card: ComponentCard): Record<string, any> {
  if (!card.english || !hasOwn(props, 'si')) return props;
  return renameKeys({ ...props, si: isObj(props.si) ? renameKeys(props.si, IN_ENGLISH) : props.si }, { si: card.condition });
}

/** `cards`: the cards of the catalog's components. */
export function cards(catalog: CatalogCore): Map<string, ComponentCard> {
  const output = new Map<string, ComponentCard>();
  const english = !catalog.soloEs;
  if (catalog.base) {
    for (const name of BASE) {
      output.set(name, { component: name, positional: BASE_POSITIONAL[name] ?? null, inherits: {},
        children: WITH_CHILDREN.has(name), events: [...(EVENTS[name] ?? [])], summary: BASE_PROMPT[name],
        condition: english ? 'if' : 'si', english });
    }
  }
  for (const name of Object.keys(catalog.propios)) {
    const spec = catalog.propios[name] ?? {};
    const inherits: Record<string, string> = isObj(spec.inherit) ? spec.inherit : {};
    const positional = typeof spec.positional === 'string' ? spec.positional : null;
    const condition = english && !hasOwn(spec.props?.properties, 'if') ? 'if' : 'si';
    output.set(name, { component: name, positional, inherits: { ...inherits }, children: truthy(spec.children),
      events: Array.from(pyIter(spec.events ?? [])), summary: summaryOf(spec, positional, inherits, condition, english), condition, english });
  }
  return output;
}

/** The prompt line of a custom component, taken from its schema. */
function summaryOf(spec: any, positional: string | null, inherits: Record<string, string>, condition: string, english: boolean): string {
  const parts: string[] = [];
  const properties = (truthy(spec.props) ? spec.props : {}).properties;
  const props: Record<string, any> = truthy(properties) ? properties : {};
  for (const prop of Object.keys(props)) {
    const schema = props[prop];
    if (prop === positional || hasOwn(inherits, prop)) continue;
    // A custom schema may declare `si`: the manual shows it as the model writes it.
    const key = prop === 'si' ? condition : prop;
    const call = (k: string) => dumps(prop === 'si' && english && hasOwn(IN_ENGLISH, k) ? IN_ENGLISH[k] : k);
    if (Array.isArray(schema?.enum)) {
      parts.push(key + '=' + schema.enum.map(pyStr).join('|'));
    } else if (schema?.type === 'object' && isObj(schema.properties)) {
      // A hint that is already valid JSON: the model copies it as is.
      const interior: string[] = [];
      for (const k of Object.keys(schema.properties)) {
        const v = schema.properties[k];
        if (hasOwn(v, 'const')) interior.push(call(k) + ':' + dumps(v.const, { ensureAscii: false }));
        else if (Array.isArray(v?.enum)) interior.push(call(k) + ':"' + v.enum.map(pyStr).join('|') + '"');
        else if (v?.type === 'array') interior.push(call(k) + ':[…]');
        else interior.push(call(k) + ':…');
      }
      parts.push(key + '={' + interior.join(',') + '}');
    } else if (schema?.type === 'boolean') {
      parts.push(key + '=true');
    } else {
      parts.push(key + '=…');
    }
  }
  return parts.join(' ');
}

// -- one line ------------------------------------------------------------------------------------------------
export class LineError extends Error {
  constructor(public reason: string, public ident: string | null = null) {
    super(reason);
  }
}

export interface Line {
  type: 'alta' | 'cambio' | 'baja';
  ident: string;
  component: string | null;
  leftover: string | null;                      // a capitalized word before the component (`riesgo Tabla Table`)
  positional: any;
  has_positional: boolean;
  positional_source: string | null;             // 1.5: the start of a `{…}` read in the positional slot
  props: Record<string, any>;
  events: Record<string, any>;
  operator: string | null;                      // null | '>' | '+>'
  empty_list: boolean;                         // ends in `>` with nothing after it: no children, on purpose
  children: string[];
  writtenIds: Map<string, string>;                // normalized id → as the model wrote it
  flotantes: Set<string>;                       // props whose value was a Python `float` (`7.0`), to write it the same
}

function makeLine(type: Line['type'], ident: string): Line {
  return { type, ident, component: null, leftover: null, positional: null, has_positional: false, positional_source: null, props: {}, events: {},
    operator: null, empty_list: false, children: [], writtenIds: new Map(), flotantes: new Set() };
}

/** The value that starts at `text[i]`, where it ends and whether it is a Python `float`. */
function value(text: string, i: number): [any, number, boolean] {
  if (text.startsWith('$', i)) {
    const m = matchAt(LINK, text, i);
    if (!m) throw new LineError('Un enlace es $clave (letras, cifras y _).');
    return [{ $: m[1] }, end(m), false];
  }
  const c = text[i];
  // Python's `isdigit` is also true for non-ASCII digits, but JSON does not read them and it ends up in WORD anyway.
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

/** `previsión_panel` → `prevision_panel`, `serviceTable` → `servicetable`; null if no valid id is left. */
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

/** The ids normalized in a block: two different spellings that give the same id are never merged. */
export class Alias {
  forms = new Map<string, string>();

  constructor(existing: Iterable<string> = []) {
    for (const i of existing) this.forms.set(i, i);
  }

  /** `fresh`: called with each id that was not there, so it can be removed. */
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

/** `leer_linea`: one line of PACAI UI Lang, without looking at the catalog. `LineError` if it breaks the grammar.
 * `querySlot` (1.5): a `{…}` right after the component is read as the positional value; `nodeFromLine` decides. */
export function readLine(line: string, querySlot = false): Line {
  const text = strip(line);
  let output: Line;
  let i: number;
  if (text.startsWith('-')) {
    const raw = strip(text.slice(1));          // `- fuente` too: the space does not change what it asks for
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
    // `riesgo Tabla Table …`: the translated name before the real one. `nodeFromLine` decides, using the catalog.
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
          output.operator = null;               // `>` with nothing after it: no children, as if it were not there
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
        [output.positional, i] = value(text, i);  // a text or a $clave link
        output.has_positional = true;
        first = false;
        continue;
      }
      if (text[i] === '{' && first && querySlot) {
        const source = cpSlice(text, i, 30);
        try {
          [output.positional, i] = value(text, i);
        } catch (exc) {
          if (exc instanceof LineError) throw new LineError('Esperaba clave=valor en «' + source + '».');
          throw exc;
        }
        output.has_positional = true;
        output.positional_source = source;
        first = false;
        continue;
      }
      const m = matchAt(KEY, text, i);
      if (!m) throw new LineError('Esperaba clave=valor en «' + cpSlice(text, i, 30) + '».');
      if (end(m) >= text.length || isSpace(text[end(m)])) throw new LineError(m[2] + '= sin valor.');
      const [v, j, isFloat] = value(text, end(m));
      i = j;
      const target = m[1] ? output.events : output.props;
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

/** `filter` and `search` of Table and List as the schema accepts them; what cannot be read is removed with a note. */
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
      filter.$ = asciiOf(filter.$);
    }
  }
  if (hasOwn(props, 'search')) {
    const search = props.search;
    if (!(isObj(search) && Object.keys(search).length === 1 && typeof search.$ === 'string')) {
      remove('search', 'se escribe search=$clave, la de un Input');
    } else {
      search.$ = asciiOf(search.$);
    }
  }
}

function rowValue(f: any, key: any): any {
  return isObj(f) && typeof key === 'string' && hasOwn(f, key) ? f[key] : null;
}

/** `filtros_que_casan`: what makes a Table's filter hide rows by accident, fixed across the whole screen. Returns
 * the notes; changes the nodes in place. */
export function matchingFilters(nodes: Map<string, any>, version: LanguageVersion = '1.0', conditions = false): string[] {
  const notes: string[] = [];
  const parents = new Map<string, string>();
  for (const n of nodes.values()) for (const h of pyIter(truthy(n.children) ? n.children : [])) parents.set(h, n.id);

  const inForm = (ident: string): boolean => {
    const seenIds = new Set<string>();
    while (parents.has(ident) && !seenIds.has(ident)) {
      seenIds.add(ident);
      ident = parents.get(ident)!;
      if ((nodes.get(ident) ?? {}).component === 'Form') return true;
    }
    return false;
  };

  for (const table of nodes.values()) {
    const props = truthy(table.props) ? table.props : {};
    const filter = props.filter;
    if (table.component !== 'Table' || !isObj(filter) || typeof filter.$ !== 'string') continue;
    let key: string = filter.$;
    const fields = [...nodes.values()].filter((n) => (n.component === 'Select' || n.component === 'Input')
      && pyEq((truthy(n.props) ? n.props : {}).name, key));
    const selects = fields.filter((n) => n.component === 'Select' && !inForm(n.id));
    if (fields.length > 1 && selects.length === 1 && fields.some((n) => inForm(n.id))) {
      const fresh = key + '_filtro';
      selects[0].props.name = fresh;
      for (const other of nodes.values()) {
        if (version === '1.1') renameQueryReference(other, key, fresh);
        for (const prop of ['filter', 'search']) {
          const link = (truthy(other.props) ? other.props : {})[prop];
          if (isObj(link) && pyEq(link.$, key)) link.$ = fresh;
        }
        const si = conditions && truthy(other.props) ? other.props.si : null;
        if (isObj(si) && pyEq(si.$, key) && (hasOwn(si, 'es') || hasOwn(si, 'no'))) si.$ = fresh;   // only a Select stores them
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
    const values = new Set(rows.filter(isObj).map((f) => plain(rowValue(f, filter.key))));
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
        // The filter already finds it, but whoever reads the screen would see two texts: write it as in the row.
        notes.push(`${selects[0].id}: la opción ${dumps(o.value ?? null, { ensureAscii: false })} `
          + `se escribe como en las filas, ${dumps(equals, { ensureAscii: false })}.`);
        o.value = equals;
        continue;
      }
      if (values.has(plain(o.value))) continue;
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

/** The single-choice Select that writes each key (the first one, if there are several). */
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

/** 1.5: a query or a `si` that names a field by its id names it by its `name` instead, if there is no other reading. */
function referencesById(nodes: Map<string, any>, catalog: CatalogCore, touched?: Set<string>): string[] {
  const notes: string[] = [];
  const fields = [...nodes.values()].filter((n) => n.component === 'Input' || n.component === 'Select');
  const names = new Set(fields.map((n) => n.props?.name));
  const changes = new Map<string, string>(fields.flatMap((n): [string, string][] =>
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

/** Whether a node stores in its `name` something that can be compared with a bound of that type. */
function isComparable(node: any, withNumber: boolean): boolean {
  const p = truthy(node.props) ? node.props : {};
  if (node.component === 'Input') return p.kind === (withNumber ? 'number' : 'date');
  return withNumber && node.component === 'Select' && !truthy(p.multiple) && optionsOf(node).some((o) => numberOf(o.value) !== null);
}

/** `si_que_vale`: each `si` matched with the options of its Select (`es` and `no`) or with its field (in 1.5, a
 * number or date Input), or removed if there is nothing to compare it with. Changes the nodes and records which in
 * `touched`. */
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
      const fields = [...nodes.values()].filter((n) => (n.component === 'Input' || n.component === 'Select')
        && (truthy(n.props) ? n.props : {}).name === si.$);
      const withNumber = typeof limit === 'number';
      if (!fields.length) remove(`ningún campo guarda ${si.$}; se ve siempre`);
      else if (!fields.some((n) => isComparable(n, withNumber))) remove(`${si.$} no guarda ${withNumber ? 'un número' : 'una fecha'}; se ve siempre`);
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
        notes.push(`${node.id}: ${keyword} ${IN_ENGLISH[op]}=${dumps(si[op], { ensureAscii: false })} se lee como ${withNumber ? 'el número' : 'la fecha'} ${value}.`);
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
      notes.push(`${node.id}: ${keyword} ${conditions ? IN_ENGLISH[op] : op}="${si[op]}" se escribe como la opción, "${equals}".`);
      si[op] = equals;
      touched?.add(node.id);
    } else remove(`"${si[op]}" no es una opción de ${si.$}; se ve siempre`);
  }
  return notes;
}

/** `estado_de_si`: the starting value of each Select that a `si` depends on and that is not in `state` yet. */
export function initialIfState(nodes: Map<string, any>, state: Record<string, any>): Record<string, any> {
  const keys: any[] = [];
  for (const n of nodes.values()) {
    const si = (truthy(n.props) ? n.props : {}).si;
    if (isObj(si)) keys.push(si.$ ?? null);
  }
  const output: Record<string, any> = {};
  for (const [name, select] of selectsByName(nodes)) {
    if (!keys.includes(name) || hasOwn(state, name)) continue;
    const options = optionsOf(select);
    setKey(output, name, select.props.required === true || !options.length ? '' : (options[0].value ?? null));
  }
  return output;
}

export interface NodeOptions { card?: ComponentCard; repairs?: string[] | null; notices?: string[] | null; tolerate?: boolean;
  /** 1.4: gives a notice for the props a custom component's schema does not declare. */
  notifyProps?: boolean;
  /** Up to 1.3: `si` must be in a custom component's schema. */
  ifInSchema?: boolean;
  /** 1.3: collects the texts of extra props that the piece carries inside, as a Text. */
  texts?: StrayText[];
  /** 1.5: collects the values that were removed and must be requested again. */
  dropped?: RemovedValue[] }

/** `nodo_de`: the `pacai.ui/1` node of a creation line, validated against the catalog. `LineError` if invalid. */
export function nodeFromLine(line: Line, catalog: CatalogCore, table: Map<string, ComponentCard>, op: NodeOptions = {}): UINode {
  const repairs = op.repairs ?? null;
  const notes = op.notices === undefined || op.notices === null ? repairs : op.notices;
  const addNote = (note: string) => {
    if (notes !== null && !notes.includes(note)) notes.push(note);
  };
  if (line.leftover !== null) {
    // Only if the word in front is not a component and the one after is: otherwise it is a value without `clave=`.
    if (table.has(line.leftover) || !table.has(line.component!)) {
      throw new LineError(`Esperaba clave=valor en «${line.component}».`, line.ident);
    }
    addNote(`${line.ident}: «${line.leftover}» sobraba antes de ${line.component}.`);
  }
  const card = op.card ?? table.get(line.component ?? '');
  if (card === undefined) throw new LineError(`${line.component} no está en el catálogo.`, line.ident);
  const slotNote = querySlotNote(line, card, catalog);
  const props = propsWithPositional(line, card, repairs);
  if (slotNote !== null) addNote(slotNote);
  if (card.component === 'Input' && typeof props.kind === 'string' && hasOwn(KIND_AS_TEXT, props.kind)) {
    // A field kind the catalog lacks: requested as text, with an example of the shape if it brings none.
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
    // An unquoted number where the custom component asks for text is read as that same text.
    const propValue = props[prop];
    const type = hasOwn(properties, prop) && truthy(properties[prop]) ? properties[prop].type : undefined;
    if (type === 'string' && typeof propValue === 'number') {
      const isFloat = line.flotantes.has(prop) && line.props[prop] === propValue;
      props[prop] = isFloat ? floatRepr(propValue) : dumps(propValue);
      addNote(`${line.ident}: ${prop}=${props[prop]} se lee como texto.`);
    }
  }
  if (hasOwn(props, 'gap') && truthy(spec) && schema.additionalProperties === false && !hasOwn(properties, 'gap')) {
    // The Stack gap between children on a custom component that lacks it: removed instead of losing the piece.
    delete props.gap;
    addNote(`${line.ident}: gap ignorado, ${card.component} no lo tiene.`);
  }
  if ((card.component === 'Table' || card.component === 'List') && !truthy(spec)) {
    validFilter(line.ident, card.component, props, notes);
  }
  if (typeof props.name === 'string' && asciiOf(props.name) !== props.name) {
    // The field becomes ASCII, as in JSON (`ui._normalizar_nodo`).
    if (repairs !== null) repairs.push(`${props.name} → ${asciiOf(props.name)}: los nombres van en a-z, 0-9 y _.`);
    props.name = asciiOf(props.name);
  }
  const node: UINode = { id: line.ident, component: card.component };
  if (Object.keys(props).length) node.props = props;
  if (line.operator === '+>') throw new LineError('+> sólo va en un cambio (~id); en un alta los hijos van con >.', line.ident);
  if (line.children.length) {
    if (!card.children) throw new LineError(`${card.component} no admite hijos.`, line.ident);
    node.children = [...line.children];
  }
  if (Object.keys(line.events).length) {
    const undeclared = sorted(Object.keys(line.events).filter((e) => !card.events.includes(e)));
    if (undeclared.length) {
      throw new LineError(`${card.component} no tiene el evento ` + undeclared.join(', ')
        + (card.events.length ? ' (tiene ' + card.events.join(', ') + ')' : '') + '.', line.ident);
    }
    const events = asciiEvents(line.events, catalog.version);
    node.events = events;
    if (repairs !== null) {
      for (const note of actionsInAscii(line.events, events)) if (!repairs.includes(note)) repairs.push(note);
    }
    const change = events.change;
    const acciones = Array.isArray(change) ? change : [change];
    const remaining = acciones.filter((a: any) => !(isObj(a) && hasOwn(a, 'send')));
    if (change !== undefined && change !== null && remaining.length < acciones.length) {
      // `@change={"send":…}` on a Select: change only accepts set. Without the send the piece is not lost.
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
  if (op.tolerate) for (const note of dropProps(node, card, catalog, op.ifInSchema, table.has('Text') ? op.texts : undefined,
    op.dropped)) addNote(note);
  validate(node, catalog, line.ident, op.ifInSchema);
  if (op.notifyProps) for (const k of undeclaredProps(node, catalog)) addNote(`${node.id}: ${node.component} no declara ${k}; llega igual al componente.`);
  return node;
}

const PROP_RULES = ['additionalProperties', 'unevaluatedProperties', 'patternProperties', 'propertyNames', '$ref', 'allOf', 'anyOf', 'oneOf', 'if', 'dependentSchemas'];

/** The props a custom component's schema does not name, if it does not say what to do with them either. */
function undeclaredProps(node: UINode, catalog: CatalogCore): string[] {
  const schema: any = hasOwn(catalog.propios, node.component) ? catalog.propios[node.component].props : null;
  if (!node.props || !isObj(schema) || !isObj(schema.properties) || PROP_RULES.some((k) => hasOwn(schema, k))) return [];
  return Object.keys(node.props).filter((k) => k !== 'si' && !hasOwn(schema.properties as Record<string, any>, k));
}

/** Props that change what is seen or what can be done: without them the screen would mislead. Asked of the model. */
const BEHAVIOR_PROPS = new Set(['si', 'filter', 'search', 'name', 'kind', 'disabled', 'required', 'multiple']);
/** The same with a prop the component lacks: the model wanted a condition or an action. */
const ACTING_PROPS = /^(?:si|filter|search|href|url|link|to|action|on[A-Z_].*)$/;

/** Whether the value carries a state link, a query, an action or an address. */
function acts(v: any): boolean {
  if (typeof v === 'string') return /^\s*(?:[a-z][a-z0-9+.-]*:\/\/|mailto:|tel:|\$[A-Za-z_])/i.test(v);
  if (Array.isArray(v)) return v.some(acts);
  if (!isObj(v)) return false;
  return Object.entries(v as Record<string, any>).some(([k, x]) => ['$', 'tool', 'call', 'send', 'set', 'open_url'].includes(k) || acts(x));
}

/** Props of a custom component that only change its look: an invalid value is removed without spending another call. */
const STYLE_PROPS = /(?:^|_|[a-z](?=[A-Z]))(?:style|variant|tone|colou?r|size|align|alignment|icon|gap|spacing|padding|margin|theme|emphasis|weight|shape|density|width|height|radius|layout|direction|orientation)$/i;

/** 1.5: a value removed from a custom component so as not to lose the piece. */
export interface RemovedValue { id: string; prop: string; error: string }

/** The text of a prop the component lacks, drawn inside it. */
export interface StrayText { prop: string; text: string }

/** Props a model uses to write something meant to be read, even if the component lacks them (`value`, `mant_meta`…).
 * The rest (`color`, `size`, `icon`…) is look. */
const TEXT_PROPS = /(?:^|_)(?:title|subtitle|heading|header|label|text|description|details?|meta|note|caption|body|content|message|summary|footer|value|amount|total|count|tags)$/;
const TITLE_PROPS = /(?:^|_)(?:title|heading|header|label)$/;
const NUMBER_PROPS = /(?:^|_)(?:value|amount|total|count)$/;
/** A piece's text gaps, in order, for the text of a prop it lacks. `detail` goes last because a card hides it behind
 * «Ver más»: if the piece can carry the text inside, it is not used. */
const TEXT_SLOTS = ['subtitle', 'meta', 'description', 'caption', 'note', 'detail'];

/** What would be read from an extra prop, or '' if it is not a text. */
function visibleText(prop: string, value: any): string {
  if (!TEXT_PROPS.test(prop)) return '';
  if (typeof value === 'number') return dumps(value);
  if (typeof value === 'string') return strip(value);
  return Array.isArray(value) && value.every((v) => typeof v === 'string') ? value.map((v) => strip(v)).filter(Boolean).join(' · ') : '';
}

/** The Text used to draw a stray text inside its piece. */
function nodeFromText(id: string, { prop, text }: StrayText): UINode {
  const style = TITLE_PROPS.test(prop) ? 'subtitle' : NUMBER_PROPS.test(prop) ? null : 'caption';
  return { id, component: 'Text', props: style ? { text, style } : { text } };
}

/** `panel_subtitle`, or `panel_subtitle_2` if that id already belongs to another piece. */
function textNodeId(id: string, prop: string, taken: (id: string) => boolean): string {
  const base = `${id}_${asciiOf(prop)}`;
  let ident = base;
  for (let n = 2; taken(ident); n++) ident = `${base}_${n}`;
  return ident;
}

/** 1.3 reading: props that are extra or carry an invalid value are removed if the node is valid without them. The text
 * of an extra one is not lost: it goes to a free gap of the piece or, if it has children, to `texts`. Returns the notes;
 * if there is no way to make it valid, the node stays as it was. */
function dropProps(node: UINode, card: ComponentCard, catalog: CatalogCore, ifInSchema = false, texts?: StrayText[],
  dropped?: RemovedValue[]): string[] {
  if (!node.props || !catalog.erroresDelNodo(node, ifInSchema).length) return [];
  const originals: Record<string, any> = node.props;
  const withKeys = (keys: string[]): UINode => {
    const props: Record<string, any> = {};
    for (const k of keys) setKey(props, k, originals[k]);
    const { props: _, ...rest } = node;
    return keys.length ? { ...rest, props } : rest;
  };
  const errors = (keys: string[]) => catalog.erroresDelNodo(withKeys(keys), ifInSchema);
  const allOnes = Object.keys(originals);
  // Required ones are not touched. A prop is extra, rather than carrying a bad value, if no value makes it valid.
  const isRequired = (k: string) => errors(allOnes.filter((x) => x !== k)).some((e) => e.includes(`'${k}' is a required property`));
  const candidates = allOnes.filter((k) => !isRequired(k));
  const surplus = (k: string) => errors(allOnes).some((e) => e.startsWith('Additional properties') && e.includes(`'${k}'`));
  const settled = allOnes.filter((k) => !candidates.includes(k) || acts(originals[k]) || card.events.includes(k)
    || (surplus(k) ? ACTING_PROPS.test(k) : BEHAVIOR_PROPS.has(k)));
  if (errors(settled).length) return [];
  const remaining = [...settled];
  const added: Record<string, any> = {};
  const notes: string[] = [];
  const move = (k: string): string => {
    const text = surplus(k) ? visibleText(k, originals[k]) : '';
    if (!text || Object.entries({ ...originals, ...added }).some(([x, v]) => x !== k && v === text)) return '';
    for (const gap of TITLE_PROPS.test(k) ? ['title', ...TEXT_SLOTS] : TEXT_SLOTS) {
      if (hasOwn(originals, gap) || hasOwn(added, gap) || (gap === 'detail' && texts && card.children)) continue;
      const probe: UINode = { ...node, props: { ...withKeys(remaining).props, ...added, [gap]: text } };
      if (catalog.erroresDelNodo(probe, ifInSchema).length) continue;
      added[gap] = text;
      return ` y su texto va en ${gap}`;
    }
    if (!texts || !card.children) return '';
    texts.push({ prop: k, text });
    return ' y su texto va dentro';
  };
  for (const k of allOnes) {
    if (settled.includes(k)) continue;
    if (!errors([...remaining, k]).length) {
      remaining.push(k);
      continue;
    }
    const value = cpSlice(dumps(originals[k], { ensureAscii: false }), 0, 80);
    // For a custom component we do not know what each prop does: unless it is only look, removing it may change what
    // the piece does.
    if (dropped && !surplus(k) && hasOwn(catalog.propios, node.component) && !STYLE_PROPS.test(k)) {
      dropped.push({ id: node.id, prop: k, error: `${k}=${value}: ${errors([...remaining, k])[0]}` });
    }
    notes.push(surplus(k) ? `${node.id}: ${node.component} no tiene ${k}; se quita ${k}=${value}${move(k)}.`
      : `${node.id}: ${k}=${value} no vale en ${node.component}; se quita.`);
  }
  const final = withKeys(allOnes.filter((k) => remaining.includes(k)));
  const props = { ...final.props, ...added };
  if (Object.keys(props).length) node.props = props;
  else delete node.props;
  return notes;
}

/** The repairs of action names converted to ASCII: `añadir_gasto → anadir_gasto`. */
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

/** 1.5: a `{…}` in the positional slot is a query for the positional prop, if that prop takes queries. The note, or
 * null if the line has none; `LineError` as before if the prop does not take it. */
export function querySlotNote(line: Line, card: ComponentCard | undefined, catalog: CatalogCore): string | null {
  if (line.positional_source === null) return null;
  if (!card?.positional || !catalog.queryProps(card.component).includes(card.positional)) {
    throw new LineError(`Esperaba clave=valor en «${line.positional_source}».`, line.ident);
  }
  return `${line.ident}: la consulta va en ${card.positional}=.`;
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

// -- whole creation while streaming ----------------------------------------------------------------------------
/** `Diagnostico.texto()`: «línea 3 (id): motivo». */
export function textOf(d: Diagnostic): string {
  const location = strip((d.line ? `línea ${d.line}` : '') + (d.id ? ` (${d.id})` : ''));
  return (location ? location + ': ' : '') + d.message;
}

const inTwoSlots = (id: string): string => `${id} cuelga de más de un sitio.`;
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

/** `-b, -c`: several removals on one line. */
const MULTIPLE_REMOVALS = /^-\s*[a-z][a-z0-9_]*(?:\s*,\s*-?\s*[a-z][a-z0-9_]*)+$/;

/** What follows the component on a node line: a text, a link, a prop, an event, the children or nothing. */
const AFTER_COMPONENT = /^\s*(?:$|["$>]|@?[\p{L}_][\p{L}\p{N}_]*=)/u;

/** A line that does not read as a node and is text for the user. When in doubt it is not prose: a badly written node
 * must leave a diagnostic, never get lost as a repair. */
export function looksLikeProse(line: string, table: Map<string, ComponentCard>): boolean {
  const text = strip(line);
  if (/^(?:root\b|[~\[{"@]|-[\p{L}\p{N}_]+(?:[\s,]+-?[\p{L}\p{N}_]+)*$)/u.test(text) || /[\w@]=|\s[>]/.test(text)) return false;
  const words = text.split(/\s+/);
  if (table.has(words[0]) || /^(?:[A-Z][A-Za-z0-9]*$|["$])/.test(words[1] ?? '')) return false;
  if (/^\p{Ll}/u.test(words[0])) {
    const components = new Set([...table.keys()].map((name) => name.toLowerCase()));
    const rest = text.slice(words[0].length).trimStart();
    // `t text "Hola"`: the component in lowercase. `t texto "Hola"`: the component translated.
    if (components.has((words[1] ?? '').toLowerCase()) && AFTER_COMPONENT.test(rest.slice(words[1].length))) return false;
    if (/^\S+\s+"[^"]*"?$/.test(rest)) return false;
    // `main title Text "T"`: an id with spaces before a real component.
    if ([2, 3].some((k) => table.has(words[k] ?? '') && /^["$]/.test(words[k + 1] ?? ''))) return false;
  }
  return /\p{L}/u.test(text) && (words.length > 1 || /[.:!?…]$/.test(text));
}

/** The ids of a `> a,b` list at the end of a line that could not be read whole. */
function childrenFromText(text: string): string[] {
  const m = /(?:^|\s)>\s*([^>"{}[\]=]+)$/.exec(strip(text));
  if (!m) return [];
  return unique(m[1].split(',').map((h) => normalizeId(strip(h))).filter((h): h is string => h !== null));
}

/** The children of a fixed line: its own if it has all the original's; otherwise the original ones plus the added. */
function fixedChildren(originals: string[], writtenIds: string[]): string[] {
  if (originals.every((h) => writtenIds.includes(h))) return writtenIds;
  return [...originals, ...writtenIds.filter((h) => !originals.includes(h))];
}

interface FixedLine { id: string; raw: string; parent: string | null }

/** The lines of the reply to a retry, with their id and that of the line they hang from by indent. */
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

/** The rules added by the 1.3 reading. */
export const tolerant = (compat: ReaderCompatibility): boolean => compat !== '1.0' && compat !== '1.2';

/** A node's id, as the schema validates it. */
const NODE_ID = /^[a-z][a-z0-9_]{0,63}$/;

/** What is seen of a half-arrived screen: the nodes reachable from root, in order. */
interface Tree {
  children: Map<string, string[]>;                 // visible node → its visible children
  level: Map<string, number>;
  wholeLists: Set<string>;                         // those that show their whole list
  withList: Set<string>;                        // those published with `children`, even if empty
  namedBy: Map<string, string | null>;           // child in a `>` list → who names it; null: more than one
}

/** `Flow`: a whole creation that arrives in chunks. `feed` returns the new publications; `close` gives the final tree
 * and what must be asked of the model. */
export class Flow {
  readonly table: Map<string, ComponentCard>;
  pending = '';
  nodes = new Map<string, UINode>();            // valid ones, in order of arrival
  published = new Map<string, UINode>();        // id → the node as it was published
  diagnostics: Diagnostic[] = [];
  private nodeLines = new Map<string, number>();
  private rejections = new Map<number, { id: string; source: string; children: string[] | null }>();  // null: its list was not read
  private repeats = new Set<string>();         // 1.5: the id_2 of a repeated id under the same parent, waiting for the fix
  private syntaxGaps = new Set<string>();
  private parentsByIndent = new Map<string, string | null>();
  private result: [UINode[], Diagnostic[]] | null = null;
  n = 0;
  closed = false;
  retried = false;
  repairs: string[] = [];                  // what the engine fixed without changing what was asked
  root_rejected = false;
  rejected_children = new Set<string>();
  first: string | null = null;                // the id of the first line if it was valid; '' if not
  provisional = new Map<string, UINode>();      // the node of the line not yet fully arrived, if it already reads
  alias = new Alias();
  titles = new Map<string, string>();          // id of a table, list or chart → the Text of its title above
  // The tree given by the indent.
  base: number | null = null;
  stack: Array<[number, string | null]> = [];
  implicit = new Map<string, string[]>();
  at_margin = new Set<string>();
  indented = false;
  has_root = false;
  provisional_parent: string | null = null;
  // Childless node → the last thing written inside it, which goes after it, with its indent and whether it can have
  // children.
  private moved = new Map<string, { id: string; relative: number; acceptsChildren: boolean }>();
  private readonly assembler: LineAssembler;
  private readonly tolerant: boolean;
  private strayTexts = new Map<string, StrayText[]>();   // 1.3: the texts each piece draws inside, before its children
  private startsOver = false;               // root appears twice: the model rewrites the screen and the last one wins
  private undo: (() => void) | null = null;  // goes back to before the last line, if the next one completes it
  private journal: Array<() => void> | null = null;   // how to undo each thing the current line touches
  private tree: Tree | null = null;            // what is seen without the half line; null: it must be walked whole
  private touched: string[] = [];                // what the last line changed in `tree`: the parent and the new node
  private dirty = new Set<string>();            // what was published with the half line and may differ from `tree`
  private hasTexts = false;
  private dropped: Array<RemovedValue & { line: number; source: string }> = [];
  private conditions = new Map<string, any>();  // 1.5: each node's `si` as it was written
  private accepting = new Set<UINode>();           // nodes already checked to accept children
  private oddIds = false;

  readonly catalog: CatalogCore;

  constructor(givenCatalog: CatalogCore, readonly compat: ReaderCompatibility = '1.5') {
    const catalog = givenCatalog.paraCondiciones(extended(compat));
    this.catalog = catalog;
    this.table = cards(catalog);
    this.assembler = new LineAssembler(catalog, this.table);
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
      // The order of arrival matters: it is saved whole. Removing something is rare.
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

  /** The relative indent, the parent that the indent gives and whether it goes at the margin after root. Changes nothing. */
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

  /** `child` now hangs, by indent, from `parent`: the last line of an id decides where it goes. */
  private attach(parent: string | null, child: string, atMargin: boolean): void {
    for (const [id, children] of this.implicit) {
      if (children.includes(child)) this.put(this.implicit, id, children.filter((h) => h !== child));
    }
    this.remove(this.at_margin, child);
    if (parent === null) return;
    this.put(this.implicit, parent, [...(this.implicit.get(parent) ?? []), child]);
    if (!NODE_ID.test(child)) this.oddIds = true;
    if (atMargin) this.add(this.at_margin, child);
    if (!this.nodes.has(parent)) this.add(this.rejected_children, child);   // its parent was invalid: it does not rise to a new root
  }

  /** 1.5: whether a repeated `child` already hangs from `parent`, where it keeps its place. */
  private keepsPlace(parent: string | null, child: string): boolean {
    return extended(this.compat) && parent !== null && (this.implicit.get(parent)?.includes(child) ?? false);
  }

  /** `attach` for an id written again: under the same parent it stays where it was (1.5); elsewhere it moves. */
  private reattach(parent: string | null, child: string, atMargin: boolean): void {
    if (!this.keepsPlace(parent, child)) this.attach(parent, child, atMargin);
  }

  /** `LineError` if the node `parent` does not accept `child` under it. */
  private checkCanAttach(parent: string, child: string): void {
    const node = this.nodes.get(parent);
    if (node === undefined) return;
    // Accepting children depends on the node; for each child only a valid id counts. Checked once, not for each.
    const safe = !this.oddIds && !this.strayTexts.get(parent)?.length && NODE_ID.test(child);
    if (safe && this.accepting.has(node)) return;
    const children = childrenOf(this.materialize(new Map([[parent, node]])).get(parent)).filter((h) => h !== child);
    const errors = this.catalog.erroresDelNodo(withChildren(node, [...children, child]));
    if (errors.length) {
      throw new LineError(`${child} va más adentro que ${parent}, pero ` + errors.slice(0, 2).join('; ').replace(/\.+$/, '')
        + ': sácalo de su sangría o ponlo dentro de un contenedor.', child);
    }
    if (safe) this.accepting.add(node);
  }

  /** The container that went too deep inside `parent` and was already placed after it, if by its indent `child` belongs to
   * it: less than the container and more than `parent`. With the same indent as the container it is its sibling. */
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

  /** `movedContainer`, which from now on takes the level of `parent` in the stack: what follows also goes inside. */
  private enterMoved(parent: string | null, relative: number, child: string): string | null {
    const box = this.movedContainer(parent, relative, child);
    if (box === null) return null;
    this.stack = this.stack.map(([level, id]) => [level, id === parent ? box : id]);
    this.repairs.push(`Línea ${this.n} (${child}): va dentro de ${box}, que tenía sangría de más.`);
    return box;
  }

  private move(parent: string, id: string, relative: number, component: string | null): void {
    if (this.compat !== '1.0') this.put(this.moved, parent, { id, relative, acceptsChildren: this.table.get(component ?? '')?.children !== false });
  }

  /** Whom `child` hangs from, which by indent goes inside `parent`, and the note if that changes. */
  private acceptingParent(parent: string, child: string): [string, string | null] {
    try {
      this.checkCanAttach(parent, child);
      return [parent, null];
    } catch (exc) {
      if (!(exc instanceof LineError)) throw exc;
      const card = this.table.get(this.nodes.get(parent)!.component ?? '');
      if (card === undefined || card.children) throw exc;
      const idents = this.stack.map(([, i]) => i);
      const end = idents.includes(parent) ? idents.lastIndexOf(parent) : 0;
      for (const above of idents.slice(0, end).reverse()) {
        if (above === null || !this.nodes.has(above)) break;
        try {
          this.checkCanAttach(above, child);
        } catch (other) {
          if (other instanceof LineError) continue;
          throw other;
        }
        return [above, `${child} iba dentro de ${parent}, que no admite hijos: va detrás, en ${above}.`];
      }
      throw exc;
    }
  }

  /** The title Text of a table, list or chart with positional text, to put above it in the same parent. */
  private titleAbove(parsed: Line, parent: string | null, atMargin: boolean): UINode | null {
    const card = this.table.get(parsed.component ?? '');
    const text = parsed.positional;
    if (card === undefined || !TITLE_ABOVE.includes(card.component) || card.positional !== null
      || !parsed.has_positional || typeof text !== 'string' || !strip(text) || !this.table.has('Text') || parent === null
      || parent === parsed.ident || parsed.ident === 'root'
      || [...this.nodes.values()].some((n) => childrenOf(n).includes(parsed.ident))) {
      return null;
    }
    let ident = this.titles.get(parsed.ident);
    if (ident === undefined) {
      ident = `${parsed.ident}_titulo`;
      let n = 2;
      while (this.nodes.has(ident) || this.alias.forms.has(ident)) {
        ident = `${parsed.ident}_titulo_${n}`;
        n++;
      }
    }
    const props: Record<string, any> = { text, style: 'subtitle' };
    const { si } = readCondition(parsed.props, card);
    if (si !== undefined) props.si = deepCopy(si);   // shown and hidden along with its table
    const titulo: UINode = { id: ident, component: 'Text', props };
    try {
      validate(titulo, this.catalog, ident);
      if (!atMargin) this.checkCanAttach(parent, ident);
    } catch (exc) {
      if (exc instanceof LineError) return null;
      throw exc;
    }
    parsed.positional = null;
    parsed.has_positional = false;
    return titulo;
  }

  /** The nodes with the children given by indent added after those of their `>` list. */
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
        && (this.compat === '1.0' || this.table.get(node.component)?.children !== false));
      const texts = (this.strayTexts.get(ident) ?? []).map((text) =>
        nodeFromText(textNodeId(ident, text.prop, (id) => nodes.has(id) || output.has(id)), text));
      output.set(ident, more.length || texts.length ? withChildren(node, [...texts.map((x) => x.id), ...propios, ...more]) : node);
      for (const text of texts) output.set(text.id, text);
    }
    return output;
  }

  /** The publications this chunk leaves. */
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
    // What a split line carries only changes when another whole line arrives.
    if (this.assembler.open === null || chunk.includes('\n')) this.provisional = this.readPending();
    const publication = this.publish();
    if (publication.length) publications.push(publication);
    return publications;
  }

  /** A written line: it may wait for the following ones or complete the previous one. */
  private receive(line: string): UINode[][] {
    return this.compat === '1.0' ? [this.line(line)] : this.assembler.put(line).map((logicalLine) => this.logicalLine(logicalLine));
  }

  private logicalLine(logicalLine: LogicalLine): UINode[] {
    if (logicalLine.replaces) this.undo?.();
    this.undo = this.remember();
    const publication = this.line(logicalLine.raw);
    if (logicalLine.joined) this.repairs.push(joinNote(logicalLine, this.n));
    this.n += logicalLine.n - 1;
    return publication;
  }

  /** How to return to the current state: what the line touches goes in `journal`. Published output is not kept: it was
   * already seen. */
  private remember(): () => void {
    const { n, base, indented, has_root, root_rejected, first, startsOver } = this;
    const stack = [...this.stack];
    const diagnostics = this.diagnostics.length;
    const repairs = this.repairs.length;
    const journal: Array<() => void> = [];
    this.journal = journal;
    return () => {
      while (journal.length) journal.pop()!();
      Object.assign(this, { n, base, indented, has_root, root_rejected, first, startsOver, stack });
      this.diagnostics.length = diagnostics;
      this.repairs.length = repairs;
      this.tree = null;
    };
  }

  private readPending(): Map<string, UINode> {
    // A split line is shown with what it carries, without the line still arriving.
    const rawLine = this.assembler.open?.replace(/,\s*$/, '') ?? this.pending;
    const text = strip(rawLine);
    if (this.closed || !text) return new Map();
    try {
      const parsed = readLine(closeTail(text));
      if (parsed.type !== 'alta' || this.nodes.has(parsed.ident)) return new Map();   // never overwrites a whole line
      // No tolerance: `style=ti` is a half-written value, not an invalid one.
      const node = nodeFromLine(parsed, this.catalog, this.table, { repairs: [], ifInSchema: !partials(this.compat) });
      if (this.catalog.version === '1.1' && nodeQueries(node, this.catalog.queryProps(node.component)).length) {
        // A query is not shown until its whole line arrives. A custom piece can show without it: it is not removed.
        return this.catalog.ampliado ? this.lastGood(text) : new Map();
      }
      let [, parent, atMargin] = this.locate(indent(rawLine), parsed.ident);
      if (atMargin && !this.indented) parent = null;
      parent = this.movedContainer(parent, indent(rawLine) - (this.base ?? 0), parsed.ident) ?? parent;
      if (parent !== null) [parent] = this.acceptingParent(parent, parsed.ident);
      this.provisional_parent = parent;          // the indent arrives before the rest: where it goes is already known
      return new Map([[parsed.ident, node]]);
    } catch (exc) {
      if (!(exc instanceof LineError)) throw exc;
      return this.lastGood(text);
    }
  }

  /** Halfway through a word nothing is read: the last good reading of this line is kept. */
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
    // Unless the line only adds a new node, what is seen is walked again.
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
    let repeated = false;
    let node: UINode;
    try {
      parsed = readLine(this.withComponent(this.withId(line, relative)), extended(this.compat));
      [relative, parent, atMargin] = this.locate(lineIndent, parsed.ident);
      if (parsed.type !== 'alta') {
        throw new LineError('En una pantalla nueva sólo van líneas de nodo (para borrar, la vista tiene que existir).',
          parsed.ident);
      }
      for (const note of this.alias.check(parsed, (ident) => this.journal?.push(() => this.alias.forms.delete(ident)))) {
        if (!this.repairs.includes(`${note}: los ids van en a-z, 0-9 y _.`)) {
          this.repairs.push(`${note}: los ids van en a-z, 0-9 y _.`);
        }
      }
      if (this.nodes.has(parsed.ident) && this.stack.some(([s, i]) => s < relative && i === parsed!.ident)) {
        // By indent it goes inside another node with the same id: it is a different one and gets a number.
        const old = parsed.ident;
        let n = 2;
        while (this.nodes.has(`${old}_${n}`)) n++;
        parsed.ident = `${old}_${n}`;
        this.repairs.push(`${old} va dentro de otro ${old}: el de dentro se llama ${parsed.ident}.`);
      }
      if (parsed.ident === 'root' && this.nodes.has('root')) this.startsOver = true;
      const other = this.isOtherNode(parsed, parent, atMargin);
      if (other) {
        const old = parsed.ident;
        let n = 2;
        while (this.nodes.has(`${old}_${n}`) || this.alias.forms.has(`${old}_${n}`)) n++;
        parsed.ident = `${old}_${n}`;
        if (other === 'ask') {
          this.add(this.repeats, parsed.ident);
          // 1.5: the first stays; the second waits as id_2 for the fix, which may keep it with that id or leave it out.
          throw new LineError(`${old} ya está en la línea ${this.nodeLines.get(old) ?? '?'} con otro contenido. Si es la misma `
            + `pieza, no la repitas; si es otra, escríbela como ${parsed.ident}.`, parsed.ident);
        }
        this.repairs.push(`Línea ${this.n} (${old}): el id ya es de otro nodo; éste se llama ${parsed.ident}.`);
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
          if (!this.repairs.includes(repair)) this.repairs.push(repair);
        }
      }
      titulo = this.titleAbove(parsed, parent, atMargin);
      const texts: StrayText[] = [];
      const dropped: RemovedValue[] = [];
      node = nodeFromLine(parsed, this.catalog, this.table, { repairs: this.repairs, tolerate: this.tolerant, notifyProps: partials(this.compat), ifInSchema: !partials(this.compat), texts, dropped });
      for (const q of dropped) this.dropped.push({ ...q, line: this.n, source: strip(line) });
      this.strayTexts.set(node.id, texts);
      this.hasTexts = this.hasTexts || texts.length > 0;
      if (this.compat !== '1.0') this.recordIndent(relative, node.id, parent, indentRepaired);
      if (this.compat !== '1.0' || this.catalog.version === '1.1') this.put(this.nodeLines, node.id, this.n);
      if (this.nodes.has(parsed.ident)) {
        if (pyEq(this.nodes.get(parsed.ident), node)) {
          this.pushIndent(relative, parsed.ident);  // the same line again: only its slot counts
          if (titulo !== null) {
            this.put(this.nodes, titulo.id, titulo);
            this.attach(parent, titulo.id, atMargin);
          }
          this.reattach(parent, parsed.ident, atMargin);
          return this.publish();
        }
        // The last line of an id wins (also in the retry).
        if (!this.retried) this.repairs.push(`${parsed.ident} va dos veces: vale la línea ${this.n}.`);
        if (!this.keepsPlace(parent, parsed.ident)) this.remove(this.nodes, parsed.ident);  // re-enters at the end, in order of arrival
        repeated = true;
        tree = null;                          // the previous one could name children
      }
    } catch (exc) {
      if (!(exc instanceof LineError)) throw exc;
      if (this.compat !== '1.0' && parsed === null && looksLikeProse(line, this.table)) {
        this.base = previousBase;
        this.repairs.push(`Línea ${this.n}: se descarta texto dentro del bloque.`);
        this.tree = tree;
        return [];
      }
      this.diagnostics.push(diag(this.n, exc.ident, exc.reason));
      if (this.first === null) this.first = '';
      if (exc.ident === 'root' || ROOT_LINE.test(strip(line))) this.root_rejected = true;
      if (parsed !== null && parsed.type === 'alta' && !this.nodes.has(parsed.ident)) {
        for (const h of parsed.children) this.add(this.rejected_children, h);
      }
      if (this.compat !== '1.0' && parsed === null) for (const h of childrenFromText(line)) this.add(this.rejected_children, h);
      // What goes deeper than a rejected line hangs from it (and is not seen either), not from its grandparent.
      const failed = parsed?.ident ?? (this.compat !== '1.0' ? exc.ident : null);
      const ident = failed !== null && !this.nodes.has(failed) ? failed : null;
      if (this.compat !== '1.0') {
        if (parsed === null && ident !== null) this.add(this.syntaxGaps, ident);
        const prior = this.rejections.get(this.n - 1);
        const id = ident ?? (exc.ident === null && /^[\s]*[\[\]{}",]/.test(line) ? prior?.id : undefined);
        // A node whose id was changed is requested with the new one.
        const source = this.tolerant && id && id === parsed?.ident ? strip(line).replace(/^\S+/, (written) =>
          (new RegExp(`^${reEscape(written)}_\\d+$`).test(id) ? id : written)) : strip(line);
        if (id) this.put(this.rejections, this.n, { id, source,
          children: parsed?.children ?? (ident === null ? prior?.children : undefined) ?? null });
        if (ident !== null && parent !== null && parent !== ident && !atMargin) {
          // Its gap stays where the fixed line would go: never inside a node that does not accept children.
          try {
            const written: string = this.enterMoved(parent, relative, ident) ?? parent;
            const [slot, note] = this.acceptingParent(written, ident);
            parent = slot;
            if (note) this.move(written, ident, relative, parsed?.component ?? splitWs(line)[1] ?? '');
            if (note) this.repairs.push(`Línea ${this.n} (${ident}): ${note}`);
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
      this.put(this.nodes, titulo.id, titulo);
      this.put(this.titles, node.id, titulo.id);
      if (this.compat !== '1.0') this.put(this.nodeLines, titulo.id, this.n);
      this.attach(parent, titulo.id, atMargin);
      this.repairs.push(`${node.id}: ${node.component} no lleva título; `
        + `${dumps(titulo.props!.text, { ensureAscii: false })} va encima, como ${titulo.id}.`);
    }
    // A node that was not there, nobody expected anything from, and no change in the margin rule: just add it.
    const hadIndent = this.indented;
    const fresh = titulo === null && !this.nodes.has(node.id) && !this.wasAttached(node.id);
    this.put(this.nodes, node.id, node);
    if (this.first === null) this.first = node.id;
    this.pushIndent(relative, node.id);
    if (tree !== null && fresh && this.indented === hadIndent) {
      const slot = this.slotOf(tree, node, atMargin && !this.indented ? null : parent);
      if (slot !== null) {
        this.tree = tree;
        this.extendTree(tree, node, slot);
      }
    }
    if (repeated) this.reattach(parent !== node.id ? parent : null, node.id, atMargin);
    else this.attach(parent !== node.id ? parent : null, node.id, atMargin);
    if (this.compat !== '1.0') this.evictChildren(node.id);
    return this.publish();
  }

  /** 1.3 reading: whether a line with an existing id is another node and not the same line rewritten. Each hangs from
   * its slot by indent, and the parent, the component or the text it is recognized by changes. 1.5: also a line at the
   * margin after root, if the first one was indented: then, under the same parent, it is `ask`, a line to request. */
  private isOtherNode(parsed: Line, parent: string | null, atMargin: boolean): false | 'other' | 'ask' {
    const id = parsed.ident;
    const before = this.nodes.get(id);
    if (!this.tolerant || this.startsOver || before === undefined || id === 'root' || parent === null || parent === id) return false;
    if (atMargin && !extended(this.compat)) return false;
    const owner = [...this.implicit].find(([, children]) => children.includes(id))?.[0];
    if (owner === undefined || this.at_margin.has(id) || [...this.nodes.values()].some((n) => childrenOf(n).includes(id))) return false;
    if (parent !== owner) return 'other';
    const card = this.table.get(before.component);
    const keys = [card?.positional, 'name', 'title', 'text', 'label'].filter((k): k is string => typeof k === 'string');
    const value = (k: string) => (k === card?.positional && parsed.has_positional ? parsed.positional : parsed.props[k]);
    const common = keys.filter((k) => value(k) !== undefined && before.props?.[k] !== undefined);
    // Without a text to recognize them by (two tables, two charts), they are the same if they carry the same.
    const differs = parsed.component !== before.component
      || (common.length ? common.some((k) => !pyEq(value(k), before.props![k])) : !pyEq(readCondition(parsed.props, card), before.props ?? {}));
    // A line at the margin after an indented one, under the same parent and with other content, is two oddities at once:
    // nothing says whether the model meant another piece or the same one, and it is asked for. Indented, it is another.
    return !differs ? false : atMargin ? 'ask' : 'other';
  }

  /** What waited inside `id` while its line was invalid goes after it, if it ends up a component without children. */
  private evictChildren(id: string): void {
    const children = this.implicit.get(id);
    if (!children?.length || this.table.get(this.nodes.get(id)!.component)?.children !== false) return;
    this.remove(this.implicit, id);
    const list = [...this.implicit].find(([, others]) => others.includes(id));
    const parent = list?.[0] ?? [...this.nodes.values()].find((n) => childrenOf(n).includes(id))?.id ?? null;
    for (const child of children) {
      if (parent === null || this.nodes.has(parent)) this.remove(this.rejected_children, child);
      if (this.at_margin.has(id)) this.add(this.at_margin, child);
      this.put(this.parentsByIndent, child, parent);
      if (parent !== null) {
        this.repairs.push(`Línea ${this.nodeLines.get(child) ?? this.n} (${child}): ${child} iba dentro de ${id}, `
          + `que no admite hijos: va detrás, en ${parent}.`);
      }
    }
    if (list) {
      const k = list[1].indexOf(id) + 1;
      this.put(this.implicit, list[0], [...list[1].slice(0, k), ...children, ...list[1].slice(k)]);
    } else if (parent !== null) this.put(this.implicit, parent, [...children, ...(this.implicit.get(parent) ?? [])]);
  }

  private recordIndent(relative: number, id: string, parent: string | null, repaired: boolean): void {
    const prior = this.parentsByIndent.get(id);
    const parentLevel = [...this.stack].reverse().find(([, i]) => i === parent)?.[0];
    if (!repaired && relative > 0 && parentLevel !== undefined && relative !== parentLevel + 2) {
      this.repairs.push(`Línea ${this.n} (${id}): sangría ambigua, se lee bajo ${parent}.`);
    }
    if (prior !== undefined && prior !== parent) {
      this.repairs.push(`Línea ${this.n} (${id}): la sangría cambia el padre de ${prior ?? 'ninguno'} a ${parent ?? 'ninguno'}.`);
    }
    this.put(this.parentsByIndent, id, parent);
  }

  /** `p_turno "En turno"` reads as a Card with that title; `comida "Comidas" Panel …` puts the component in front. */
  private withComponent(line: string): string {
    const text = strip(line);
    const m = NO_COMPONENT.exec(text);
    if (!m) return line;
    const [, ident, quoted, comp, rest] = m;
    let fresh: string;
    let note: string;
    if (comp !== undefined && this.table.has(comp) && (!rest || isSpace(rest[0]))) {
      fresh = `${ident} ${comp} ${quoted}${rest}`;
      note = `${ident}: ${comp} iba detrás del texto.`;
    } else if (comp === undefined && !strip(rest) && this.table.has('Card')) {
      fresh = `${ident} Card ${quoted}`;
      note = `${ident}: sin componente; con su texto, se lee como Card.`;
    } else {
      return line;
    }
    this.repairs.push(note);
    return line.slice(0, line.length - lstrip(line).length) + fresh;
  }

  /** An indented line that starts with a catalog component, without an id: it gets one (`grid_1`). */
  private withId(line: string, relative: number): string {
    const text = strip(line);
    const comp = matchAt(COMP, text, 0);
    if (relative <= 0 || !comp || !this.table.has(comp[0]) || (end(comp) < text.length && !' \t"'.includes(text[end(comp)]))) {
      return line;
    }
    const base = comp[0].toLowerCase();
    let k = 1;
    while (this.nodes.has(`${base}_${k}`) || this.alias.forms.has(`${base}_${k}`)) k++;
    const ident = `${base}_${k}`;
    this.repairs.push(`Una línea ${comp[0]} sin id: se llama ${ident}.`);
    return line.slice(0, line.length - lstrip(line).length) + ident + ' ' + text;
  }

  private visible(): [string[], Map<string, string[]>, Map<string, UINode>] {
    const order: string[] = [];
    const children = new Map<string, string[]>();
    let extra: [string, string] | null = null;
    if (this.provisional.size && this.provisional_parent !== null) {
      extra = [this.provisional_parent, this.provisional.keys().next().value as string];
    }
    // Syntax gaps keep their place for the retry. Ready siblings keep reaching the renderer.
    const nodes = this.materialize(new Map([...this.provisional, ...this.nodes]), extra, this.compat !== '1.0');
    const walk = (ident: string, depth: number) => {
      order.push(ident);
      children.set(ident, []);
      for (const child of childrenOf(nodes.get(ident))) {
        if (!nodes.has(child) || children.has(child) || depth >= this.catalog.max_profundidad) break;
        children.get(ident)!.push(child);
        walk(child, depth + 1);
      }
    };
    if (nodes.has('root')) walk('root', 0);
    return [order, children, nodes];
  }

  /** `publish` walking everything: for 1.0, and for screens with stray texts. */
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

  /** Whether some node waits for `id` among those hanging from it by indent, or `id` waits for children. */
  private wasAttached(id: string): boolean {
    if (this.implicit.get(id)?.length || this.syntaxGaps.has(id)) return true;
    for (const children of this.implicit.values()) if (children.includes(id)) return true;
    return false;
  }

  /** The children the indent adds to `node`, in the form they are published. */
  private attachedChildren(node: UINode, nodes: Map<string, UINode>, namedBy: Map<string, string | null>, extra: [string, string] | null): string[] {
    const owned = this.implicit.get(node.id) ?? [];
    const list = extra?.[0] === node.id ? [...owned, extra[1]] : owned;
    if (!list.length || this.table.get(node.component)?.children === false) return [];
    return list.filter((h) => !namedBy.has(h) && (!this.syntaxGaps.has(h) || nodes.has(h))
      && (this.indented || !this.at_margin.has(h)));
  }

  /** What is seen of `nodes` from root. A missing child cuts the list: the ones after it wait. */
  private walk(nodes: Map<string, UINode>, extra: [string, string] | null): Tree {
    const namedBy = new Map<string, string | null>();
    for (const [id, node] of nodes) for (const h of childrenOf(node)) namedBy.set(h, namedBy.has(h) ? null : id);
    const tree: Tree = { children: new Map(), level: new Map(), wholeLists: new Set(), withList: new Set(), namedBy };
    const visit = (id: string, level: number) => {
      const node = nodes.get(id)!;
      const seenIds: string[] = [];
      tree.children.set(id, seenIds);
      tree.level.set(id, level);
      const all = [...childrenOf(node), ...this.attachedChildren(node, nodes, namedBy, extra)];
      if (all.length || hasOwn(node, 'children')) tree.withList.add(id);
      for (const child of all) {
        if (!nodes.has(child) || tree.children.has(child) || level >= this.catalog.max_profundidad) return;
        seenIds.push(child);
        visit(child, level + 1);
      }
      tree.wholeLists.add(id);
    };
    if (nodes.has('root')) visit('root', 0);
    return tree;
  }

  /** Where a newly arriving node appears in `tree`: inside whom, or '' if not seen yet. Null if something else changes. */
  private slotOf(tree: Tree, node: UINode, parent: string | null): { en: string; whole: boolean } | '' | null {
    const { id } = node;
    if (id === 'root' || tree.children.has(id)) return null;
    const propios = childrenOf(node);
    for (const [k, h] of propios.entries()) {
      if (h === id || this.nodes.has(h) || tree.namedBy.has(h) || this.wasAttached(h) || propios.indexOf(h) !== k) return null;
    }
    const namer = tree.namedBy.get(id);
    if (namer === null) return null;
    const en = namer ?? parent;
    if (en === null) return '';
    const seenIds = tree.children.get(en);
    if (seenIds === undefined || tree.level.get(en)! >= this.catalog.max_profundidad) return seenIds === undefined ? '' : null;
    const owner = this.nodes.get(en)!;
    if (namer === undefined) {
      if (this.table.get(owner.component)?.children === false) return null;
      return tree.wholeLists.has(en) ? { en, whole: true } : '';
    }
    // It is in another's `>` list: it is seen if it is exactly the missing one, and the next is missing too or there
    // are no more.
    const list = childrenOf(owner);
    if (list[seenIds.length] !== id) return '';
    const following = list[seenIds.length + 1];
    if (following !== undefined) return this.nodes.has(following) ? null : { en, whole: false };
    return this.attachedChildren(owner, this.nodes, tree.namedBy, null).length ? null : { en, whole: true };
  }

  private extendTree(tree: Tree, node: UINode, slot: { en: string; whole: boolean } | ''): void {
    for (const h of childrenOf(node)) tree.namedBy.set(h, node.id);
    if (slot === '') return;
    const { en, whole } = slot;
    tree.children.get(en)!.push(node.id);
    tree.withList.add(en);
    if (whole) tree.wholeLists.add(en);
    tree.children.set(node.id, []);
    tree.level.set(node.id, tree.level.get(en)! + 1);
    if (hasOwn(node, 'children')) tree.withList.add(node.id);
    if (!childrenOf(node).length) tree.wholeLists.add(node.id);
    this.touched = [en, node.id];
  }

  /** The visible nodes that changed since the last publication. */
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
    const cutMidId: UINode | undefined = this.provisional.values().next().value;
    const { tree, touched } = this;
    this.touched = [];
    if (tree !== null && (!cutMidId || (!touched.length && !this.wasAttached(cutMidId.id)))) {
      const slot = cutMidId ? this.slotOf(tree, cutMidId, this.provisional_parent) : '';
      const now = slot ? [slot.en, cutMidId!.id] : touched;
      const others = [...this.dirty].some((id) => !now.includes(id) && tree.children.has(id) && differs(view(tree, this.nodes.get(id)!)));
      if (slot !== null && !others) {
        if (slot) {
          emit(withChildren(this.nodes.get(slot.en)!, [...tree.children.get(slot.en)!, cutMidId!.id]));
          emit(hasOwn(cutMidId!, 'children') ? withChildren(cutMidId!, []) : cutMidId!);
        } else for (const id of now) emit(view(tree, this.nodes.get(id)!));
        this.dirty = new Set(slot ? now : []);
        return output;
      }
    }
    this.tree = this.walk(this.nodes, null);
    this.dirty = new Set();
    if (!cutMidId) {
      for (const id of this.tree.children.keys()) emit(view(this.tree, this.nodes.get(id)!));
      return output;
    }
    const extra: [string, string] | null = this.provisional_parent === null ? null : [this.provisional_parent, cutMidId.id];
    const nodes = new Map([...this.provisional, ...this.nodes]);
    const full = this.walk(nodes, extra);
    for (const id of full.children.keys()) emit(view(full, nodes.get(id)!));
    for (const id of this.tree.children.keys()) if (differs(view(this.tree, this.nodes.get(id)!))) this.dirty.add(id);
    return output;
  }

  /** The final tree (children that never arrived, left out) and the remaining diagnostics. */
  close(): [UINode[], Diagnostic[]] {
    this.provisional = new Map();
    this.provisional_parent = null;
    if (strip(this.pending)) this.receive(this.pending);
    for (const logicalLine of this.assembler.close()) this.logicalLine(logicalLine);
    this.pending = '';
    this.closed = true;
    const result = this.final();
    if (this.compat !== '1.0') this.result = result;
    return result;
  }

  private final(): [UINode[], Diagnostic[]] {
    const diagnostics = [...this.diagnostics];
    const nodes = this.materialize(new Map(this.nodes));
    if (this.compat !== '1.0' && !this.retried) {
      for (const [id, { parent }] of locations(nodes.values())) {
        const inferred = this.parentsByIndent.get(id);
        if (inferred && inferred !== parent && !this.at_margin.has(id)) {
          const note = `Línea ${this.nodeLines.get(id)} (${id}): la lista de ${parent} prevalece sobre la sangría bajo ${inferred}.`;
          if (!this.repairs.includes(note)) this.repairs.push(note);
        }
      }
    }
    if (!nodes.has('root')) {
      const attempted = this.nodes.has('root') || this.root_rejected || diagnostics.some((d) => d.id === 'root');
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
      const present: string[] = [];
      for (const child of childrenOf(node)) {
        if (order.has(child)) {
          diagnostics.push(diag(null, child, inTwoSlots(child)));
        } else if (!nodes.has(child)) {
          if (!diagnostics.some((d) => d.id === child)) {
            diagnostics.push(diag(null, child, `Falta la línea de ${child} (hijo de ${ident}).`));
          }
        } else if (depth + 1 >= this.catalog.max_profundidad) {
          diagnostics.push(diag(null, child, 'Demasiada profundidad.'));
        } else {
          present.push(child);
          walk(child, depth + 1);
        }
      }
      output.set(ident, hasOwn(node, 'children') ? withChildren(node, present) : node);
    };
    walk('root', 0);
    for (const ident of nodes.keys()) {
      if (!output.has(ident)) diagnostics.push(diag(null, ident, notAttached(ident)));
    }
    // Removing a `si` loses what was written: it is saved in case its missing field arrives in the retry.
    if (extended(this.compat)) {
      for (const [id, { props }] of this.nodes) if (props && hasOwn(props, 'si')) this.conditions.set(id, deepCopy(props.si));
    }
    const notes = [...(extended(this.compat) ? referencesById(output, this.catalog) : []),
      ...matchingFilters(output, this.catalog.version, extended(this.compat)), ...keepValidIfs(output, extended(this.compat))];
    for (const note of notes) if (!this.repairs.includes(note)) this.repairs.push(note);
    if (this.catalog.version === '1.1') {
      for (const { select, message } of querySelectErrors(output.values(), this.catalog.tools, (c) => this.catalog.queryProps(c))) {
        diagnostics.push(diag(this.nodeLines.get(select) ?? null, select, message));
      }
    }
    return [[...order].map((i) => output.get(i)!), diagnostics];
  }

  /** A creation without `root`: the first line, if it is a container that hangs from nobody, is renamed root; otherwise
   * a vertical Stack wraps the top-level nodes. '' if it did, or the diagnostic. */
  private repairRoot(nodes: Map<string, UINode>): string {
    const old = renamedRoot(nodes, this.catalog, this.first || '', this.rejected_children);
    if (old === null) return this.wrapInRoot(nodes);
    const node = nodes.get(old)!;
    nodes.delete(old);
    nodes.set('root', { ...node, id: 'root' });
    const notice = `Faltaba root: ${old} va primero, no cuelga de nadie y es un contenedor; pasa a llamarse root.`;
    if (!this.repairs.includes(notice)) this.repairs.push(notice);
    return '';
  }

  private wrapInRoot(nodes: Map<string, UINode>): string {
    const [root, reason] = wrappingRoot(nodes, this.catalog, this.rejected_children);
    if (root === null) return reason;
    nodes.set('root', root);
    const notice = 'Faltaba root: un Stack vertical envuelve ' + root.children!.join(', ') + '.';
    if (!this.repairs.includes(notice)) this.repairs.push(notice);
    return '';
  }

  /** What is asked of the model, once: only those lines or, if the block uses indent, the whole block. */
  request(diagnostics: Diagnostic[]): string {
    if (this.compat !== '1.0') return patchRequest(this.rejectedLines(diagnostics));
    if (this.indented) {
      return 'Reescribe el bloque entero de PACAI UI Lang, con su sangría, corrigiendo esto:\n'
        + diagnostics.map((d) => '- ' + textOf(d)).join('\n');
    }
    return 'Rehaz sólo estas líneas de PACAI UI Lang, sin repetir las que ya valen:\n'
      + diagnostics.map((d) => '- ' + textOf(d)).join('\n');
  }

  /** 1.5: the values that were removed and are still not on the screen. */
  droppedValues(): Array<RemovedValue & { line: number; source: string }> {
    const seenIds = new Map((this.result?.[0] ?? []).map((node) => [node.id, node]));
    return this.dropped.filter(({ id, prop, line }) => this.nodeLines.get(id) === line && seenIds.has(id) && !hasOwn(seenIds.get(id)!.props ?? {}, prop));
  }

  /** 1.5: the nodes that hang from two slots or from none. The line of whoever carries them is requested. `request`
   * does not include it: it is fixed in the vectors. */
  slotsRequest(diagnostics: Diagnostic[]): string {
    if (!extended(this.compat)) return '';
    const nodes = [...this.materialize(this.nodes).values()];
    const attached = new Set(nodes.flatMap(childrenOf));
    const goodLocations = locations(this.result?.[0] ?? []);
    const strays = diagnostics.filter((d) => d.line === null && d.id !== null && d.message === notAttached(d.id)).map((d) => d.id!);
    const orphans = strays.filter((id) => !attached.has(id));
    const requested = [
      ...new Set(diagnostics.filter((d) => d.line === null && d.id !== null && d.message === inTwoSlots(d.id)).flatMap(({ id }) =>
        nodes.filter((node) => childrenOf(node).includes(id!) && goodLocations.get(id!)?.parent !== node.id)
          .map((node) => `- ${id} is already in another place of the screen: write the line of ${node.id} without ${id} in its > list.`))),
      ...(orphans.length ? orphans : strays).map((id) => `- ${id} is not in any > list that starts at root: write the line of the node that `
        + `contains it, with ${id} in its > list.`)];
    return requested.length ? 'Some nodes are not in their place. Return only these lines, complete and with the same IDs. '
      + `The rest of the screen is kept: do not write it again.\n${requested.join('\n')}` : '';
  }

  /** 1.5: the child list of an already valid node, as the fix leaves it. It drops none of those already seen. */
  private fixedLists(fix: FixedLine[], pendingLines: Map<string, RetryLine>, publishedNodes: Map<string, UINode>,
    parents: Map<string, { parent: string }>): Map<string, string[]> {
    const output = new Map<string, string[]>();
    const writtenProps = new Set(fix.map((l) => l.id));
    for (const { id, raw } of fix) {
      const node = this.nodes.get(id);
      if (!node || pendingLines.has(id) || output.has(id)) continue;
      let line: Line;
      try {
        line = readLine(this.withComponent(raw));
      } catch (error) {
        if (error instanceof LineError) continue;
        throw error;
      }
      if (line.type !== 'alta' || !this.table.get(node.component)?.children) continue;
      const previousOnes = childrenOf(node);
      const mentioned = unique([...line.children, ...fix.filter((l) => l.parent === id).map((l) => l.id)]);
      const owner = (h: string) => parents.get(h)?.parent === id;
      const accepts = (h: string) => h !== id && h !== 'root' && (owner(h) || (!publishedNodes.has(h) && (this.nodes.has(h) || writtenProps.has(h))));
      const children = mentioned.filter(accepts);
      const firm = previousOnes.filter(owner);
      const list = firm.every((h) => children.includes(h)) ? children : [...firm, ...children.filter((h) => !firm.includes(h))];
      if (!pyEq(list, previousOnes)) output.set(id, list);
    }
    return output;
  }

  /** The lines the model sends after `request`, only once. */
  retry(text: string): [UINode[], Diagnostic[]] {
    if (this.retried) throw new Error('Sólo se pide una vez.');
    this.retried = true;
    this.tree = null;
    this.journal = null;
    if (this.compat !== '1.0') return this.retryPatch(text);
    if (this.indented) {
      this.nodes = new Map();
      this.nodeLines.clear();
      this.repairs = [];
      this.rejected_children = new Set();
      this.root_rejected = false;
      this.first = null;
      this.n = 0;
    }
    this.startIndent();
    this.alias = new Alias();                  // the retry resends the whole block
    this.diagnostics = [];
    for (const line of splitlines(text)) this.line(line);
    return this.final();
  }

  /** The children of a rejected line: those that were read or, if it was not read, the known ones at the end of its text. */
  private rejectedChildren(): Map<string, { children: string[]; read: boolean }> {
    const knownIds = new Set([...this.nodes.keys(), ...[...this.rejections.values()].map((r) => r.id)]);
    const output = new Map<string, { children: string[]; read: boolean }>();
    for (const { id, children, source } of this.rejections.values()) {
      const prior = output.get(id);
      if (prior?.read || (prior?.children.length && !children?.length)) continue;
      output.set(id, { children: children ?? childrenFromText(source).filter((h) => h !== id && knownIds.has(h)), read: children !== null });
    }
    return output;
  }

  private rejectedLines(diagnostics: Diagnostic[]): RetryLine[] {
    const nodes = new Map(this.nodes);
    for (const [id, { children }] of this.rejectedChildren()) {
      if (!nodes.has(id)) nodes.set(id, { id, component: '', children });
    }
    const places = locations(this.materialize(nodes).values());
    return diagnostics.flatMap((error): RetryLine[] => {
      const rejection = error.line === null ? undefined : this.rejections.get(error.line);
      const id = rejection?.id ?? error.id;
      if (!id || this.nodes.has(id) || (!rejection && !places.has(id))) return [];
      return [{ line: error.line, id, source: rejection?.source, error: error.message,
        parent: null, position: null, ...places.get(id) }];
    });
  }

  private retryPatch(text: string): [UINode[], Diagnostic[]] {
    const [publishedBefore, originals] = this.result ?? this.close();
    const pendingLines = new Map(this.rejectedLines(originals).map((line) => [line.id, line]));
    const publishedNodes = new Map(publishedBefore.map((node) => [node.id, node]));
    const publishedParents = locations(publishedNodes.values());
    const rejected = this.rejectedChildren();
    const fix = fixedLines(joinLines(text, this.catalog, this.table).lines);
    const recovered = new Map<string, UINode>();
    const errors = new Map<string, Diagnostic>();
    // Tree-dependent repairs may modify props. They work on a copy of the creation.
    this.nodes = deepCopy(this.nodes);
    for (const [id, si] of this.conditions) {
      const node = this.nodes.get(id);
      if (node?.props) node.props.si = si;
    }
    // An already published node does not change parent because of the retry.
    const canHold = (id: string, child: string) => child !== id && (publishedParents.get(child)?.parent ?? id) === id
      && !(child === 'root');
    const read = (id: string, raw: string): void => {
      const line = readLine(this.withComponent(raw));
      if (line.type !== 'alta') throw new LineError('Un reintento lleva la línea entera del nodo.', id);
      const original = rejected.get(id);
      const writtenIds = line.children.filter((h) => canHold(id, h));
      const previousOnes = (original?.children ?? []).filter((h) => canHold(id, h));
      const wins = original?.read || !writtenIds.length;
      const options = [wins ? fixedChildren(previousOnes, writtenIds) : writtenIds];
      if (previousOnes.length) options.push(writtenIds);   // the original list could be exactly the error
      const list = [...this.implicit].find(([, children]) => children.includes(id));
      const titulo = recovered.has(id) ? null : this.titleAbove(line, list?.[0] ?? null, this.at_margin.has(id));
      let failure: LineError | null = null;
      for (const children of options) {
        const notes: string[] = [];
        const texts: StrayText[] = [];
        try {
          const node = nodeFromLine({ ...line, children, operator: children.length ? '>' : null }, this.catalog, this.table,
            { repairs: notes, tolerate: this.tolerant, notifyProps: partials(this.compat), ifInSchema: !partials(this.compat), texts });
          this.strayTexts.set(id, texts);
          for (const note of notes) if (!this.repairs.includes(note)) this.repairs.push(note);
          recovered.set(id, node);
          this.nodes.set(id, node);
          if (titulo && list) {
            this.nodes.set(titulo.id, titulo);
            this.titles.set(id, titulo.id);
            this.nodeLines.set(titulo.id, pendingLines.get(id)?.line ?? Infinity);
            list[1].splice(list[1].indexOf(id), 0, titulo.id);
            if (this.at_margin.has(id)) this.at_margin.add(titulo.id);
            this.repairs.push(`${id}: ${node.component} no lleva título; `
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
    const lists = extended(this.compat) && originals.some((error) => error.line === null)
      ? this.fixedLists(fix, pendingLines, publishedNodes, publishedParents) : new Map<string, string[]>();
    for (const [id, children] of lists) {
      const { children: _, ...node } = this.nodes.get(id)!;
      this.nodes.set(id, children.length ? withChildren(node, children) : node);
    }
    // 1.5: a repeated id the fix does not write again was the same piece: the first one stays.
    const dropped = [...this.repeats].filter((id) => pendingLines.has(id) && !recovered.has(id) && !errors.has(id));
    for (const id of dropped) {
      for (const [parent, children] of this.implicit) if (children.includes(id)) this.implicit.set(parent, children.filter((h) => h !== id));
      this.at_margin.delete(id);
      this.repairs.push(`${id}: la corrección no lo escribe; queda la primera línea de ${id.replace(/_\d+$/, '')}.`);
    }
    if (!recovered.size && !lists.size && !dropped.length) {
      return [publishedBefore, originals.map((error) => errors.get(error.id ?? '') ?? error)];
    }
    // Nodes added by the fix are valid if they hang from a fixed line, by its list or by indent.
    const added = new Map(fix.filter(({ id }) => !this.nodes.has(id) && !pendingLines.has(id) && id !== 'root').map((l) => [l.id, l]));
    for (let following = true; following;) {
      following = false;
      const named = new Set([...[...recovered.values()].flatMap(childrenOf), ...[...lists.values()].flat()]);
      for (const [id, { raw, parent }] of added) {
        const isAttached = parent !== null && recovered.has(parent);
        if (!named.has(id) && !isAttached) continue;
        added.delete(id);
        following = true;
        try {
          read(id, raw);
          if (!named.has(id)) this.attach(parent, id, false);
        } catch (error) {
          if (!(error instanceof LineError)) throw error;
          this.diagnostics.push(diag(null, id, error.reason));
        }
        break;
      }
    }
    for (const id of added.keys()) this.repairs.push(`${id}: no se pidió en el reintento ni cuelga de una línea corregida; se ignora.`);
    for (const id of recovered.keys()) this.evictChildren(id);
    // Each fixed line and whoever receives it must remain valid together.
    for (const node of this.materialize(this.nodes).values()) {
      const failures = this.catalog.erroresDelNodo(node, !partials(this.compat));
      if (!failures.length) continue;
      const culprits = recovered.has(node.id) ? [node.id] : childrenOf(node).filter((h) => recovered.has(h));
      for (const id of culprits) {
        recovered.delete(id);
        this.nodes.delete(id);
        errors.set(id, diag(pendingLines.get(id)?.line ?? null, id, failures.slice(0, 3).join('; ')));
      }
    }
    if (!recovered.size && !lists.size && !dropped.length) {
      return [publishedBefore, originals.map((error) => errors.get(error.id ?? '') ?? error)];
    }
    const order = (id: string) => pendingLines.get(id)?.line ?? this.nodeLines.get(id) ?? Infinity;
    this.nodes = new Map([...this.nodes].map(([id, node], i) => ({ id, node, line: order(id), i }))
      .sort((a, b) => (a.line === b.line ? a.i - b.i : a.line - b.line)).map(({ id, node }) => [id, node]));
    const firstLine = this.rejections.get(1)?.id;
    if (this.first === '' && !publishedNodes.size && firstLine && recovered.has(firstLine)) this.first = firstLine;
    this.diagnostics = this.diagnostics.flatMap((error) => {
      const id = this.rejections.get(error.line ?? 0)?.id ?? error.id ?? '';
      return recovered.has(id) || dropped.includes(id) ? [] : [errors.get(id) ?? error];
    });
    const [nodes, diagnostics] = this.final();
    const newParents = locations(nodes);
    if (nodes.filter((node) => publishedNodes.has(node.id)).length !== publishedNodes.size ||
      [...publishedParents].some(([id, slot]) => newParents.get(id)?.parent !== slot.parent)) {
      return [publishedBefore, [...originals, diag(null, null, 'El reintento cambiaría el padre de un nodo ya publicado.')]];
    }
    // An already published node only changes by its new children or by a tree repair (the filter of a recovered table).
    const stable = nodes.map((node) => (pyEq(publishedNodes.get(node.id) ?? null, node) ? publishedNodes.get(node.id)! : node));
    return [stable, diagnostics];
  }
}

/** 1.5: what is requested for the removed values. The screen is already shown without them. */
export function valuesRequest(dropped: Array<RemovedValue & { line: number; source: string }>): string {
  return patchRequest(dropped.map(({ id, line, source, error }) => ({ id, line, source, error, parent: null, position: null })))
    .replaceAll(' (parent: none):', ':');
}

/** The nodes in `ids` with the props the fix brings; what cannot be read or is still invalid stays as it was. */
export function fixedValues(nodes: Map<string, UINode>, ids: string[], reply: string, catalog: CatalogCore,
  compat: ReaderCompatibility): [Map<string, UINode>, string[]] {
  const output = new Map<string, UINode>();
  const notes: string[] = [];
  const { lines } = joinLines(reply, catalog, cards(catalog), true, (id) => nodes.has(id));
  for (const { id, raw } of fixedLines(lines)) {
    const before = nodes.get(id);
    if (!before || !ids.includes(id) || output.has(id)) continue;
    const [change] = applyChangeBlock(nodes, strip(raw), catalog, compat, true);
    const fresh = change?.nodes.get(id);
    if (!change || !fresh || fresh.component !== before.component) continue;
    notes.push(...change.notices);
    const { props: _, ...rest } = before;
    const node: UINode = fresh.props ? { ...rest, props: fresh.props } : rest;
    if (!pyEq(before, node)) output.set(id, node);
  }
  return [output, notes];
}

/** A rejected change keeps its accepted lines and only replaces those flagged by the reader. */
export function changeRetry(nodes: Map<string, UINode>, text: string, diagnostics: Diagnostic[], catalog: CatalogCore,
  compat: ReaderCompatibility) {
  const table = cards(catalog);
  const isKnown = (id: string) => nodes.has(id);
  const join = (x: string) => {
    const { lines } = joinLines(x, catalog, table, true, partials(compat) ? isKnown : undefined);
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
      if (line.type !== 'alta') continue;
      writtenChildren.set(line.ident, line.children);
      structure.set(line.ident, { id: line.ident, component: line.component!, children: line.children });
    } catch (error) {
      if (!(error instanceof LineError)) throw error;
      // An unreadable line keeps, in the request, the slot of the children named at its end.
      const children = childrenFromText(raw);
      if (id && children.length) structure.set(id, { id, component: '', children });
    }
  }
  const places = locations([...writtenChildren.keys()].map((id) => structure.get(id)!).concat([...structure.values()]));
  const diagnosed = new Set(diagnostics.filter((error) => error.line !== null).map((error) => error.id));
  const idsByLine = new Map(diagnostics.filter((error) => error.line !== null && error.id).map((error) => [error.line!, error.id!]));
  const pendingLines = diagnostics.flatMap((error): RetryLine[] => {
    const source = error.line === null ? '' : strip(lines[error.line - 1] ?? '');
    const originalId = error.id ?? (error.line !== null && /^[\[\]{}",]/.test(source) ? idsByLine.get(error.line - 1) : undefined);
    if (!originalId) return [];
    if (error.line !== null) idsByLine.set(error.line, originalId);
    const child = error.line === null ? childrenOf(structure.get(originalId))
      .find((id) => error.message === missingChildInChange(originalId, id)) : undefined;
    if (child && diagnosed.has(child)) return [];
    const id = child ?? originalId;
    const line = error.line ?? positions.get(id) ?? null;
    const place = places.get(id);
    if (line === null && (!place || nodes.has(id))) return [];
    return [{ line, id, source: line === null ? undefined : strip(lines[line - 1] ?? ''), error: error.message,
      parent: null, position: null, ...place }];
  });
  return {
    request: patchRequest(pendingLines),
    complete(reply: string): string {
      // A block of whole lines fixed with partial lines.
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
      const accepted = new Map<string, number>();   // id → its line in `completeLines`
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
        // In 1.3, `applyChangeBlock` puts new nodes hanging from a component without children after it.
        const acceptsChildren = table.get(parsed.component ?? '')?.children !== false || (tolerant(compat) && children.every((h) => !nodes.has(h)));
        return strip(raw.slice(0, cut)) + (children.length && acceptsChildren ? ' > ' + children.join(',') : '');
      };
      const byIndent = (id: string) => fix.filter((l) => l.parent === id && isNew(l.id)).map((l) => l.id);
      for (const { id, raw } of fix) {
        const slots = byId.get(id);
        if (!slots?.length) continue;
        const [target, ...fragments] = slots;
        const parsed = read(raw);
        if (!parsed || (parsed.type === 'baja' && !target.source?.startsWith('-'))) continue;
        let fixedLine = strip(raw);
        if (parsed.type === 'alta') {
          const writtenIds = unique([...parsed.children, ...byIndent(id)]);
          const originals = writtenChildren.get(id);
          // The list that was read correctly rules: the fix can only reorder it or add new nodes. If the line was not
          // read, the fix's list rules.
          const children = originals ? fixedChildren(originals, writtenIds.filter((h) => originals.includes(h) || isNew(h)))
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
      // The parent line the request asks to rewrite to hang a stray node: only its child list counts.
      // Also the one that hung from a line that, once fixed, cannot carry it.
      const attached = new Set(completeLines.flatMap((raw) => read(raw)?.children ?? []));
      const strays = new Set([...pendingLines.map((l) => l.id), ...positions.keys()].filter((id) => !nodes.has(id)
        && (!attached.has(id) || completeLines.some((raw) => {
          const parent = read(raw);
          return parent?.children.includes(id) && table.get(parent.component ?? '')?.children === false;
        }))));
      for (const { id, raw } of fix) {
        if (requested.has(id) || isNew(id) || accepted.has(id)) continue;
        const parsed = read(raw);
        if (parsed?.type !== 'alta') continue;
        const writtenIds = unique([...parsed.children, ...fix.filter((l) => l.parent === id).map((l) => l.id)]);
        if (!writtenIds.some((h) => strays.has(h))) continue;
        const k = positions.has(id) ? positions.get(id)! - 1 : -1;
        const current = k >= 0 ? completeLines[k] : toFlatLang([nodes.get(id)!], table);
        const line = read(current);
        if (line?.type !== 'alta') continue;
        const children = fixedChildren(line.children, writtenIds.filter((h) => line.children.includes(h) || strays.has(h) || isNew(h)));
        accepted.set(id, k >= 0 ? k : completeLines.push('') - 1);
        completeLines[accepted.get(id)!] = withList(current, line, children);
      }
      // The new nodes hanging from an accepted line.
      for (let following = true; following;) {
        following = false;
        const named = new Set([...accepted.values()].flatMap((k) => read(completeLines[k])?.children ?? []));
        for (const { id, raw } of fix) {
          if (!named.has(id) || accepted.has(id) || !isNew(id) || requested.has(id)) continue;
          const parsed = read(raw);
          const children = unique([...(parsed?.children ?? []), ...byIndent(id)]).filter(isNew);
          accepted.set(id, completeLines.push(parsed?.type === 'alta' ? withList(raw, parsed, children) : strip(raw)) - 1);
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

/** The spaces at the start of the line; a tab counts as two. */
export function indent(line: string): number {
  const blankLines = line.slice(0, line.length - lstrip(line, ' \t').length);
  return blankLines.length + (blankLines.match(/\t/g)?.length ?? 0);
}

/** `lectura_de_cambio`: `plano`, `pantalla` (the whole screen from root with indent) or `ambiguo`. */
export function changeReading(lines: Iterable<string>, catalog: CatalogCore, compat: ReaderCompatibility, nodes?: Map<string, UINode>):
  { type: 'plano' } | { type: 'pantalla'; rota?: boolean } | { type: 'ambiguo'; line: number; id: string | null } {
  const table = compat !== '1.0' ? cards(catalog) : null;
  const rows: Array<{ level: number; parsed: Line | null; line: number; id: string | null }> = [];
  let line = 0;
  const isKnown = partials(compat) && nodes ? (id: string) => nodes.has(id) : undefined;
  const joinedLines = table ? joinLines([...lines].join('\n'), catalog, table, true, isKnown).lines : [...lines];
  // With partial lines the indent only says whom a new piece hangs from, except in a screen written from root.
  if (isKnown && !/^\s*root\s+[A-Z]/.test(joinedLines[0] ?? '') && hasPartials(joinedLines, isKnown, catalog)) return { type: 'plano' };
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
      if (table && looksLikeProse(rawLine, table)) continue;
      parsed = null;
      id = exc.ident;
    }
    rows.push({ level: indent(rawLine), parsed, line, id });
  }
  if (!rows.length) return { type: 'plano' };
  const base = rows[0].level;
  if (!rows.some(({ level }) => level > base)) return { type: 'plano' };
  const firstLine = rows[0].parsed;
  if (firstLine !== null && firstLine.type === 'alta' && firstLine.ident === 'root'
    && rows.every(({ parsed }) => parsed !== null && parsed.type === 'alta' && !parsed.operator)) {
    return { type: 'pantalla' };
  }
  // The whole screen with some unreadable line: still a screen, and the fix asks only for those lines.
  if (compat !== '1.0' && rows[0].id === 'root' && rows.filter(({ level }) => level === base).length === 1
    && rows.every(({ parsed }) => parsed === null || (parsed.type === 'alta' && !parsed.operator))) {
    return { type: 'pantalla', rota: true };
  }
  const stack: Array<[number, Line | null]> = [];
  for (const row of rows) {
    const { parsed } = row;
    const s = Math.max(0, row.level - base);
    while (stack.length && stack[stack.length - 1][0] >= s) stack.pop();
    if (stack.length && s) {
      const parent = stack[stack.length - 1][1];
      if (parent === null || parsed === null || !parent.children.includes(parsed.ident)) {
        return { type: 'ambiguo', line: row.line, id: row.id };
      }
    }
    stack.push([s, parsed]);
  }
  return { type: 'plano' };
}

/** Implicit closing of a half line: the quoted text still open, and the brackets and braces. */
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

/** The id of the root under another name in a creation without `root`, or null. */
export function renamedRoot(nodes: Map<string, UINode>, catalog: CatalogCore, first: string,
  exclude: Set<string> = new Set()): string | null {
  if (!first || first === 'root' || !nodes.has(first) || exclude.has(first)) return null;
  if ([...nodes.values()].some((n) => childrenOf(n).includes(first))) return null;
  const component = nodes.get(first)!.component;
  const isContainer = WITH_CHILDREN.has(component) || truthy((catalog.propios[component] ?? {}).children);
  return isContainer ? first : null;
}

/** The vertical `root` Stack that wraps the top-level nodes, or null and the diagnostic for the model. */
export function wrappingRoot(nodes: Map<string, UINode>, catalog: CatalogCore,
  exclude: Set<string> = new Set()): [UINode | null, string] {
  const children = new Set<string>();
  for (const node of nodes.values()) for (const h of childrenOf(node)) children.add(h);
  const firsts = [...nodes.keys()].filter((i) => !children.has(i) && !exclude.has(i) && i !== 'root');
  if (!firsts.length) return [null, 'Falta root.'];
  if (nodes.size >= catalog.max_nodos) {
    return [null, `Falta root, y no cabe uno nuevo: la pantalla ya tiene ${catalog.max_nodos} nodos (el máximo).`];
  }
  const root: UINode = { id: 'root', component: 'Stack', props: { direction: 'vertical' }, children: firsts };
  return catalog.erroresDelNodo(root).length ? [null, 'Falta root.'] : [root, ''];
}

/** `translate`: a whole creation at once. */
export function translate(text: string, catalog: CatalogCore): [UINode[], Diagnostic[], string[]] {
  const stream = new Flow(catalog);
  stream.feed(text.endsWith('\n') ? text : text + '\n');
  const [nodes, diagnostics] = stream.close();
  return [nodes, diagnostics, stream.repairs];
}

// -- atomic changes -----------------------------------------------------------------------------------------------
export interface Change {
  nodes: Map<string, UINode>;                    // the resulting screen
  updated: UINode[];                        // the nodes that go in the `patch`
  removed: string[];
  notices: string[];
}

function parentsOf(nodes: Map<string, UINode>): Map<string, string[]> {
  const parents = new Map<string, string[]>();
  for (const [ident, node] of nodes) {
    for (const child of childrenOf(node)) {
      if (!parents.has(child)) parents.set(child, []);
      parents.get(child)!.push(ident);
    }
  }
  return parents;
}

/** The ids that get drawn: those hanging from `root`, and `root`. */
function reachable(nodes: Map<string, UINode>, from = 'root'): Set<string> {
  const seenIds = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const ident = stack.pop()!;
    if (seenIds.has(ident) || !nodes.has(ident)) continue;
    seenIds.add(ident);
    stack.push(...childrenOf(nodes.get(ident)));
  }
  return seenIds;
}

function count(xs: string[], x: string): number {
  return xs.filter((y) => y === x).length;
}

function unique<T>(xs: Iterable<T>): T[] {
  return [...new Set(xs)];
}

/** `un_solo_padre`: a change does not leave a node in two slots. Changes `nodes`; returns what moved and failures. */
export function singleParent(before: Map<string, UINode>, nodes: Map<string, UINode>,
  writtenIdsIt: Iterable<string>): [Array<[string, string, string]>, Array<[string, string]>] {
  const writtenIds = new Set(writtenIdsIt);
  const rendered = reachable(nodes);
  const moved: Array<[string, string, string]> = [];
  const failures: Array<[string, string]> = [];
  const visible = new Map([...nodes].filter(([i]) => rendered.has(i)));
  for (const [child, all] of parentsOf(visible)) {
    const added = all.filter((p) => writtenIds.has(p));
    if (added.every((p) => count(added, p) <= count(childrenOf(before.get(p)), child))) continue;  // none of them is new to it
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
      const seenIds = new Set<string>();
      const stack = [...childrenOf(nodes.get(ident))];
      while (stack.length && !seenIds.has(ident)) {
        const other = stack.pop()!;
        if (!seenIds.has(other) && nodes.has(other)) {
          seenIds.add(other);
          stack.push(...childrenOf(nodes.get(other)));
        }
      }
      if (seenIds.has(ident)) {
        failures.push([ident, `${ident} queda dentro de sí mismo: un nodo no puede colgar de uno de los que lleva dentro.`]);
        break;                                   // the others in the same cycle would say the same
      }
    }
  }
  return [moved, failures];
}

/** `aplicar_cambio`: a block of changes; a line with only an id is tolerated if ignoring it equals removing it. */
export function applyChangeBlock(nodes: Map<string, UINode>, text: string, givenCatalog: CatalogCore,
  compat: ReaderCompatibility, repeated = false): [Change | null, Diagnostic[]] {
  const catalog = givenCatalog.paraCondiciones(extended(compat));
  if (partials(compat)) {
    const isKnown = (id: string) => nodes.has(id);
    const { lines: joinedLines, notes } = joinLines(text, catalog, cards(catalog), true, isKnown);
    const lines = extended(compat) ? quoteNumbers(joinedLines, isKnown) : joinedLines;
    if (!hasPartials(lines, isKnown, catalog)) {
      const result = applyJoinedChange(lines, nodes, catalog, compat);
      result[0]?.notices.unshift(...notes);
      if (result[0] !== null || !hasPartials(lines, isKnown, catalog, true)) return result;
    }
    return applyPartials(lines, notes, nodes, catalog, compat, repeated);
  }
  if (compat !== '1.0') {
    const { lines, notes } = joinLines(text, catalog, cards(catalog), true);
    const result = applyJoinedChange(lines, nodes, catalog, compat);
    result[0]?.notices.unshift(...notes);
    return result;
  }
  return applyJoinedChange(splitlines(text), nodes, catalog, compat);
}

/** A change with partial lines: resolved into whole lines and run through the usual reading. */
function applyPartials(lines: string[], notes: string[], nodes: Map<string, UINode>, catalog: CatalogCore,
  compat: ReaderCompatibility, repeated: boolean): [Change | null, Diagnostic[]] {
  const { text, ids, lineOf, notices, diagnostics } = resolvePartials(lines, nodes, catalog, cards(catalog), repeated,
    extended(compat));
  const [change, others] = applyChangeBlockInternal(text, nodes, catalog, compat);
  const owned = others.map(({ line, id, message }): Diagnostic => {
    const ident = id ?? (line === null ? null : ids[line - 1]);
    return { line: (ident !== null ? lineOf.get(ident) : undefined) ?? null, id: ident, message };
  });
  if (diagnostics.length) {
    // What cannot be read on its own is requested at once. The rest may follow from the missing lines.
    const badOnes = new Set(diagnostics.map((d) => d.line));
    const propios = owned.filter((d, i) => others[i].line !== null && !badOnes.has(d.line));
    return [null, [...diagnostics, ...propios].sort((a, b) => (a.line ?? 0) - (b.line ?? 0))];
  }
  if (change === null) return [null, owned];
  change.notices.unshift(...notes, ...notices);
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
    if (without[0] !== null && asRemoval[0] !== null && pyEq(without[0].nodes, asRemoval[0].nodes)) {
      without[0].notices.unshift(`${ident}: una línea con sólo el id; da lo mismo ignorarla que borrarlo, y se ignora.`);
      return without;
    }
  }
  return applyChangeBlockInternal(lines.join('\n'), nodes, catalog, compat);
}

/** 1.3 reading: a line that says nothing about its children does not remove them. It keeps the ones it had, except
 * those the same change removes or puts elsewhere. To empty a container, the line ends in `>` or they are removed with
 * `-id`. */
function keepChildren(nodes: Map<string, UINode>, writtenIds: Map<string, UINode>, withoutList: Set<string>, removals: Set<string>,
  table: Map<string, ComponentCard>, notices: string[]): void {
  const placed = new Set([...writtenIds.values()].flatMap(childrenOf));
  for (const ident of withoutList) {
    const node = writtenIds.get(ident);
    if (node === undefined || table.get(node.component)?.children === false) continue;
    const remaining = childrenOf(nodes.get(ident)).filter((h) => !placed.has(h) && !removals.has(h));
    if (!remaining.length) continue;
    writtenIds.set(ident, withChildren(node, remaining));
    notices.push(`${ident}: la línea no trae sus hijos; se quedan ${remaining.join(', ')}.`);
  }
}

/** 1.5: a new piece that hangs from nothing goes right after its siblings of the same component, if all of them hang
 * from one parent that this change does not rewrite and that accepts it. Otherwise it stays unplaced and is asked for. */
function placeBySiblings(nodes: Map<string, UINode>, added: Map<string, UINode>, writtenIds: Map<string, UINode>,
  touched: Set<string>, notices: string[], catalog: CatalogCore): void {
  let reached = reachable(added);
  const parentOf = new Map<string, string>();
  for (const node of added.values()) for (const h of childrenOf(node)) parentOf.set(h, node.id);
  for (const [ident, node] of writtenIds) {
    if (nodes.has(ident) || reached.has(ident) || parentOf.has(ident) || !added.has(ident)) continue;
    const siblings = [...nodes.keys()].filter((id) => reached.has(id) && added.get(id)?.component === node.component);
    const parents = new Set(siblings.map((id) => parentOf.get(id)));
    const parentId = parents.size === 1 ? [...parents][0] : undefined;
    if (parentId === undefined || writtenIds.has(parentId) || reachable(added, ident).has(parentId)) continue;
    const list = [...childrenOf(added.get(parentId))];
    const after = list.filter((h) => siblings.includes(h)).pop()!;
    list.splice(list.indexOf(after) + 1, 0, ident);
    const parent = withChildren(added.get(parentId), list);
    if (catalog.erroresDelNodo(parent).length) continue;
    added.set(parentId, parent);
    touched.add(parentId);
    parentOf.set(ident, parentId);
    notices.push(`${ident} va después de ${after} (no decía su sitio).`);
    reached = reachable(added);
  }
}

function applyChangeBlockInternal(text: string, nodes: Map<string, UINode>, catalog: CatalogCore,
  compat: ReaderCompatibility): [Change | null, Diagnostic[]] {
  const table = cards(catalog);
  const diagnostics: Diagnostic[] = [];
  const notices: string[] = [];
  const latest = new Map<string, [number, UINode | null]>();   // id → (line, node; null if the last was a removal)
  const alias = new Alias(nodes.keys());
  const withoutList = new Set<string>();           // 1.3: creation lines that say nothing about their children
  const textsOf = new Map<string, StrayText[]>();   // 1.3: the texts of extra props, to draw them inside
  const trailing = new Map<string, string[]>();   // 1.3: childless node → new ones hung from it, which go after it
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
      line = readLine(lineText, extended(compat));
      for (const note of alias.check(line)) {
        if (!notices.includes(`${note}: los ids van en a-z, 0-9 y _.`)) notices.push(`${note}: los ids van en a-z, 0-9 y _.`);
      }
      if (line.type === 'cambio') {
        throw new LineError('Un cambio es la línea entera del nodo («id Comp …», con todos sus hijos tras >), '
          + 'sin ~ ni +>.', line.ident);
      }
      withoutList.delete(line.ident);
      trailing.delete(line.ident);
      if (tolerant(compat) && line.type === 'alta') {
        if (!line.operator && !line.empty_list) withoutList.add(line.ident);
        if (line.operator === '>' && table.get(line.component ?? '')?.children === false && line.children.every((h) => !nodes.has(h))) {
          trailing.set(line.ident, line.children);
          line = { ...line, operator: null, children: [] };
        }
      }
      const texts: StrayText[] = [];
      node = line.type === 'baja' ? null : nodeFromLine(line, catalog, table, { notices, tolerate: tolerant(compat), notifyProps: partials(compat), ifInSchema: !partials(compat), texts });
      textsOf.set(line.ident, texts);
    } catch (exc) {
      if (!(exc instanceof LineError)) throw exc;
      if (compat !== '1.0' && looksLikeProse(lineText, table)) {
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
  if (withoutList.size) keepChildren(nodes, writtenIds, withoutList, new Set(removals.map(([, i]) => i)), table, notices);
  for (const [ident, texts] of textsOf) {
    for (const text of texts) {
      const node = writtenIds.get(ident);
      if (node === undefined) break;
      // If the piece already carried that text inside, it is changed in place.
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
  // Parents whose new line leaves out a child that was not moved to another node written in the block.
  const finals = [...writtenIds.keys()].filter((p) => childrenOf(nodes.get(p)).some((h) => !attached.has(h)));
  for (const [k, ident] of removals) {
    const parent = finals.find((p) => childrenOf(writtenIds.get(p)).includes(ident));
    if (ident === 'root') {
      diagnostics.push(diag(k, 'root', 'root no se borra.'));
    } else if (!nodes.has(ident)) {
      // Removing what does not exist does nothing (it stays in the notices).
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
    // `titulo Text "…" > nota`: a component without children cannot carry it; the new piece goes right after it.
    const parent = [...added.values()].find((n) => childrenOf(n).includes(ident));
    const attachedChildren = new Set([...added.values()].flatMap(childrenOf));
    const owned = children.filter((h) => writtenIds.has(h) && !attachedChildren.has(h));
    if (!parent || !owned.length) continue;      // no slot: the diagnostic that it hangs from nobody remains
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
  // Only in a block that reads whole: a rejected line could be the parent's.
  if (extended(compat) && !diagnostics.length) placeBySiblings(nodes, added, writtenIds, touched, notices, catalog);
  const reached = reachable(added);
  for (const ident of [...added.keys()]) {
    if (reached.has(ident)) continue;
    if (writtenIds.has(ident) && !nodes.has(ident)) {
      diagnostics.push(diag(null, ident, `${ident} no cuelga de ningún nodo: ponlo en los hijos de `
        + 'su padre (reescribe la línea del padre)' + (partials(compat) ? ', o di su sitio con after=, before= o in=.' : '.')));
    } else {
      added.delete(ident);                    // no longer hangs from the screen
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
  // 1.5: the change may leave a condition without its field or its option, also on a line it does not touch.
  if (extended(compat)) notices.push(...keepValidIfs(added, true, touched));
  const updated = [...added.keys()].filter((i) => touched.has(i) && !removed.includes(i)).map((i) => added.get(i)!);
  return [{ nodes: added, updated, removed: removed.filter((i) => nodes.has(i)), notices }, []];
}

// -- from screen to text ------------------------------------------------------------------------------------------
function write(v: any): string {
  if (isObj(v) && Object.keys(v).length === 1 && typeof v.$ === 'string') return '$' + v.$;
  if (typeof v === 'string' && /^[A-Za-z_][A-Za-z0-9_-]*$/.test(v) && !['true', 'false', 'null'].includes(v)) return v;
  return dumpsCompact(v);
}

/** `a_lang`: the nodes in PACAI UI Lang (in the given order), leaving out what the engine inherits. */
export function toFlatLang(nodes: UINode[], table: Map<string, ComponentCard>): string {
  const lines: string[] = [];
  for (const node of nodes) {
    const card = table.get(node.component);
    if (card === undefined) throw new Error(`${node.component} no está en el catálogo.`);
    const props: Record<string, any> = { ...(truthy(node.props) ? node.props : {}) };
    for (const prop of Object.keys(card.inherits)) if (pyEq(props[prop] ?? null, { $: card.inherits[prop] })) delete props[prop];
    const parts = [node.id, node.component];
    if (card.positional && typeof props[card.positional] === 'string') {
      parts.push(dumps(props[card.positional], { ensureAscii: false }));
      delete props[card.positional];
    }
    const writtenProps = writtenCondition(props, card);
    for (const k of Object.keys(writtenProps)) parts.push(k + '=' + write(writtenProps[k]));
    const events: Record<string, any> = truthy(node.events) ? node.events! : {};
    for (const k of Object.keys(events)) parts.push('@' + k + '=' + dumpsCompact(events[k]));
    if (truthy(node.children)) parts.push('> ' + node.children!.join(','));
    lines.push(parts.join(' '));
  }
  return lines.join('\n');
}

/** 1.5: the nodes in the order they are seen, from `root` and each container followed by what it holds. Those hanging
 * from nobody go after, in their order. So the last line is the last piece also after moving or inserting. */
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

/** `a_lang_sangria`: the nodes with indent from `root`, without child lists. Without `root`, a vertical Stack wraps
 * them (those hanging from nobody, in their order). */
export function toIndentedLang(nodes: UINode[], table: Map<string, ComponentCard>): string {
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
    output.push('  '.repeat(level) + toFlatLang([withoutChildren], table));
    for (const child of pyIter(truthy(node.children) ? node.children : [])) {
      if (byId.has(child)) put(byId.get(child)!, level + 1);
    }
  };
  put(root, 0);
  return output.join('\n');
}

// -- prompt --------------------------------------------------------------------------------------------------------
/** The signature of each component, grouped in lines of `width` characters. */
function signatures(table: Map<string, ComponentCard>, children: string, width: number): string[] {
  const lines: string[] = [];
  for (const card of table.values()) {
    const text = card.component + (card.positional ? ` "${card.positional}"` : '')
      + (card.summary ? ' ' + card.summary : '') + card.events.map((e) => ' @' + e + '={…}').join('')
      + (card.children ? children : '');
    // Python's `len` counts code points.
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

/** Without this, when asked to change a button, the model does not recognize a form's button and leaves the change
 * half done. */
const FORM_BUTTON = 'The text of a Form is the label of its submit button: it counts as a button of the screen, and to change '
  + 'it you rewrite the line of the Form. ';

/** `prompt_sangria`: the instructions to create a screen with indent, generated from the catalog. */
export function indentPrompt(catalog: CatalogCore, givenTable?: Map<string, ComponentCard>, width = 150, compat: ReaderCompatibility = '1.5'): string {
  const table = givenTable ?? cards(catalog);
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
    + (tolerant(compat) && table.has('Form') ? FORM_BUTTON : '') + 'The id of a field '
    + 'does not repeat the id of a section or of another field: f_email Input "Email" name=email.',
  ];
  const inheritance = new Map<string, [string, string, string[]]>();
  for (const card of table.values()) {
    for (const prop of Object.keys(card.inherits)) {
      const key = card.inherits[prop];
      const k = JSON.stringify([prop, key]);
      if (!inheritance.has(k)) inheritance.set(k, [prop, key, []]);
      inheritance.get(k)![2].push(card.component);
    }
  }
  if (inheritance.size) {
    const pairs = [...inheritance.values()].sort((a, b) => cmpPair(a, b));
    const props = sorted(new Set(pairs.map(([p]) => p)));
    const comps = sorted(new Set(pairs.flatMap(([, , c]) => c)));
    lines.push('Omit ' + props.join(' and ') + ': the engine sets ' + pairs.map(([p, c]) => `${p}=$${c}`).join(', ')
      + ' in ' + comps.join(', ') + '.');
  }
  return [...lines, ...signatures(table, ' (takes children)', width)].join('\n');
}

function cmpPair(a: [string, string, string[]], b: [string, string, string[]]): number {
  return cmpStr(a[0], b[0]) || cmpStr(a[1], b[1]);
}
