/**
 * pacai.ui/1 runtime for renderers. The 1.0 specification describes state, references, visibility and filters in
 * its sections 4 and 5.
 */
import type { Action, Json, ScreenState, UINode } from './types.ts';
import { ORDER, ORDER_KEYS, dateOf, numberOf } from './runtime/condition.ts';

/** The nodes of a screen, as a list or as an id → node map. */
export type NodeCollection = UINode[] | Record<string, UINode> | Map<string, UINode>;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `{"$": "clave"}` and nothing else: a link to the state. `si` (`$` and `es`) and `filter` (`$` and `key`) are not. */
export function isRef(value: unknown): value is { $: string } {
  return isObject(value) && typeof value.$ === 'string' && Object.keys(value).length === 1;
}

function nodeList(nodes: NodeCollection | undefined | null): UINode[] {
  if (!nodes) return [];
  if (Array.isArray(nodes)) return nodes;
  if (nodes instanceof Map) return [...nodes.values()];
  return Object.values(nodes);
}

/** Reads a value from the state through a direct link, without walking lists or objects. */
function read(value: unknown, state: ScreenState): unknown {
  return isRef(value) ? state[value.$] : value;
}

/**
 * A value with its `{"$": "clave"}` links read from the state, also inside lists and objects. A key the state does
 * not have reads as `null`.
 */
export function resolve(value: Json, state: ScreenState): Json {
  if (isRef(value)) return state[value.$] ?? null;
  if (Array.isArray(value)) return value.map((v) => resolve(v, state));
  if (isObject(value)) {
    const out: { [key: string]: Json } = {};
    for (const [key, v] of Object.entries(value)) out[key] = resolve(v as Json, state);
    return out;
  }
  return value;
}

/** Equality for `si`: texts in NFC (precomposed `café` and `cafe`+U+0301 are the same); everything else, identical. */
function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'string' && typeof b === 'string') return a.normalize('NFC') === b.normalize('NFC');
  return a === b;
}

/** Whether the field holds that value. A number is compared as a number: the state may hold it as text. */
function storesValue(value: unknown, expected: unknown): boolean {
  return typeof expected === 'number' ? numberOf(value) === expected : sameValue(value, expected);
}

/**
 * Whether the node (with its children) is shown according to its `si`, which reads `state[$]`: `es` and `no` compare
 * it with a text or a number; `mayor`, `menor`, `desde` and `hasta`, with numbers or dates, and all must hold. With an
 * empty field or a value that cannot be compared, only `no` holds. Without `si`, or with one that cannot be read, it is
 * always shown.
 */
export function isVisible(node: UINode, state: ScreenState): boolean {
  const si = node.props?.si;
  if (!isObject(si) || typeof si.$ !== 'string') return true;
  const value = state[si.$] ?? null;
  if ('no' in si) return !storesValue(value, si.no);
  const limits = ORDER_KEYS.filter((key) => key in si);
  if (!limits.length) return storesValue(value, si.es);
  return limits.every((key) => {
    const read = typeof si[key] === 'number' ? numberOf : dateOf;
    const a = read(value);
    const b = read(si[key]);
    return a !== null && b !== null && ORDER[key](a, b);
  });
}

/**
 * A row or state value as comparable text: NFC, trimmed and lowercase; booleans as `true`/`false`; integers
 * without decimals. Anything that is not a scalar, empty.
 */
export function plain(value: unknown): string {
  let text: string;
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') text = value ? 'true' : 'false';
  else if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    text = String(value);
  } else if (typeof value === 'string') text = value;
  else return '';
  return text.normalize('NFC').trim().toLowerCase();
}

/**
 * The indices of the rows of a `Table` (`rows`) or of the items of a `List` (`items`) that are shown with the
 * state:
 *
 * - `filter={"$":"k","key":"col"}` (`Table` only): the row is shown if its `col` column equals what `k` holds, or the
 *   label of that option in the `Select` whose `name` is k (that needs the screen's `nodes`). With nothing chosen
 *   (empty, null or an empty list) all are shown; with several chosen, those that match any of them.
 * - `search={"$":"k"}` (`Table` and `List`): the row is shown if the text of `k` is inside one of its columns
 *   (in a `List`, the `title` or the `subtitle`). Empty: all.
 *
 * Compared with `plain`.
 */
export function visibleRows(node: UINode, state: ScreenState, nodes?: NodeCollection): number[] {
  const props = node.props ?? {};
  const isTable = node.component === 'Table';
  const rows = read(isTable ? props.rows : props.items, state);
  if (!Array.isArray(rows)) return [];

  let keys: unknown[];
  if (isTable) {
    const columns = read(props.columns, state);
    keys = (Array.isArray(columns) ? columns : []).filter(isObject).map((c) => c.key);
  } else {
    keys = ['title', 'subtitle'];
  }

  let chosen: Set<string> | null = null;
  const filter = isTable ? props.filter : undefined;
  const filterKey = isObject(filter) && typeof filter.$ === 'string' && typeof filter.key === 'string'
    ? { name: filter.$, column: filter.key }
    : null;
  if (filterKey) {
    const current = state[filterKey.name];
    const values = (Array.isArray(current) ? current : [current]).filter((v) => plain(v) !== '');
    if (values.length) {
      const set = new Set(values.map(plain));
      for (const other of nodeList(nodes)) {
        if (other.component !== 'Select' || other.props?.name !== filterKey.name) continue;
        const options = read(other.props?.options, state);
        for (const option of Array.isArray(options) ? options : []) {
          if (isObject(option) && set.has(plain(option.value)) && plain(option.label)) set.add(plain(option.label));
        }
      }
      chosen = set;
    }
  }

  const search = props.search;
  const text = isObject(search) && typeof search.$ === 'string' ? plain(state[search.$]) : '';

  const out: number[] = [];
  rows.forEach((row, index) => {
    if (!isObject(row)) return;
    if (chosen && filterKey && !chosen.has(plain(row[filterKey.column]))) return;
    if (text && !keys.some((k) => typeof k === 'string' && plain(row[k]).includes(text))) return;
    out.push(index);
  });
  return out;
}

/**
 * A `Select` that a `si` depends on starts from its first option if it has no value in `state` yet.
 * It starts from an empty value if it is `required` or has no options. Only the first single-choice
 * `Select` that writes each key counts. An `Input` has no starting value: with nothing typed, its
 * ordering conditions do not hold. Returns only the new keys: what is already in `state` is left alone.
 */
export function initialState(nodes: NodeCollection, state: ScreenState = {}): ScreenState {
  const list = nodeList(nodes);
  const keys = new Set<string>();
  for (const node of list) {
    const si = node.props?.si;
    if (isObject(si) && typeof si.$ === 'string') keys.add(si.$);
  }
  const selects = new Map<string, UINode>();
  for (const node of list) {
    const p = node.props ?? {};
    if (node.component === 'Select' && typeof p.name === 'string' && !p.multiple && !selects.has(p.name)) {
      selects.set(p.name, node);
    }
  }
  const out: ScreenState = {};
  for (const [name, select] of selects) {
    if (!keys.has(name) || name in state) continue;
    const p = select.props ?? {};
    const options = (Array.isArray(p.options) ? (p.options as unknown[]) : []).filter(isObject);
    out[name] = p.required === true || !options.length ? '' : ((options[0].value as Json | undefined) ?? null);
  }
  return out;
}

/** The actions of an event, always as a list (`events` can hold one or several, in order). */
export function actionsOf(spec: Action | Action[] | null | undefined): Action[] {
  if (spec === null || spec === undefined) return [];
  return Array.isArray(spec) ? spec : [spec];
}
