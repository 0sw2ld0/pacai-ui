/**
 * Cambios parciales (lectura 1.4): un cambio escribe sólo lo que cambia.
 *
 * Las líneas parciales se resuelven sobre la pantalla y salen como las líneas enteras de los nodos tocados. Así pasan por
 * la misma validación que un cambio de la 1.0. La forma de cada línea está en `spec/ui-lang-1.4.md`.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Diagnostic, ReaderCompatibility, UINode } from '../types.ts';
import type { CatalogCore } from './catalog.ts';
import { deepCopy, dumps, hasKey, isObj, pyEq, setKey, splitWs, strip } from './py.ts';
import { LineError, toFlatLang, readCondition, readLine, looksLikeProse, nodeFromLine, normalizeId, indent } from './ui-lang.ts';
import type { ComponentCard, Line } from './ui-lang.ts';

type IsKnown = (id: string) => boolean;
type Placement = 'after' | 'before' | 'in';
interface Slot { placement: Placement; ref: string }

/** Las reglas que añade la lectura 1.4. */
export const partials = (compat: ReaderCompatibility): boolean => compat !== '1.0' && compat !== '1.2' && compat !== '1.3';
/** Las que añade la 1.5: más condiciones en `si` y menos contexto por cambio. */
export const extended = (compat: ReaderCompatibility): boolean => partials(compat) && compat !== '1.4';

/** Una línea de un cambio. `entera`: la de la 1.0, con su componente. */
export type ChangeLine = { id: string } & (
  | { tipo: 'undo' }
  | { tipo: 'baja' }
  | { tipo: 'fila'; fila: string | null; remove: boolean; rest: string }   // `fila` null: una nueva
  | { tipo: 'nodo'; rest: string }
  | { tipo: 'entera'; raw: string }
);

const UNDO = /^undo[.;]?$/i;
const ROW = /^(-\s*)?~?([^\s["{]+?)\s*\[\s*("(?:[^"\\]|\\.)*"|'[^']*'|[^\]"']+?)\s*\]\s*\.?([^]*)$/;
// Las formas con que un modelo dice que una fila o un nodo se va.
const REMOVE = /^(?:-\s*(?:row)?|null|-?(?:remove|delete)d?(?:\s*=\s*true)?)$/i;
const COMPONENT = /^[A-Z][A-Za-z0-9]*(?=\s|$)/;
const VALORES = /^(?:@?[A-Za-z_][A-Za-z0-9_]*=|"|\$|\+?>)/;
const SLOT = /(^|\s)(after|before|in)=("·*"|[^\s"]+)(?=\s|$)/g;

/** El texto con lo que va entre comillas tapado, del mismo largo. */
function masked(text: string): string {
  return text.replace(/"(?:[^"\\]|\\.)*"/g, (q) => '"' + '·'.repeat(q.length - 2) + '"');
}

function textOf(raw: string): string {
  if (raw.startsWith('"')) {
    try {
      return String(JSON.parse(raw));
    } catch {
      return raw.slice(1, -1);
    }
  }
  return raw.startsWith("'") ? raw.slice(1, -1) : raw;
}

/** Saca `after=`, `before=` e `in=` de una línea. Si hay varios, manda el que dice el sitio exacto. */
function extractSlot(text: string, customProps: Iterable<string>): { texto: string; slot: Slot | null } {
  const customSet = new Set(customProps);
  const matches: Array<{ desde: number; hasta: number; placement: Placement; ref: string }> = [];
  for (const m of masked(text).matchAll(SLOT)) {
    if (customSet.has(m[2])) continue;
    const start = m.index! + m[1].length;
    const end = m.index! + m[0].length;
    matches.push({ desde: start, hasta: end, placement: m[2] as Placement, ref: textOf(text.slice(start + m[2].length + 1, end)) });
  }
  if (!matches.length) return { texto: text, slot: null };
  let clean = '';
  let k = 0;
  for (const { desde: start, hasta: end } of matches) {
    clean += text.slice(k, start);
    k = end;
  }
  const { placement: como, ref } = matches.find((h) => h.placement !== 'in') ?? matches[0];
  return { texto: strip(clean + text.slice(k)), slot: { placement: como, ref } };
}

/** Las props de un componente propio: `after`, `before` e `in` pueden ser una de ellas. */
function customPropsOf(component: string, catalog: CatalogCore): string[] {
  const spec: any = hasKey(catalog.propios, component) ? catalog.propios[component] : null;
  return isObj(spec?.props?.properties) ? Object.keys(spec.props.properties) : [];
}

/** Qué clase de línea es, o null si no se reconoce. No mira si sus valores se leen. */
export function classify(raw: string, isKnown: IsKnown): ChangeLine | null {
  const text = strip(raw);
  if (UNDO.test(text) && !isKnown('undo')) return { tipo: 'undo', id: 'undo' };
  const row = ROW.exec(text);
  if (row) {
    const id = normalizeId(row[2].replace(/\.[A-Za-z_]\w*$/, ''));       // `estado.options[+]`: la prop sobra
    if (id === null) return null;
    const rest = strip(row[4]);
    return { tipo: 'fila', id, fila: row[3] === '+' ? null : textOf(row[3]), rest, remove: row[1] !== undefined || REMOVE.test(rest) };
  }
  if (text.startsWith('-')) {
    const id = normalizeId(strip(text.slice(1)));
    return id === null ? null : { tipo: 'baja', id };
  }
  const written = /^~?([^\s"=>[\]{}]+)(?=\s|$)/.exec(text);
  const id = written && normalizeId(written[1]);
  if (!id) return null;
  const rest = strip(text.slice(written[0].length));
  if (COMPONENT.test(rest)) return { tipo: 'entera', id, raw: text.replace(/^~/, '') };
  if (isKnown(id) && REMOVE.test(rest)) return { tipo: 'baja', id };
  return (isKnown(id) && !rest) || VALORES.test(rest) ? { tipo: 'nodo', id, rest } : null;
}

function withSlot(line: Extract<ChangeLine, { tipo: 'entera' }>, catalog: CatalogCore): { texto: string; slot: Slot | null } {
  return extractSlot(line.raw, customPropsOf(splitWs(line.raw)[1], catalog));
}

/** Una línea que sólo existe en la 1.4: la que no es ni la línea entera de un nodo ni `-id`. */
export function isPartial(raw: string, isKnown: IsKnown, catalog: CatalogCore): boolean {
  const line = classify(raw, isKnown);
  if (line === null) return false;
  if (line.tipo === 'baja') return !strip(raw).startsWith('-');
  if (line.tipo === 'nodo') return line.rest !== '';
  return line.tipo !== 'entera' || withSlot(line, catalog).slot !== null;
}

/** Si el bloque es un cambio parcial. `soloIds`: también si lleva el id de un nodo sin decir qué cambia. */
export function hasPartials(lines: string[], isKnown: IsKnown, catalog: CatalogCore, soloIds = false): boolean {
  return lines.some((raw) => isPartial(raw, isKnown, catalog) || (soloIds && isKnown(strip(raw))));
}

/** Si los valores de una línea parcial se leen, sin mirar el catálogo. */
export function seLee(raw: string, isKnown: IsKnown, catalog: CatalogCore): boolean {
  const line = classify(raw, isKnown);
  if (line === null) return false;
  try {
    if (line.tipo === 'fila' && !line.remove) cells(line.rest);
    if (line.tipo === 'nodo') readLine(`x X ${line.rest}`);
    if (line.tipo === 'entera') readLine(withSlot(line, catalog).texto);
    return true;
  } catch (error) {
    if (error instanceof LineError) return false;
    throw error;
  }
}

const STRAY_NUMBER = /^(\s*)([^\s"=>[\]{}]+)\s+([-+]?\d[\d.,]*%?)\s*$/;

/** 1.5: `total 4345.5` es `total "4345.5"`. Sin comillas se tomaba por prosa y el cambio se perdía sin decirlo. */
export function quoteNumbers(lines: string[], isKnown: IsKnown): string[] {
  return lines.map((raw) => {
    const m = STRAY_NUMBER.exec(raw);
    const id = m && normalizeId(m[2].replace(/^~/, ''));
    return m && id && isKnown(id) ? `${m[1]}${m[2]} "${m[3]}"` : raw;
  });
}

const NUMBER = /^(?:[A-Z]{1,3}(?:\/\.?|\$|\s)\s*)?[^\p{L}]*\d[^\p{L}]*$/u;
/** Un número, o un texto que sólo es una cifra: `4345.5`, `"1,284"`, `"S/ 20"`, `"12 %"`. */
const isNumeric = (x: unknown): boolean => typeof x === 'number' || (typeof x === 'string' && NUMBER.test(x.trim()));

/** 1.5: por qué no se aplica un texto sin clave que parece el valor de la pieza y no su nombre, o null. */
function numberForName(node: UINode, positional: string, line: Line): string | null {
  const before: Record<string, any> = node.props ?? {};
  const fresh: unknown = line.positional;
  const name = before[positional];
  if (!isNumeric(fresh) || typeof name !== 'string' || !name || isNumeric(name)) return null;
  const numbers = Object.keys(before).filter((k) => k !== positional && k !== 'name' && isNumeric(before[k]));
  if (!numbers.length || numbers.some((k) => hasKey(line.props, k))) return null;
  const [k] = numbers;
  const numero = typeof before[k] === 'number' && Number.isFinite(Number(fresh)) ? Number(fresh) : fresh;
  return `«${fresh}» sin clave cambia ${positional}, que ahora es ${dumps(name, { ensureAscii: false })}. Si es un valor, nombra su prop `
    + `(${numbers.join(', ')}): ${node.id} ${k}=${dumps(numero, { ensureAscii: false })}. Si es el texto nuevo: `
    + `${node.id} ${positional}=${dumps(fresh, { ensureAscii: false })}.`;
}

/** Cuántas líneas `undo` abren el bloque. */
export function undoCount(lines: string[], isKnown: IsKnown): number {
  const n = lines.findIndex((raw) => classify(raw, isKnown)?.tipo !== 'undo');
  return n < 0 ? lines.length : n;
}

// -- filas --------------------------------------------------------------------------------------------------------------
interface Rows { prop: string; filas: any[]; columns: Array<{ key: string; label?: string }>; closedColumns: boolean }

const CAMPOS: Record<string, [string, string[]]> = { List: ['items', ['id', 'title', 'subtitle']], Select: ['options', ['value', 'label']] };

function rowsOf(node: UINode): Rows {
  const props: Record<string, any> = node.props ?? {};
  const base = node.component === 'Table' ? 'rows' : CAMPOS[node.component]?.[0];
  const lists = base ? [base] : Object.keys(props).filter((k) => Array.isArray(props[k]) && props[k].length && props[k].every(isObj));
  if (lists.length !== 1) throw new LineError(`${node.component} no tiene filas; cambia sus props.`, node.id);
  const [prop] = lists;
  if (!Array.isArray(props[prop])) {
    throw new LineError(`Las filas de ${node.id} no están escritas en la pantalla: vienen de ${prop}=${dumps(props[prop] ?? null)}.`, node.id);
  }
  const rows: any[] = props[prop];
  const columns = node.component === 'Table' ? (Array.isArray(props.columns) ? props.columns : [])
    : [...new Set([...(CAMPOS[node.component]?.[1] ?? []), ...rows.flatMap((f) => Object.keys(f))])].map((key) => ({ key }));
  return { prop, filas: rows, columns, closedColumns: node.component === 'Table' };
}

const normalized = (x: unknown): string => String(x).trim().toLowerCase();

/** La fila con esa clave: por la primera columna, por las demás y por cualquier valor. Tiene que ser una sola. */
function findRow(id: string, { filas: rows, columns: columnas }: Rows, key: string): any {
  const probes: Array<(row: any) => boolean> = [];
  for (const equals of [(v: unknown) => String(v) === key, (v: unknown) => normalized(v) === normalized(key)]) {
    for (const { key } of columnas) probes.push((f) => hasKey(f, key) && equals(f[key]));
    probes.push((f) => Object.values(f).some(equals));
  }
  for (const probe of probes) {
    const matches = rows.filter(probe);
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      throw new LineError(`${id}["${key}"]: hay ${matches.length} filas así; usa un valor que sólo tenga una.`, id);
    }
  }
  const firstLine = columnas[0]?.key;
  const available = rows.slice(0, 12).map((f) => `"${f[firstLine]}"`).join(', ');
  throw new LineError(`${id}["${key}"]: no hay ninguna fila así` + (available ? ` (hay ${available}${rows.length > 12 ? '…' : ''}).` : '.'), id);
}

/** Los valores de una línea de fila: `col="x" otra=2`, o un objeto JSON. */
function cells(rest: string): { valores: Record<string, any>; texto: Line | null } {
  if (rest.startsWith('{')) {
    try {
      const valores: unknown = JSON.parse(rest);
      if (isObj(valores)) return { valores: valores as Record<string, any>, texto: null };
    } catch { /* sigue como una línea */ }
  }
  const line = readLine(`x Fila ${rest}`);
  if (line.leftover !== null || line.children.length || line.empty_list || Object.keys(line.eventos).length) {
    throw new LineError('Una fila sólo lleva columna="valor".');
  }
  return { valores: line.props, texto: line };
}

/** Una celda conserva el tipo de su columna. */
function asColumnType(value: any, sample: any, writtenKey: string, rest: string): any {
  if (typeof sample === 'string' && (typeof value === 'number' || typeof value === 'boolean')) {
    return new RegExp(`(?:^|\\s)${writtenKey}=(\\S+)`).exec(masked(rest))?.[1] ?? String(value);
  }
  if (typeof sample === 'number' && typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value)) return Number(value);
  return value;
}

// -- el cambio ------------------------------------------------------------------------------------------------------------
export interface Resolved {
  /** Las líneas enteras de los nodos tocados. */
  texto: string;
  /** El id de cada una. */
  ids: string[];
  /** La última línea del bloque que tocó cada nodo. */
  lineOf: Map<string, number>;
  avisos: string[];
  diagnosticos: Diagnostic[];
}

/** Un nodo mientras se resuelve el cambio. `cabeza`: su línea tal como se escribió, sin los hijos. */
interface Piece { nodo: UINode; head: string | null; literal: string | null }

const childrenOf = (node: UINode | undefined): string[] => node?.children ?? [];

/**
 * Resuelve las líneas de un cambio, en orden, sobre una copia de la pantalla. `repetido`: es la corrección; lo que ya estaba
 * como se pide deja de ser un error. `ampliado`: con las reglas de la 1.5.
 */
export function resolvePartials(lines: string[], nodes: Map<string, UINode>, catalog: CatalogCore, tabla: Map<string, ComponentCard>,
  repeated = false, ampliado = false): Resolved {
  const piezas = new Map<string, Piece>([...nodes].map(([id, node]) => [id, { nodo: deepCopy(node), head: null, literal: null }]));
  const created = new Set(lines.flatMap((raw) => {
    const line = classify(raw, (id) => nodes.has(id));
    return line?.tipo === 'entera' ? [line.id] : [];
  }));
  const isKnown: IsKnown = (id) => nodes.has(id) || created.has(id);
  const touched = new Set<string>();
  const lineOf = new Map<string, number>();
  const notices: string[] = [];
  const diagnostics: Diagnostic[] = [];
  const removals = new Map<string, number>();
  const placedAfter = new Map<string, unknown[]>();      // sitio `after=x` → lo que ya se puso ahí, en orden
  const pendingLines: Array<{ n: number; id: string; slot: Slot }> = [];
  const byIndent: Array<{ n: number; id: string; parent: string }> = [];
  const levels: Array<[number, string]> = [];
  const unmoved: Array<{ n: number; id: string; nota: string }> = [];
  let placed = 0;

  const notify = (note: string) => {
    if (!notices.includes(note)) notices.push(note);
  };
  const touch = (id: string, n: number, direct = true) => {
    touched.add(id);
    if (direct || !lineOf.has(id)) lineOf.set(id, n);
  };
  const parentOf = (id: string): UINode | undefined => {
    for (const { nodo: node } of piezas.values()) if (childrenOf(node).includes(id)) return node;
    return undefined;
  };
  const putChildren = (node: UINode, children: string[], n: number, direct = false) => {
    node.children = children;
    piezas.get(node.id)!.literal = null;
    touch(node.id, n, direct);
  };
  const detach = (id: string, n: number, salvo?: string) => {
    for (const { nodo: node } of [...piezas.values()]) {
      if (node.id !== salvo && childrenOf(node).includes(id)) putChildren(node, childrenOf(node).filter((h) => h !== id), n);
    }
  };
  const isInside = (id: string, root: string): boolean => {
    const vistos = new Set<string>();
    const stack = [root];
    while (stack.length) {
      const other = stack.pop()!;
      if (other === id) return true;
      if (vistos.has(other)) continue;
      vistos.add(other);
      stack.push(...childrenOf(piezas.get(other)?.nodo));
    }
    return false;
  };
  /** Dónde va algo detrás de `i`: después de lo que otras líneas ya pusieron detrás de lo mismo. */
  const indexAfter = (key: string, list: unknown[], i: number, fresh: unknown): number => {
    const alreadyPlaced = placedAfter.get(key) ?? [];
    while (i + 1 < list.length && alreadyPlaced.includes(list[i + 1])) i++;
    placedAfter.set(key, [...alreadyPlaced, fresh]);
    return i + 1;
  };

  /** Pone un nodo en su sitio. Devuelve false si todavía no se puede, y null si ya estaba ahí. */
  function place(id: string, { placement: como, ref: written }: Slot, n: number): boolean | null {
    const ref = normalizeId(written);
    if (ref === id) throw new LineError(`${id} no puede ir junto a sí mismo.`, id);
    const target = ref === null ? undefined : piezas.get(ref)?.nodo;
    if (ref === null || target === undefined) {
      if (ref !== null && created.has(ref)) return false;
      throw new LineError(`${written} no está en la pantalla.`, id);
    }
    if (isInside(ref, id)) throw new LineError(`${ref} está dentro de ${id}: un nodo no puede colgar de uno de los que lleva dentro.`, id);
    let parent = como === 'in' ? target : parentOf(ref);
    let junto: 'after' | 'before' | null = como === 'in' ? null : como;
    let first = false;
    if (como === 'in' && tabla.get(target.component)?.children === false) {
      notify(`${id}: ${ref} es un ${target.component} y no lleva hijos; va detrás.`);
      parent = parentOf(ref);
      junto = 'after';
    } else if (como !== 'in' && ref === 'root') {
      notify(`${id}: ${como}=root se lee como ${como === 'after' ? 'el último' : 'el primero'} dentro de root.`);
      parent = target;
      junto = null;
      first = como === 'before';
    }
    if (parent === undefined) {
      if (created.has(ref)) return false;
      throw new LineError(`${ref} no cuelga de ningún nodo.`, id);
    }
    const previous = [...childrenOf(parent)];
    const remaining = previous.filter((h) => h !== id);
    const i = junto === null ? (first ? 0 : remaining.length)
      : junto === 'before' ? remaining.indexOf(ref) : indexAfter(`nodo ${ref}`, remaining, remaining.indexOf(ref), id);
    remaining.splice(i, 0, id);
    if (pyEq(previous, remaining)) return null;
    detach(id, n, parent.id);
    putChildren(parent, remaining, n);
    return true;
  }

  function locate(id: string, slot: Slot, n: number, shift: boolean): void {
    const placement = place(id, slot, n);
    if (placement === false) pendingLines.push({ n, id, slot });
    if (placement !== null) placed++;
    if (placement !== null || !shift) return;
    unmoved.push({ n, id, nota: `${id}: ya está ${slot.placement === 'in' ? 'dentro de' : slot.placement === 'after' ? 'detrás de' : 'delante de'} ${slot.ref}` });
  }

  /** Por qué no vale un nodo, o null. */
  const reason = (node: UINode): string | null => {
    try {
      nodeFromLine(readLine(toFlatLang([node], tabla)), catalog, tabla, { avisos: [] });
      return null;
    } catch (error) {
      if (error instanceof LineError) return error.reason;
      throw error;
    }
  };

  const writtenChildren = (node: UINode, line: Line, n: number) => {
    for (const h of line.children) detach(h, n, node.id);
    putChildren(node, line.operator === '+>' ? [...childrenOf(node).filter((h) => !line.children.includes(h)), ...line.children]
      : [...line.children], n, true);
  };

  function changeNode(id: string, written: string, n: number): void {
    const piece = piezas.get(id);
    if (piece === undefined) {
      throw new LineError(`${id} no está en la pantalla. Si es nuevo, escribe su línea entera, con su componente y su sitio.`, id);
    }
    const { nodo: node } = piece;
    const card = tabla.get(node.component);
    if (card === undefined) throw new LineError(`${node.component} no está en el catálogo.`, id);
    // `card > a,b after=x`: el sitio puede ir detrás de la lista.
    const { texto: text, slot: sitio } = extractSlot(written, customPropsOf(node.component, catalog));
    if (!text && !sitio) throw new LineError(`${id}: la línea no dice qué cambia.`, id);
    const withoutEvents: string[] = [];
    let rest = text;
    for (const m of [...masked(text).matchAll(/(^|\s)@([A-Za-z_]\w*)=null(?=\s|$)/g)].reverse()) {
      withoutEvents.push(m[2]);
      rest = rest.slice(0, m.index!) + rest.slice(m.index! + m[0].length);
    }
    const line = readLine(`${id} ${node.component} ${rest}`);
    if (line.leftover !== null) throw new LineError(`Esperaba clave=valor en «${rest.slice(0, 30)}».`, id);
    const changes: Record<string, any> = {};
    if (line.has_positional) {
      if (card.positional === null) throw new LineError(`${node.component} no tiene texto posicional; nombra la prop.`, id);
      const issue = ampliado ? numberForName(node, card.positional, line) : null;
      if (issue !== null) throw new LineError(issue, id);
      setKey(changes, card.positional, line.positional);
    }
    const writtenProps = readCondition(line.props, card);
    for (const k of Object.keys(writtenProps)) setKey(changes, k, writtenProps[k]);
    const props: Record<string, any> = { ...node.props };
    const before = node.props ?? {};
    const wasValid = reason(node) === null;
    // Las consultas de una pieza comparten su llamada: las que cambian en la misma línea se prueban juntas.
    const queries = catalog.queryProps(node.component).filter((k) => hasKey(changes, k));
    const juntas: Record<string, any> = { ...before };
    for (const k of queries) {
      if (changes[k] === null) delete juntas[k];
      else setKey(juntas, k, changes[k]);
    }
    for (const [k, v] of Object.entries(changes)) {
      if (v === null ? !hasKey(props, k) : pyEq(props[k] ?? null, v)) {
        notify(`${id}: ${k === 'si' ? card.condition : k} ya estaba así.`);
        continue;
      }
      if (v === null) {
        delete props[k];
        continue;
      }
      if (wasValid && hasKey(before, k)) {
        const error = reason({ ...node, props: { ...(queries.includes(k) ? juntas : before), [k]: v } });
        if (error !== null && !repeated) throw new LineError(error, id);
        if (error !== null) {
          notify(`${id}: ${k}=${dumps(v, { ensureAscii: false }).slice(0, 80)} no vale en ${node.component}; se queda como estaba.`);
          continue;
        }
      }
      setKey(props, k, v);
    }
    if (Object.keys(props).length) node.props = props;
    else delete node.props;
    if (withoutEvents.length || Object.keys(line.eventos).length) {
      const events: Record<string, any> = { ...node.events, ...line.eventos };
      for (const event of withoutEvents) delete events[event];
      if (Object.keys(events).length) node.events = events;
      else delete node.events;
    }
    if (text) {
      piece.head = piece.literal = null;
      touch(id, n);
    }
    if (line.children.length || line.empty_list) writtenChildren(node, line, n);
    if (sitio) locate(id, sitio, n, !text);
  }

  function writeWhole(line: Extract<ChangeLine, { tipo: 'entera' }>, n: number, parent: string | null): void {
    const { texto: text, slot: sitio } = withSlot(line, catalog);
    const parsed = readLine(text);
    const { ident: id } = parsed;
    const card = tabla.get(parsed.component ?? '');
    const before = piezas.get(id)?.nodo;
    const node: UINode = { id, component: parsed.component! };
    const props: Record<string, any> = {};
    if (parsed.has_positional && card?.positional) setKey(props, card.positional, parsed.positional);
    const writtenProps = readCondition(parsed.props, card);
    for (const k of Object.keys(writtenProps)) setKey(props, k, writtenProps[k]);
    if (Object.keys(props).length) node.props = props;
    if (Object.keys(parsed.eventos).length) node.events = parsed.eventos;
    if (childrenOf(before).length) node.children = [...childrenOf(before)];
    const cut = parsed.operator ? text.lastIndexOf(parsed.operator) : parsed.empty_list ? text.lastIndexOf('>') : text.length;
    const piece: Piece = { nodo: node, head: strip(text.slice(0, cut)), literal: null };
    piezas.set(id, piece);
    if (parsed.operator || parsed.empty_list) writtenChildren(node, parsed, n);
    if (parsed.operator || !childrenOf(node).length) piece.literal = text;
    touch(id, n);
    if (sitio) locate(id, sitio, n, false);
    else if (before === undefined && parent !== null) byIndent.push({ n, id, parent });
  }

  function changeRow(line: Extract<ChangeLine, { tipo: 'fila' }>, n: number): void {
    const { id } = line;
    const piece = piezas.get(id);
    if (piece === undefined) throw new LineError(`${id} no está en la pantalla.`, id);
    const { nodo: node } = piece;
    const data = rowsOf(node);
    const rows = [...data.filas];
    const save = () => {
      node.props = { ...node.props, [data.prop]: rows };
      piece.head = piece.literal = null;
      touch(id, n);
    };
    if (line.remove) {
      if (line.fila === null) throw new LineError('Di qué fila se quita: id["fila"] remove.', id);
      rows.splice(rows.indexOf(findRow(id, data, line.fila)), 1);
      save();
      return;
    }
    const claves = data.columns.map((c) => c.key);
    const { texto: text, slot: sitio } = line.rest.startsWith('{') ? { texto: line.rest, slot: null } : extractSlot(line.rest, claves);
    if (sitio?.placement === 'in') throw new LineError('El sitio de una fila se dice con after="fila" o before="fila".', id);
    const { valores, texto: parsed } = cells(text);
    if (parsed?.has_positional) {
      const key = { List: 'title', Select: 'label' }[node.component];
      if (!key) throw new LineError(`Nombra la columna: ${claves.join(', ')}.`, id);
      if (!hasKey(valores, key)) setKey(valores, key, parsed.positional);
    }
    const added: Record<string, any> = {};
    const writtenProps = new Map<string, string>();
    for (const k of Object.keys(valores)) {
      const column = claves.includes(k) ? k : (data.columns.find((c) => normalized(c.key) === normalized(k))
        ?? data.columns.find((c) => c.label !== undefined && normalized(c.label).replace(/\s+/g, '_') === normalized(k)))?.key;
      if (column === undefined && data.closedColumns && !data.filas.some((f) => hasKey(f, k)) && k !== 'id') {
        throw new LineError(`${id} no tiene la columna ${k} (tiene ${claves.join(', ')}).`, id);
      }
      setKey(added, column ?? k, valores[k]);
      writtenProps.set(column ?? k, k);
    }
    const typed = (k: string, row: any) => asColumnType(added[k],
      hasKey(row, k) && row[k] !== null ? row[k] : data.filas.find((f) => hasKey(f, k) && f[k] !== null)?.[k], writtenProps.get(k)!, text);
    let row: any;
    if (line.fila === null) {
      row = {};
      const order = [...claves.filter((k) => hasKey(added, k)), ...Object.keys(added).filter((k) => !claves.includes(k))];
      for (const k of order) if (added[k] !== null) setKey(row, k, typed(k, {}));
      if (!Object.keys(row).length) throw new LineError(`${id}[+]: faltan los valores de la fila (${claves.join(', ')}).`, id);
      if (node.component === 'List' && !hasKey(row, 'id')) {
        let k = rows.length + 1;
        while (rows.some((f) => f.id === `n${k}`)) k++;
        row = { id: `n${k}`, ...row };
      }
      if (node.component === 'Select' && !hasKey(row, 'value')) row = { value: String(row.label ?? ''), ...row };
      if (!sitio) rows.push(row);
    } else {
      const old = findRow(id, data, line.fila);
      if (!Object.keys(added).length && !sitio) {
        throw new LineError(`${id}["${line.fila}"]: la línea no dice qué cambia. Para quitar la fila, ${id}["${line.fila}"] remove.`, id);
      }
      row = { ...old };
      for (const k of Object.keys(added)) {
        if (added[k] === null) delete row[k];
        else setKey(row, k, typed(k, old));
      }
      if (Object.keys(added).length && pyEq(row, old)) notify(`${id}["${line.fila}"]: ya estaba así.`);
      rows[rows.indexOf(old)] = row;
    }
    if (sitio) {
      const ref = findRow(id, data, sitio.ref);
      const i = rows.indexOf(row);
      if (i >= 0) rows.splice(i, 1);
      const j = rows.indexOf(ref);
      if (j < 0) throw new LineError(`${id}["${sitio.ref}"]: una fila no puede ir junto a sí misma.`, id);
      rows.splice(sitio.placement === 'before' ? j : indexAfter(`fila ${id} ${sitio.ref}`, rows, j, row), 0, row);
    }
    save();
  }

  const attempt = (n: number, id: string | null, run: () => void) => {
    try {
      run();
    } catch (error) {
      if (!(error instanceof LineError)) throw error;
      diagnostics.push({ line: n, id: error.ident ?? id, message: error.reason });
    }
  };

  for (const [k, raw] of lines.entries()) {
    const n = k + 1;
    if (!strip(raw)) continue;
    const line = classify(raw, isKnown);
    const level = indent(raw);
    while (levels.length && levels[levels.length - 1][0] >= level) levels.pop();
    const parent = levels.length ? levels[levels.length - 1][1] : null;
    if (line === null) {
      const several = strip(raw).startsWith('-') ? strip(raw).split(',').map((b) => normalizeId(strip(strip(b).replace(/^-/, '')))) : [];
      if (several.length > 1 && several.every((id) => id !== null)) for (const id of several) removals.set(id!, n);
      else if (looksLikeProse(raw, tabla)) notify(`Línea ${n}: se descarta texto dentro del bloque.`);
      else attempt(n, normalizeId(splitWs(raw)[0]), () => { readLine(raw); throw new LineError('No entiendo la línea.'); });
      continue;
    }
    if (line.tipo === 'nodo' || line.tipo === 'entera') {
      levels.push([level, line.id]);
      if (removals.delete(line.id)) notify(`${line.id}: se borra y se vuelve a escribir; se queda.`);
    }
    attempt(n, line.id, () => {
      if (line.tipo === 'undo') throw new LineError('undo sólo vale en la primera línea del bloque.');
      if (line.tipo === 'baja') removals.set(line.id, n);
      if (line.tipo === 'fila') changeRow(line, n);
      if (line.tipo === 'nodo') changeNode(line.id, line.rest, n);
      if (line.tipo === 'entera') writeWhole(line, n, parent);
    });
  }
  for (let remaining = -1; pendingLines.length && pendingLines.length !== remaining;) {
    remaining = pendingLines.length;
    for (const { n, id, slot: sitio } of pendingLines.splice(0)) {
      attempt(n, id, () => {
        if (place(id, sitio, n) === false) pendingLines.push({ n, id, slot: sitio });
      });
    }
  }
  for (const { n, id, slot: sitio } of pendingLines) diagnostics.push({ line: n, id, message: `${sitio.ref} no tiene sitio en la pantalla.` });
  for (const { n, id, parent: padre } of byIndent) if (!parentOf(id)) attempt(n, id, () => { place(id, { placement: 'in', ref: padre }, n); });
  // Un movimiento que no mueve nada suele ser la mitad de otro. Si el bloque ya colocó algo, ése era el cambio.
  for (const { n, id, nota: note } of unmoved) {
    if (repeated || placed) notify(`${note}.`);
    else diagnostics.push({ line: n, id, message: `${note}; si hay que cambiar el orden, mueve la otra pieza.` });
  }
  // Las bajas, al final: `nuevo … after=viejo` y `-viejo` es una sustitución, en el orden que sea.
  for (const [id, n] of removals) {
    if (id === 'root') diagnostics.push({ line: n, id, message: 'root no se borra.' });
    else if (!piezas.has(id)) notify(`${id}: no está en la pantalla; la baja de la línea ${n} no hace nada.`);
    else {
      detach(id, n);
      lineOf.set(id, n);
    }
  }

  const malas = new Set(diagnostics.map((d) => d.line));
  const output: string[] = [];
  const ids: string[] = [];
  for (const id of touched) {
    const { nodo: node, head: cabeza, literal } = piezas.get(id)!;
    if (!isInside(id, 'root')) {
      const n = lineOf.get(id) ?? null;
      if (!nodes.has(id) && !removals.has(id) && !malas.has(n)) {
        diagnostics.push({ line: n, id, message: `${id} no tiene sitio: añade a su línea after=, before= o in= con un nodo de la pantalla.` });
      }
      continue;
    }
    const children = childrenOf(node);
    let writtenKey = literal;
    if (writtenKey === null) {
      const without = cabeza ?? toFlatLang([{ ...node, children: [] }], tabla);
      writtenKey = without + (children.length ? ' > ' + children.join(',') : childrenOf(nodes.get(id)).length ? ' >' : '');
    }
    output.push(writtenKey);
    ids.push(id);
  }
  diagnostics.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  return { texto: output.join('\n'), ids, lineOf, avisos: notices, diagnosticos: diagnostics };
}

// -- la corrección --------------------------------------------------------------------------------------------------------
/** Lo que se pide cuando fallan líneas de un cambio parcial, y cómo entra la respuesta en el bloque. */
export function partialFix(lines: string[], diagnostics: Diagnostic[], isKnown: IsKnown, join: (text: string) => string[]) {
  const idDe = (raw: string) => classify(raw, isKnown)?.id ?? normalizeId(splitWs(raw)[0]?.replace(/^[-~]+/, '') ?? '');
  const errors = new Map<number, string[]>();
  const strays: string[] = [];
  for (const { line, id, message } of diagnostics) {
    const n = line ?? lines.findIndex((raw) => idDe(raw) === id) + 1;
    if (n) errors.set(n, [...(errors.get(n) ?? []), message]);
    else strays.push(`- ${id ? `${id}: ` : ''}${message}`);
  }
  const requested = [...errors].sort(([a], [b]) => a - b);
  return {
    request: !diagnostics.length ? '' : 'These lines of the change could not be applied. Return only these lines, corrected, in the same '
      + 'form. The rest of the change is kept: do not write it again.\n'
      + [...requested.map(([n, reasons]) => `- ${strip(lines[n - 1] ?? '')}\n  ${reasons.join(' ')}`), ...strays].join('\n'),
    complete(reply: string): string {
      const goodLines = lines.map((raw, k) => (errors.has(k + 1) ? null : raw));
      const dadas = new Set(goodLines.filter((raw) => raw !== null).map((raw) => strip(raw!)));
      const added = join(reply).filter((raw) => !dadas.has(strip(raw)) && classify(raw, isKnown) !== null);
      const fixedLines = new Map<string | null, Array<ChangeLine['tipo']>>();
      for (const raw of added) fixedLines.set(idDe(raw), [...(fixedLines.get(idDe(raw)) ?? []), classify(raw, isKnown)!.tipo]);
      // Una línea que la respuesta no toca se queda como estaba. La de un nodo nuevo también si sólo llega su sitio.
      const nextLines = requested.map(([n]) => lines[n - 1]).filter((raw) => {
        const id = idDe(raw);
        if (id === null) return !added.length;
        const type = fixedLines.get(id)?.shift();
        return type === undefined || (type === 'nodo' && classify(raw, isKnown)?.tipo === 'entera');
      });
      const k = requested.length ? requested[0][0] - 1 : lines.length;
      return [...goodLines.slice(0, k), ...nextLines, ...added, ...goodLines.slice(k)].filter((raw) => raw !== null).join('\n');
    },
  };
}
