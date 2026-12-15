/**
 * Tiempo de ejecución de pacai.ui/1 para renderizadores. La especificación 1.0 describe el estado, las
 * referencias, la visibilidad y los filtros en sus secciones 4 y 5.
 */
import type { Action, Json, ScreenState, UINode } from './types.ts';
import { ORDER, ORDER_KEYS, dateOf, numberOf } from './runtime/condition.ts';

/** Los nodos de una pantalla, como lista o como mapa id → nodo. */
export type NodeCollection = UINode[] | Record<string, UINode> | Map<string, UINode>;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `{"$": "clave"}` y nada más: un enlace al estado. `si` (`$` y `es`) y `filter` (`$` y `key`) no lo son. */
export function isRef(value: unknown): value is { $: string } {
  return isObject(value) && typeof value.$ === 'string' && Object.keys(value).length === 1;
}

function nodeList(nodes: NodeCollection | undefined | null): UINode[] {
  if (!nodes) return [];
  if (Array.isArray(nodes)) return nodes;
  if (nodes instanceof Map) return [...nodes.values()];
  return Object.values(nodes);
}

/** Lee un valor del estado mediante un enlace directo, sin recorrer listas ni objetos. */
function read(value: unknown, state: ScreenState): unknown {
  return isRef(value) ? state[value.$] : value;
}

/**
 * Un valor con sus enlaces `{"$": "clave"}` leídos del estado, también dentro de listas y objetos. Una clave que
 * el estado no tiene se lee como `null`.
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

/** Igualdad de `si`: los textos en NFC (`café` precompuesto y `cafe`+U+0301 son lo mismo); lo demás, idéntico. */
function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'string' && typeof b === 'string') return a.normalize('NFC') === b.normalize('NFC');
  return a === b;
}

/** Si el campo guarda ese valor. Un número se compara como número: el estado puede tenerlo como texto. */
function storesValue(value: unknown, expected: unknown): boolean {
  return typeof expected === 'number' ? numberOf(value) === expected : sameValue(value, expected);
}

/**
 * Si se ve el nodo (con sus hijos) según su `si`, que lee `state[$]`: `es` y `no` lo comparan con un texto o un número; `mayor`,
 * `menor`, `desde` y `hasta`, con números o fechas, y se cumplen todos. Con el campo vacío o con un valor que no se
 * puede comparar sólo se cumple `no`. Sin `si`, o con uno que no se puede leer, se ve siempre.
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
 * Un valor de fila o de estado como texto que se compara: NFC, sin espacios en los bordes y en
 * minúsculas; los booleanos `true`/`false`; los enteros sin decimales. Lo que no es escalar, vacío.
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
 * Los índices de las filas de una `Table` (`rows`) o de los elementos de una `List` (`items`) que se ven con el
 * estado:
 *
 * - `filter={"$":"k","key":"col"}` (sólo `Table`): la fila se ve si su columna `col` vale lo que guarda `k`, o la
 *   etiqueta de esa opción en el `Select` de `name` k (para eso hacen falta los `nodes` de la pantalla). Sin nada
 *   elegido (vacío, null o lista vacía) se ven todas; con varias elegidas, las que valen cualquiera.
 * - `search={"$":"k"}` (`Table` y `List`): la fila se ve si el texto de `k` está dentro de alguna de sus columnas
 *   (en una `List`, del `title` o del `subtitle`). Vacío: todas.
 *
 * Se compara con `plain`.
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
 * Un `Select` del que depende un `si` parte de su primera opción si aún no tiene valor en `state`.
 * Parte de un valor vacío si es `required` o no tiene opciones. Sólo cuenta el primer
 * `Select` de una sola opción que escribe cada clave. Un `Input` no tiene valor de partida: sin nada escrito, sus
 * condiciones de orden no se cumplen. Devuelve sólo las claves nuevas: lo que ya está en `state` no se toca.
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

/** Las acciones de un evento, siempre como lista (en `events` puede ir una sola o varias, en orden). */
export function actionsOf(spec: Action | Action[] | null | undefined): Action[] {
  if (spec === null || spec === undefined) return [];
  return Array.isArray(spec) ? spec : [spec];
}
