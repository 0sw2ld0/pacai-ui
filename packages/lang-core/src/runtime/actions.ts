import { resolve } from '../runtime.ts';
import type { Json, ScreenState, UINode } from '../types.ts';
import { defaultStrings } from './strings.ts';
import type { PacaiStrings } from './strings.ts';

/**
 * Lo que vuelve al agente cuando el usuario dispara un `send`: el `data` de un bloque `pacai.ui.action/1`
 * (perfil-ui §5). `name` es el nombre del `send` y `values`, los valores del estado que pide su `with` (o todo el
 * estado si no lo lleva). `item` sólo va en `row_press` (la fila pulsada) e `item_press` (el `id` del elemento).
 */
export interface PacaiAction {
  view?: string;
  rev?: number;
  node: string;
  event: string;
  name: string;
  values: Record<string, Json>;
  item?: Json;
}

/** Un valor como se ve en una celda o en un texto: booleanos Sí/No, listas con comas, null y objetos vacíos. */
export function cellText(value: unknown, strings: Pick<PacaiStrings, 'yes' | 'no'> = defaultStrings): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? strings.yes : strings.no;
  if (Array.isArray(value)) return value.map((v) => cellText(v, strings)).join(', ');
  if (typeof value === 'object') return '';
  return String(value);
}

/** El texto de una prop: sólo cadenas y números (lo demás, vacío). */
export function textOf(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

/** Una fila como «T-12 · Alta · Login falla» (sus tres primeras claves en orden alfabético); un id, tal cual. */
function describe(item: Json | undefined): string {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return `«${String(item)}»`;
  const parts = Object.keys(item).sort().slice(0, 3).map((k) => item[k])
    .filter((v) => v !== null && v !== '');
  return '«' + parts.map((v) => cellText(v)).join(' · ') + '»';
}

/**
 * Lo que el usuario «dijo» con una acción: el bloque `text` que va delante de `pacai.ui.action/1`. Es el mismo texto
 * que ponen la demo web y la app de Mac (`ScreenActionRequest.summary`).
 */
export function actionSummary(action: PacaiAction, label: string | null, strings: PacaiStrings = defaultStrings): string {
  const what = `«${label || action.name}»`;
  if (action.event === 'submit') return `${strings.submitted} ${what}`;
  if (action.event === 'row_press' || action.event === 'item_press') {
    return `${strings.chose} ${action.item === undefined ? what : describe(action.item)}`;
  }
  return `${strings.pressed} ${what}`;
}

/** La etiqueta que se ve de un nodo, para el resumen: `label`, `submit_label` o `title`. */
export function labelOf(props: Record<string, unknown>): string | null {
  for (const key of ['label', 'submit_label', 'title']) {
    const v = props[key];
    if (typeof v === 'string' && v) return v;
  }
  return null;
}

const HTTPS = /^https:\/\//i;

/** `open_url` sólo abre enlaces `https:` (perfil-ui §7). */
export function isSafeUrl(url: unknown): url is string {
  return typeof url === 'string' && HTTPS.test(url);
}

const IMAGE = /^(https:\/\/|data:image\/(png|jpeg|gif|webp);base64,)/;

/** `Image.src` y `Card.image`: sólo `https:` o `data:image/png|jpeg|gif|webp`. */
export function isSafeImage(src: unknown): src is string {
  return typeof src === 'string' && IMAGE.test(src);
}
/** Como en el motor y en los demás clientes: más hondo que esto no se dibuja. */
export const MAX_DEPTH = 12;

/** Props que no se leen del estado: no son enlaces aunque lleven `$`. */
const RAW_PROPS = new Set(['si', 'filter', 'search']);

/** Las props con sus enlaces leídos del estado. */
export function resolveProps(node: UINode, state: ScreenState): Record<string, Json | undefined> {
  const out: Record<string, Json | undefined> = {};
  for (const [key, value] of Object.entries(node.props ?? {})) {
    out[key] = RAW_PROPS.has(key) ? value : resolve(value, state);
  }
  return out;
}


/** Arma el envío con el estado que dejaron los `set` anteriores del mismo evento. */
export function prepareScreenAction(node: UINode, event: string, action: { send: string; with?: string[] },
  state: ScreenState, strings: PacaiStrings, { view, rev, item }: Pick<PacaiAction, 'view' | 'rev' | 'item'>) {
  const keys = Array.isArray(action.with) ? action.with : Object.keys(state);
  const values = Object.fromEntries(keys.map((key) => [key, state[key] ?? null]));
  const data: PacaiAction = {
    ...(view !== undefined && { view }), ...(rev !== undefined && { rev }),
    node: node.id, event, name: action.send, values, ...(item !== undefined && { item }),
  };
  return { data, summary: actionSummary(data, labelOf(resolveProps(node, state)), strings) };
}
