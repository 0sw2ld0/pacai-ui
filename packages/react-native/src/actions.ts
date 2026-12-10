import type { Json } from '@pacai-ui/lang-core';
import type { PacaiStrings } from './theme.ts';
import { defaultStrings } from './theme.ts';
import type { PacaiAction } from './types.ts';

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
