import { textOf } from '@pacai-ui/lang-core';

export interface ChartSeries { name: string; values: number[] }

/** Las series que se pueden dibujar: las que tienen `values`, con lo que no es número como 0. */
export function seriesOf(value: unknown): ChartSeries[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((s): s is Record<string, unknown> => typeof s === 'object' && s !== null && Array.isArray((s as { values?: unknown }).values))
    .map((s) => ({
      name: textOf(s.name),
      values: (s.values as unknown[]).map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)),
    }));
}

/** La descripción accesible de un gráfico: «Ventas: 6.2, 6.4; Costes: 3, 4». */
export function chartDescription(series: ChartSeries[], labels: string[]): string {
  return series.map((s) => `${s.name}: ${s.values.map((v, i) => (labels[i] ? `${labels[i]} ${v}` : String(v))).join(', ')}`)
    .join('; ');
}
