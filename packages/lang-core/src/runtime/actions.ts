import { resolve } from '../runtime.ts';
import type { Json, ScreenState, UINode } from '../types.ts';
import { defaultStrings } from './strings.ts';
import type { PacaiStrings } from './strings.ts';

/**
 * What goes back to the agent when the user fires a `send`: the `data` of a `pacai.ui.action/1` block
 * (perfil-ui §5). `name` is the `send` name and `values` are the state values its `with` asks for (or the whole
 * state if it has none). `item` only goes with `row_press` (the pressed row) and `item_press` (the item's `id`).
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

/** A value as shown in a cell or a text: booleans as Sí/No, lists with commas, null and objects as empty. */
export function cellText(value: unknown, strings: Pick<PacaiStrings, 'yes' | 'no'> = defaultStrings): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? strings.yes : strings.no;
  if (Array.isArray(value)) return value.map((v) => cellText(v, strings)).join(', ');
  if (typeof value === 'object') return '';
  return String(value);
}

/** The text of a prop: only strings and numbers (anything else, empty). */
export function textOf(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

/** A row as «T-12 · Alta · Login falla» (its first three keys in alphabetical order); an id, as is. */
function describe(item: Json | undefined): string {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return `«${String(item)}»`;
  const parts = Object.keys(item).sort().slice(0, 3).map((k) => item[k])
    .filter((v) => v !== null && v !== '');
  return '«' + parts.map((v) => cellText(v)).join(' · ') + '»';
}

/**
 * What the user «said» with an action: the `text` block that goes before `pacai.ui.action/1`. It is the same text
 * the web demo and the Mac app use (`ScreenActionRequest.summary`).
 */
export function actionSummary(action: PacaiAction, label: string | null, strings: PacaiStrings = defaultStrings): string {
  const what = `«${label || action.name}»`;
  if (action.event === 'submit') return `${strings.submitted} ${what}`;
  if (action.event === 'row_press' || action.event === 'item_press') {
    return `${strings.chose} ${action.item === undefined ? what : describe(action.item)}`;
  }
  return `${strings.pressed} ${what}`;
}

/** A node's visible label, for the summary: `label`, `submit_label` or `title`. */
export function labelOf(props: Record<string, unknown>): string | null {
  for (const key of ['label', 'submit_label', 'title']) {
    const v = props[key];
    if (typeof v === 'string' && v) return v;
  }
  return null;
}

const HTTPS = /^https:\/\//i;

/** `open_url` only opens `https:` links (perfil-ui §7). */
export function isSafeUrl(url: unknown): url is string {
  return typeof url === 'string' && HTTPS.test(url);
}

const IMAGE = /^(https:\/\/|data:image\/(png|jpeg|gif|webp);base64,)/;

/** `Image.src` and `Card.image`: only `https:` or `data:image/png|jpeg|gif|webp`. */
export function isSafeImage(src: unknown): src is string {
  return typeof src === 'string' && IMAGE.test(src);
}
/** As in the engine and the other clients: nothing deeper than this is rendered. */
export const MAX_DEPTH = 12;

/** Props that are not read from the state: they are not bindings even if they carry `$`. */
const RAW_PROPS = new Set(['si', 'filter', 'search']);

/** The props with their bindings read from the state. */
export function resolveProps(node: UINode, state: ScreenState): Record<string, Json | undefined> {
  const out: Record<string, Json | undefined> = {};
  for (const [key, value] of Object.entries(node.props ?? {})) {
    out[key] = RAW_PROPS.has(key) ? value : resolve(value, state);
  }
  return out;
}


/** Builds the send with the state left by the earlier `set` actions of the same event. */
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
