/** The ordering operators of `si` (1.5). Their bound is a number or a `YYYY-MM-DD` date. */
export const ORDER = {
  mayor: (a: number | string, b: number | string) => a > b,
  menor: (a: number | string, b: number | string) => a < b,
  desde: (a: number | string, b: number | string) => a >= b,
  hasta: (a: number | string, b: number | string) => a <= b,
};
export const ORDER_KEYS = Object.keys(ORDER) as Array<keyof typeof ORDER>;

/** A `YYYY-MM-DD` date that exists, without surrounding spaces, or null. */
export function dateOf(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : '';
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!parts) return null;
  const [year, month, day] = parts.slice(1).map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
  return day >= 1 && day <= days ? text : null;
}

/** A finite number, also when written as decimal text, or null. Empty is not 0. */
export function numberOf(value: unknown): number | null {
  const text = typeof value === 'string' ? value.trim() : '';
  const number = typeof value === 'number' ? value : /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text) ? Number(text) : NaN;
  return Number.isFinite(number) ? number : null;
}
