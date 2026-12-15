/** Los operadores de orden de `si` (1.5). Su límite es un número o una fecha `AAAA-MM-DD`. */
export const ORDER = {
  mayor: (a: number | string, b: number | string) => a > b,
  menor: (a: number | string, b: number | string) => a < b,
  desde: (a: number | string, b: number | string) => a >= b,
  hasta: (a: number | string, b: number | string) => a <= b,
};
export const ORDER_KEYS = Object.keys(ORDER) as Array<keyof typeof ORDER>;

/** Una fecha `AAAA-MM-DD` que existe, sin espacios en los bordes, o null. */
export function dateOf(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : '';
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!parts) return null;
  const [year, month, day] = parts.slice(1).map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
  return day >= 1 && day <= days ? text : null;
}

/** Un número finito, también escrito como texto decimal, o null. Lo vacío no es 0. */
export function numberOf(value: unknown): number | null {
  const text = typeof value === 'string' ? value.trim() : '';
  const number = typeof value === 'number' ? value : /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) ? Number(text) : NaN;
  return Number.isFinite(number) ? number : null;
}
