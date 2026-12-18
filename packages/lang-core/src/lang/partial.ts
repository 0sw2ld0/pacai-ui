/**
 * Partial changes (reader 1.4): a change writes only what changes.
 *
 * Partial lines are resolved against the screen and come out as the whole lines of the touched nodes. That way they go
 * through the same validation as a 1.0 change. The form of each line is in `spec/ui-lang-1.4.md`.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Diagnostic, ReaderCompatibility, UINode } from '../types.ts';
import type { CatalogCore } from './catalog.ts';
import { deepCopy, dumps, hasKey, isObj, pyEq, setKey, splitWs, strip } from './py.ts';
import { LineError, toFlatLang, readCondition, readLine, looksLikeProse, nodeFromLine, normalizeId, indent, querySlotNote } from './ui-lang.ts';
import type { ComponentCard, Line } from './ui-lang.ts';

type IsKnown = (id: string) => boolean;
type Placement = 'after' | 'before' | 'in';
interface Slot { placement: Placement; ref: string }

/** The rules that reader 1.4 adds. */
export const partials = (compat: ReaderCompatibility): boolean => compat !== '1.0' && compat !== '1.2' && compat !== '1.3';
/** The ones 1.5 adds: more conditions in `si` and less context per change. */
export const extended = (compat: ReaderCompatibility): boolean => partials(compat) && compat !== '1.4';

/** One line of a change. `entera`: the 1.0 line, with its component. */
export type ChangeLine = { id: string } & (
  | { type: 'undo' }
  | { type: 'baja' }
  | { type: 'fila'; row: string | null; remove: boolean; rest: string }   // `row` null: a new one
  | { type: 'nodo'; rest: string }
  | { type: 'entera'; raw: string }
);

const UNDO = /^undo[.;]?$/i;
const ROW = /^(-\s*)?~?([^\s["{]+?)\s*\[\s*("(?:[^"\\]|\\.)*"|'[^']*'|[^\]"']+?)\s*\]\s*\.?([^]*)$/;
// The ways a model says that a row or a node goes away.
const REMOVE = /^(?:-\s*(?:row)?|null|-?(?:remove|delete)d?(?:\s*=\s*true)?)$/i;
const COMPONENT = /^[A-Z][A-Za-z0-9]*(?=\s|$)/;
const VALUE_START = /^(?:@?[A-Za-z_][A-Za-z0-9_]*=|"|\$|\+?>)/;
const SLOT = /(^|\s)(after|before|in)=("·*"|[^\s"]+)(?=\s|$)/g;

/** The text with what is inside quotes masked, at the same length. */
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

/** Takes `after=`, `before=` and `in=` out of a line. If there are several, the one that names the exact slot wins. */
function extractSlot(text: string, customProps: Iterable<string>): { text: string; slot: Slot | null } {
  const customSet = new Set(customProps);
  const matches: Array<{ start: number; end: number; placement: Placement; ref: string }> = [];
  for (const m of masked(text).matchAll(SLOT)) {
    if (customSet.has(m[2])) continue;
    const start = m.index! + m[1].length;
    const end = m.index! + m[0].length;
    matches.push({ start, end, placement: m[2] as Placement, ref: textOf(text.slice(start + m[2].length + 1, end)) });
  }
  if (!matches.length) return { text, slot: null };
  let clean = '';
  let k = 0;
  for (const { start, end } of matches) {
    clean += text.slice(k, start);
    k = end;
  }
  const { placement, ref } = matches.find((h) => h.placement !== 'in') ?? matches[0];
  return { text: strip(clean + text.slice(k)), slot: { placement, ref } };
}

/** The props of a custom component: `after`, `before` and `in` can be one of them. */
function customPropsOf(component: string, catalog: CatalogCore): string[] {
  const spec: any = hasKey(catalog.propios, component) ? catalog.propios[component] : null;
  return isObj(spec?.props?.properties) ? Object.keys(spec.props.properties) : [];
}

/** What kind of line it is, or null if it is not recognized. Does not check whether its values can be read. */
export function classify(raw: string, isKnown: IsKnown): ChangeLine | null {
  const text = strip(raw);
  if (UNDO.test(text) && !isKnown('undo')) return { type: 'undo', id: 'undo' };
  const row = ROW.exec(text);
  if (row) {
    const id = normalizeId(row[2].replace(/\.[A-Za-z_]\w*$/, ''));       // `estado.options[+]`: the prop is extra
    if (id === null) return null;
    const rest = strip(row[4]);
    return { type: 'fila', id, row: row[3] === '+' ? null : textOf(row[3]), rest, remove: row[1] !== undefined || REMOVE.test(rest) };
  }
  if (text.startsWith('-')) {
    const id = normalizeId(strip(text.slice(1)));
    return id === null ? null : { type: 'baja', id };
  }
  const written = /^~?([^\s"=>[\]{}]+)(?=\s|$)/.exec(text);
  const id = written && normalizeId(written[1]);
  if (!id) return null;
  const rest = strip(text.slice(written[0].length));
  if (COMPONENT.test(rest)) return { type: 'entera', id, raw: text.replace(/^~/, '') };
  if (isKnown(id) && REMOVE.test(rest)) return { type: 'baja', id };
  return (isKnown(id) && !rest) || VALUE_START.test(rest) ? { type: 'nodo', id, rest } : null;
}

function withSlot(line: Extract<ChangeLine, { type: 'entera' }>, catalog: CatalogCore): { text: string; slot: Slot | null } {
  return extractSlot(line.raw, customPropsOf(splitWs(line.raw)[1], catalog));
}

/** A line that only exists in 1.4: one that is neither the whole line of a node nor `-id`. */
export function isPartial(raw: string, isKnown: IsKnown, catalog: CatalogCore): boolean {
  const line = classify(raw, isKnown);
  if (line === null) return false;
  if (line.type === 'baja') return !strip(raw).startsWith('-');
  if (line.type === 'nodo') return line.rest !== '';
  return line.type !== 'entera' || withSlot(line, catalog).slot !== null;
}

/** Whether the block is a partial change. `soloIds`: also if it has a node's id without saying what changes. */
export function hasPartials(lines: string[], isKnown: IsKnown, catalog: CatalogCore, idsOnly = false): boolean {
  return lines.some((raw) => isPartial(raw, isKnown, catalog) || (idsOnly && isKnown(strip(raw))));
}

/** Whether the values of a partial line can be read, without looking at the catalog. */
export function isReadable(raw: string, isKnown: IsKnown, catalog: CatalogCore): boolean {
  const line = classify(raw, isKnown);
  if (line === null) return false;
  try {
    if (line.type === 'fila' && !line.remove) cells(line.rest);
    if (line.type === 'nodo') readLine(`x X ${line.rest}`);
    if (line.type === 'entera') readLine(withSlot(line, catalog).text, true);   // the catalog decides on a `{…}` slot
    return true;
  } catch (error) {
    if (error instanceof LineError) return false;
    throw error;
  }
}

const STRAY_NUMBER = /^(\s*)([^\s"=>[\]{}]+)\s+([-+]?\d[\d.,]*%?)\s*$/;

/** 1.5: `total 4345.5` is `total "4345.5"`. Without quotes it was taken for prose and the change was silently lost. */
export function quoteNumbers(lines: string[], isKnown: IsKnown): string[] {
  return lines.map((raw) => {
    const m = STRAY_NUMBER.exec(raw);
    const id = m && normalizeId(m[2].replace(/^~/, ''));
    return m && id && isKnown(id) ? `${m[1]}${m[2]} "${m[3]}"` : raw;
  });
}

const NUMBER = /^(?:[A-Z]{1,3}(?:\/\.?|\$|\s)\s*)?[^\p{L}]*\d[^\p{L}]*$/u;
/** A number, or a text that is only a figure: `4345.5`, `"1,284"`, `"S/ 20"`, `"12 %"`. */
const isNumeric = (x: unknown): boolean => typeof x === 'number' || (typeof x === 'string' && NUMBER.test(x.trim()));

/** 1.5: why a text without a key that looks like the piece's value rather than its name is not applied, or null. */
function numberForName(node: UINode, positional: string, line: Line): string | null {
  const before: Record<string, any> = node.props ?? {};
  const fresh: unknown = line.positional;
  const name = before[positional];
  if (!isNumeric(fresh) || typeof name !== 'string' || !name || isNumeric(name)) return null;
  const numbers = Object.keys(before).filter((k) => k !== positional && k !== 'name' && isNumeric(before[k]));
  if (!numbers.length || numbers.some((k) => hasKey(line.props, k))) return null;
  const [k] = numbers;
  const number = typeof before[k] === 'number' && Number.isFinite(Number(fresh)) ? Number(fresh) : fresh;
  return `«${fresh}» sin clave cambia ${positional}, que ahora es ${dumps(name, { ensureAscii: false })}. Si es un valor, nombra su prop `
    + `(${numbers.join(', ')}): ${node.id} ${k}=${dumps(number, { ensureAscii: false })}. Si es el texto nuevo: `
    + `${node.id} ${positional}=${dumps(fresh, { ensureAscii: false })}.`;
}

/** How many `undo` lines open the block. */
export function undoCount(lines: string[], isKnown: IsKnown): number {
  const n = lines.findIndex((raw) => classify(raw, isKnown)?.type !== 'undo');
  return n < 0 ? lines.length : n;
}

// -- rows ---------------------------------------------------------------------------------------------------------------
interface Rows { prop: string; rows: any[]; columns: Array<{ key: string; label?: string }>; closedColumns: boolean }

const FIELDS: Record<string, [string, string[]]> = { List: ['items', ['id', 'title', 'subtitle']], Select: ['options', ['value', 'label']] };

function rowsOf(node: UINode): Rows {
  const props: Record<string, any> = node.props ?? {};
  const base = node.component === 'Table' ? 'rows' : FIELDS[node.component]?.[0];
  const lists = base ? [base] : Object.keys(props).filter((k) => Array.isArray(props[k]) && props[k].length && props[k].every(isObj));
  if (lists.length !== 1) throw new LineError(`${node.component} no tiene filas; cambia sus props.`, node.id);
  const [prop] = lists;
  if (!Array.isArray(props[prop])) {
    throw new LineError(`Las filas de ${node.id} no están escritas en la pantalla: vienen de ${prop}=${dumps(props[prop] ?? null)}.`, node.id);
  }
  const rows: any[] = props[prop];
  const columns = node.component === 'Table' ? (Array.isArray(props.columns) ? props.columns : [])
    : [...new Set([...(FIELDS[node.component]?.[1] ?? []), ...rows.flatMap((f) => Object.keys(f))])].map((key) => ({ key }));
  return { prop, rows, columns, closedColumns: node.component === 'Table' };
}

const normalized = (x: unknown): string => String(x).trim().toLowerCase();

/** The row with that key: by the first column, by the others and by any value. It has to be exactly one. */
function findRow(id: string, { rows, columns }: Rows, key: string): any {
  const probes: Array<(row: any) => boolean> = [];
  for (const equals of [(v: unknown) => String(v) === key, (v: unknown) => normalized(v) === normalized(key)]) {
    for (const { key } of columns) probes.push((f) => hasKey(f, key) && equals(f[key]));
    probes.push((f) => Object.values(f).some(equals));
  }
  for (const probe of probes) {
    const matches = rows.filter(probe);
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
      throw new LineError(`${id}["${key}"]: hay ${matches.length} filas así; usa un valor que sólo tenga una.`, id);
    }
  }
  const firstLine = columns[0]?.key;
  const available = rows.slice(0, 12).map((f) => `"${f[firstLine]}"`).join(', ');
  throw new LineError(`${id}["${key}"]: no hay ninguna fila así` + (available ? ` (hay ${available}${rows.length > 12 ? '…' : ''}).` : '.'), id);
}

/** The values of a row line: `col="x" otra=2`, or a JSON object. */
function cells(rest: string): { values: Record<string, any>; text: Line | null } {
  if (rest.startsWith('{')) {
    try {
      const values: unknown = JSON.parse(rest);
      if (isObj(values)) return { values: values as Record<string, any>, text: null };
    } catch { /* carry on as a line */ }
  }
  const line = readLine(`x Fila ${rest}`);
  if (line.leftover !== null || line.children.length || line.empty_list || Object.keys(line.events).length) {
    throw new LineError('Una fila sólo lleva columna="valor".');
  }
  return { values: line.props, text: line };
}

/** A cell keeps the type of its column. */
function asColumnType(value: any, sample: any, writtenKey: string, rest: string): any {
  if (typeof sample === 'string' && (typeof value === 'number' || typeof value === 'boolean')) {
    return new RegExp(`(?:^|\\s)${writtenKey}=(\\S+)`).exec(masked(rest))?.[1] ?? String(value);
  }
  if (typeof sample === 'number' && typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value)) return Number(value);
  return value;
}

// -- the change -----------------------------------------------------------------------------------------------------------
export interface Resolved {
  /** The whole lines of the touched nodes. */
  text: string;
  /** The id of each one. */
  ids: string[];
  /** The last line of the block that touched each node. */
  lineOf: Map<string, number>;
  notices: string[];
  diagnostics: Diagnostic[];
}

/** A node while the change is being resolved. `head`: its line as it was written, without the children. */
interface Piece { node: UINode; head: string | null; literal: string | null }

const childrenOf = (node: UINode | undefined): string[] => node?.children ?? [];

/**
 * Resolves the lines of a change, in order, on a copy of the screen. `repeated`: it is the fix; what was already as
 * requested is no longer an error. `ampliado`: with the 1.5 rules.
 */
export function resolvePartials(lines: string[], nodes: Map<string, UINode>, catalog: CatalogCore, table: Map<string, ComponentCard>,
  repeated = false, ampliado = false): Resolved {
  const piezas = new Map<string, Piece>([...nodes].map(([id, node]) => [id, { node: deepCopy(node), head: null, literal: null }]));
  const created = new Set(lines.flatMap((raw) => {
    const line = classify(raw, (id) => nodes.has(id));
    return line?.type === 'entera' ? [line.id] : [];
  }));
  const isKnown: IsKnown = (id) => nodes.has(id) || created.has(id);
  const touched = new Set<string>();
  const lineOf = new Map<string, number>();
  const notices: string[] = [];
  const diagnostics: Diagnostic[] = [];
  const removals = new Map<string, number>();
  const placedAfter = new Map<string, unknown[]>();      // slot `after=x` → what was already put there, in order
  const pendingLines: Array<{ n: number; id: string; slot: Slot }> = [];
  const byIndent: Array<{ n: number; id: string; parent: string }> = [];
  const levels: Array<[number, string]> = [];
  const unmoved: Array<{ n: number; id: string; note: string }> = [];
  let placed = 0;

  const notify = (note: string) => {
    if (!notices.includes(note)) notices.push(note);
  };
  const touch = (id: string, n: number, direct = true) => {
    touched.add(id);
    if (direct || !lineOf.has(id)) lineOf.set(id, n);
  };
  const parentOf = (id: string): UINode | undefined => {
    for (const { node } of piezas.values()) if (childrenOf(node).includes(id)) return node;
    return undefined;
  };
  const putChildren = (node: UINode, children: string[], n: number, direct = false) => {
    node.children = children;
    piezas.get(node.id)!.literal = null;
    touch(node.id, n, direct);
  };
  const detach = (id: string, n: number, exceptId?: string) => {
    for (const { node } of [...piezas.values()]) {
      if (node.id !== exceptId && childrenOf(node).includes(id)) putChildren(node, childrenOf(node).filter((h) => h !== id), n);
    }
  };
  const isInside = (id: string, root: string): boolean => {
    const seenIds = new Set<string>();
    const stack = [root];
    while (stack.length) {
      const other = stack.pop()!;
      if (other === id) return true;
      if (seenIds.has(other)) continue;
      seenIds.add(other);
      stack.push(...childrenOf(piezas.get(other)?.node));
    }
    return false;
  };
  /** Where something goes after `i`: after whatever other lines already put after the same thing. */
  const indexAfter = (key: string, list: unknown[], i: number, fresh: unknown): number => {
    const alreadyPlaced = placedAfter.get(key) ?? [];
    while (i + 1 < list.length && alreadyPlaced.includes(list[i + 1])) i++;
    placedAfter.set(key, [...alreadyPlaced, fresh]);
    return i + 1;
  };

  /** Puts a node in its slot. Returns false if it cannot be done yet, and null if it was already there. */
  function place(id: string, { placement, ref: written }: Slot, n: number): boolean | null {
    const ref = normalizeId(written);
    if (ref === id) throw new LineError(`${id} no puede ir junto a sí mismo.`, id);
    const target = ref === null ? undefined : piezas.get(ref)?.node;
    if (ref === null || target === undefined) {
      if (ref !== null && created.has(ref)) return false;
      throw new LineError(`${written} no está en la pantalla.`, id);
    }
    if (isInside(ref, id)) throw new LineError(`${ref} está dentro de ${id}: un nodo no puede colgar de uno de los que lleva dentro.`, id);
    let parent = placement === 'in' ? target : parentOf(ref);
    let glued: 'after' | 'before' | null = placement === 'in' ? null : placement;
    let first = false;
    if (placement === 'in' && table.get(target.component)?.children === false) {
      notify(`${id}: ${ref} es un ${target.component} y no lleva hijos; va detrás.`);
      parent = parentOf(ref);
      glued = 'after';
    } else if (placement !== 'in' && ref === 'root') {
      notify(`${id}: ${placement}=root se lee como ${placement === 'after' ? 'el último' : 'el primero'} dentro de root.`);
      parent = target;
      glued = null;
      first = placement === 'before';
    }
    if (parent === undefined) {
      if (created.has(ref)) return false;
      throw new LineError(`${ref} no cuelga de ningún nodo.`, id);
    }
    const previous = [...childrenOf(parent)];
    const remaining = previous.filter((h) => h !== id);
    const i = glued === null ? (first ? 0 : remaining.length)
      : glued === 'before' ? remaining.indexOf(ref) : indexAfter(`nodo ${ref}`, remaining, remaining.indexOf(ref), id);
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
    unmoved.push({ n, id, note: `${id}: ya está ${slot.placement === 'in' ? 'dentro de' : slot.placement === 'after' ? 'detrás de' : 'delante de'} ${slot.ref}` });
  }

  /** Why a node is not valid, or null. */
  const reason = (node: UINode): string | null => {
    try {
      nodeFromLine(readLine(toFlatLang([node], table)), catalog, table, { notices: [] });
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
    const { node } = piece;
    const card = table.get(node.component);
    if (card === undefined) throw new LineError(`${node.component} no está en el catálogo.`, id);
    // `card > a,b after=x`: the slot can come after the list.
    const { text, slot } = extractSlot(written, customPropsOf(node.component, catalog));
    if (!text && !slot) throw new LineError(`${id}: la línea no dice qué cambia.`, id);
    const withoutEvents: string[] = [];
    let rest = text;
    for (const m of [...masked(text).matchAll(/(^|\s)@([A-Za-z_]\w*)=null(?=\s|$)/g)].reverse()) {
      withoutEvents.push(m[2]);
      rest = rest.slice(0, m.index!) + rest.slice(m.index! + m[0].length);
    }
    const line = readLine(`${id} ${node.component} ${rest}`, ampliado);
    if (line.leftover !== null) throw new LineError(`Esperaba clave=valor en «${rest.slice(0, 30)}».`, id);
    const changes: Record<string, any> = {};
    if (line.has_positional) {
      if (card.positional === null) throw new LineError(`${node.component} no tiene texto posicional; nombra la prop.`, id);
      const slotNote = querySlotNote(line, card, catalog);
      if (slotNote !== null) notify(slotNote);
      const issue = ampliado ? numberForName(node, card.positional, line) : null;
      if (issue !== null) throw new LineError(issue, id);
      setKey(changes, card.positional, line.positional);
    }
    const writtenProps = readCondition(line.props, card);
    for (const k of Object.keys(writtenProps)) setKey(changes, k, writtenProps[k]);
    const props: Record<string, any> = { ...node.props };
    const before = node.props ?? {};
    const wasValid = reason(node) === null;
    // A piece's queries share its call: the ones that change on the same line are tested together.
    const queries = catalog.queryProps(node.component).filter((k) => hasKey(changes, k));
    const merged: Record<string, any> = { ...before };
    for (const k of queries) {
      if (changes[k] === null) delete merged[k];
      else setKey(merged, k, changes[k]);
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
        const error = reason({ ...node, props: { ...(queries.includes(k) ? merged : before), [k]: v } });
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
    if (withoutEvents.length || Object.keys(line.events).length) {
      const events: Record<string, any> = { ...node.events, ...line.events };
      for (const event of withoutEvents) delete events[event];
      if (Object.keys(events).length) node.events = events;
      else delete node.events;
    }
    if (text) {
      piece.head = piece.literal = null;
      touch(id, n);
    }
    if (line.children.length || line.empty_list) writtenChildren(node, line, n);
    if (slot) locate(id, slot, n, !text);
  }

  function writeWhole(line: Extract<ChangeLine, { type: 'entera' }>, n: number, parent: string | null): void {
    const { text, slot } = withSlot(line, catalog);
    const parsed = readLine(text, ampliado);
    const { ident: id } = parsed;
    const card = table.get(parsed.component ?? '');
    const slotNote = querySlotNote(parsed, card, catalog);
    if (slotNote !== null) notify(slotNote);
    const before = piezas.get(id)?.node;
    const node: UINode = { id, component: parsed.component! };
    const props: Record<string, any> = {};
    if (parsed.has_positional && card?.positional) setKey(props, card.positional, parsed.positional);
    const writtenProps = readCondition(parsed.props, card);
    for (const k of Object.keys(writtenProps)) setKey(props, k, writtenProps[k]);
    if (Object.keys(props).length) node.props = props;
    if (Object.keys(parsed.events).length) node.events = parsed.events;
    if (childrenOf(before).length) node.children = [...childrenOf(before)];
    const cut = parsed.operator ? text.lastIndexOf(parsed.operator) : parsed.empty_list ? text.lastIndexOf('>') : text.length;
    const piece: Piece = { node, head: strip(text.slice(0, cut)), literal: null };
    piezas.set(id, piece);
    if (parsed.operator || parsed.empty_list) writtenChildren(node, parsed, n);
    if (parsed.operator || !childrenOf(node).length) piece.literal = text;
    touch(id, n);
    if (slot) locate(id, slot, n, false);
    else if (before === undefined && parent !== null) byIndent.push({ n, id, parent });
  }

  function changeRow(line: Extract<ChangeLine, { type: 'fila' }>, n: number): void {
    const { id } = line;
    const piece = piezas.get(id);
    if (piece === undefined) throw new LineError(`${id} no está en la pantalla.`, id);
    const { node } = piece;
    const data = rowsOf(node);
    const rows = [...data.rows];
    const save = () => {
      node.props = { ...node.props, [data.prop]: rows };
      piece.head = piece.literal = null;
      touch(id, n);
    };
    if (line.remove) {
      if (line.row === null) throw new LineError('Di qué fila se quita: id["fila"] remove.', id);
      rows.splice(rows.indexOf(findRow(id, data, line.row)), 1);
      save();
      return;
    }
    const keys = data.columns.map((c) => c.key);
    const { text, slot } = line.rest.startsWith('{') ? { text: line.rest, slot: null } : extractSlot(line.rest, keys);
    if (slot?.placement === 'in') throw new LineError('El sitio de una fila se dice con after="fila" o before="fila".', id);
    const { values, text: parsed } = cells(text);
    if (parsed?.has_positional) {
      const key = { List: 'title', Select: 'label' }[node.component];
      if (!key) throw new LineError(`Nombra la columna: ${keys.join(', ')}.`, id);
      if (!hasKey(values, key)) setKey(values, key, parsed.positional);
    }
    const added: Record<string, any> = {};
    const writtenProps = new Map<string, string>();
    for (const k of Object.keys(values)) {
      const column = keys.includes(k) ? k : (data.columns.find((c) => normalized(c.key) === normalized(k))
        ?? data.columns.find((c) => c.label !== undefined && normalized(c.label).replace(/\s+/g, '_') === normalized(k)))?.key;
      if (column === undefined && data.closedColumns && !data.rows.some((f) => hasKey(f, k)) && k !== 'id') {
        throw new LineError(`${id} no tiene la columna ${k} (tiene ${keys.join(', ')}).`, id);
      }
      setKey(added, column ?? k, values[k]);
      writtenProps.set(column ?? k, k);
    }
    const typed = (k: string, row: any) => asColumnType(added[k],
      hasKey(row, k) && row[k] !== null ? row[k] : data.rows.find((f) => hasKey(f, k) && f[k] !== null)?.[k], writtenProps.get(k)!, text);
    let row: any;
    if (line.row === null) {
      row = {};
      const order = [...keys.filter((k) => hasKey(added, k)), ...Object.keys(added).filter((k) => !keys.includes(k))];
      for (const k of order) if (added[k] !== null) setKey(row, k, typed(k, {}));
      if (!Object.keys(row).length) throw new LineError(`${id}[+]: faltan los valores de la fila (${keys.join(', ')}).`, id);
      if (node.component === 'List' && !hasKey(row, 'id')) {
        let k = rows.length + 1;
        while (rows.some((f) => f.id === `n${k}`)) k++;
        row = { id: `n${k}`, ...row };
      }
      if (node.component === 'Select' && !hasKey(row, 'value')) row = { value: String(row.label ?? ''), ...row };
      if (!slot) rows.push(row);
    } else {
      const old = findRow(id, data, line.row);
      if (!Object.keys(added).length && !slot) {
        throw new LineError(`${id}["${line.row}"]: la línea no dice qué cambia. Para quitar la fila, ${id}["${line.row}"] remove.`, id);
      }
      row = { ...old };
      for (const k of Object.keys(added)) {
        if (added[k] === null) delete row[k];
        else setKey(row, k, typed(k, old));
      }
      if (Object.keys(added).length && pyEq(row, old)) notify(`${id}["${line.row}"]: ya estaba así.`);
      rows[rows.indexOf(old)] = row;
    }
    if (slot) {
      const ref = findRow(id, data, slot.ref);
      const i = rows.indexOf(row);
      if (i >= 0) rows.splice(i, 1);
      const j = rows.indexOf(ref);
      if (j < 0) throw new LineError(`${id}["${slot.ref}"]: una fila no puede ir junto a sí misma.`, id);
      rows.splice(slot.placement === 'before' ? j : indexAfter(`fila ${id} ${slot.ref}`, rows, j, row), 0, row);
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
      else if (looksLikeProse(raw, table)) notify(`Línea ${n}: se descarta texto dentro del bloque.`);
      else attempt(n, normalizeId(splitWs(raw)[0]), () => { readLine(raw); throw new LineError('No entiendo la línea.'); });
      continue;
    }
    if (line.type === 'nodo' || line.type === 'entera') {
      levels.push([level, line.id]);
      if (removals.delete(line.id)) notify(`${line.id}: se borra y se vuelve a escribir; se queda.`);
    }
    attempt(n, line.id, () => {
      if (line.type === 'undo') throw new LineError('undo sólo vale en la primera línea del bloque.');
      if (line.type === 'baja') removals.set(line.id, n);
      if (line.type === 'fila') changeRow(line, n);
      if (line.type === 'nodo') changeNode(line.id, line.rest, n);
      if (line.type === 'entera') writeWhole(line, n, parent);
    });
  }
  for (let remaining = -1; pendingLines.length && pendingLines.length !== remaining;) {
    remaining = pendingLines.length;
    for (const { n, id, slot } of pendingLines.splice(0)) {
      attempt(n, id, () => {
        if (place(id, slot, n) === false) pendingLines.push({ n, id, slot });
      });
    }
  }
  for (const { n, id, slot } of pendingLines) diagnostics.push({ line: n, id, message: `${slot.ref} no tiene sitio en la pantalla.` });
  for (const { n, id, parent } of byIndent) if (!parentOf(id)) attempt(n, id, () => { place(id, { placement: 'in', ref: parent }, n); });
  // A move that moves nothing is usually half of another one. If the block already placed something, that was the
  // change.
  for (const { n, id, note } of unmoved) {
    if (repeated || placed) notify(`${note}.`);
    else diagnostics.push({ line: n, id, message: `${note}; si hay que cambiar el orden, mueve la otra pieza.` });
  }
  // Removals go last: `nuevo … after=viejo` plus `-viejo` is a replacement, in whatever order.
  for (const [id, n] of removals) {
    if (id === 'root') diagnostics.push({ line: n, id, message: 'root no se borra.' });
    else if (!piezas.has(id)) notify(`${id}: no está en la pantalla; la baja de la línea ${n} no hace nada.`);
    else {
      detach(id, n);
      lineOf.set(id, n);
    }
  }

  const badOnes = new Set(diagnostics.map((d) => d.line));
  const output: string[] = [];
  const ids: string[] = [];
  for (const id of touched) {
    const { node, head, literal } = piezas.get(id)!;
    if (!isInside(id, 'root')) {
      const n = lineOf.get(id) ?? null;
      if (!nodes.has(id) && !removals.has(id) && !badOnes.has(n)) {
        diagnostics.push({ line: n, id, message: `${id} no tiene sitio: añade a su línea after=, before= o in= con un nodo de la pantalla.` });
      }
      continue;
    }
    const children = childrenOf(node);
    let writtenKey = literal;
    if (writtenKey === null) {
      const without = head ?? toFlatLang([{ ...node, children: [] }], table);
      writtenKey = without + (children.length ? ' > ' + children.join(',') : childrenOf(nodes.get(id)).length ? ' >' : '');
    }
    output.push(writtenKey);
    ids.push(id);
  }
  diagnostics.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  return { text: output.join('\n'), ids, lineOf, notices, diagnostics };
}

// -- the fix --------------------------------------------------------------------------------------------------------------
/** What is requested when lines of a partial change fail, and how the reply goes into the block. */
export function partialFix(lines: string[], diagnostics: Diagnostic[], isKnown: IsKnown, join: (text: string) => string[]) {
  const idOf = (raw: string) => classify(raw, isKnown)?.id ?? normalizeId(splitWs(raw)[0]?.replace(/^[-~]+/, '') ?? '');
  const errors = new Map<number, string[]>();
  const strays: string[] = [];
  for (const { line, id, message } of diagnostics) {
    const n = line ?? lines.findIndex((raw) => idOf(raw) === id) + 1;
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
      const givenOnes = new Set(goodLines.filter((raw) => raw !== null).map((raw) => strip(raw!)));
      const added = join(reply).filter((raw) => !givenOnes.has(strip(raw)) && classify(raw, isKnown) !== null);
      const fixedLines = new Map<string | null, Array<ChangeLine['type']>>();
      for (const raw of added) fixedLines.set(idOf(raw), [...(fixedLines.get(idOf(raw)) ?? []), classify(raw, isKnown)!.type]);
      // A line the reply does not touch stays as it was. So does a new node's line if only its slot arrives.
      const nextLines = requested.map(([n]) => lines[n - 1]).filter((raw) => {
        const id = idOf(raw);
        if (id === null) return !added.length;
        const type = fixedLines.get(id)?.shift();
        return type === undefined || (type === 'nodo' && classify(raw, isKnown)?.type === 'entera');
      });
      const k = requested.length ? requested[0][0] - 1 : lines.length;
      return [...goodLines.slice(0, k), ...nextLines, ...added, ...goodLines.slice(k)].filter((raw) => raw !== null).join('\n');
    },
  };
}
