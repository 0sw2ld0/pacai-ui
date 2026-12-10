import type { ReactNode } from 'react';
import { cellText } from '@pacai-ui/lang-core';
import type { PacaiComponentProps } from '@pacai-ui/react-shared';
import { chartDescription, seriesOf } from '@pacai-ui/react-shared';
export { chartDescription, seriesOf } from '@pacai-ui/react-shared';

const HEIGHT = 180;
const AXIS = 24;

export function Chart({ props, screen }: PacaiComponentProps) {
  const { colors, fontFamily } = screen.theme;
  const font = fontFamily ?? 'system-ui, sans-serif';
  const palette = colors.series.length ? colors.series : [colors.accent];
  const width = 400;
  const series = seriesOf(props.series);
  const labels = (Array.isArray(props.labels) ? props.labels : []).map((l) => cellText(l, screen.strings));
  const kind = props.kind === 'line' || props.kind === 'pie' ? props.kind : 'bar';
  const n = Math.max(labels.length, ...series.map((s) => s.values.length), 1);
  const description = `${screen.strings.chart}. ${chartDescription(series, labels)}`;

  const height = kind === 'pie' ? Math.max(HEIGHT + AXIS, 24 + (series[0]?.values.length ?? 0) * 18) : HEIGHT + AXIS;
  let drawing: ReactNode;
  if (kind === 'pie') {
    const values = series[0]?.values ?? [];
    const total = values.reduce((a, b) => a + Math.max(0, b), 0) || 1;
    const r = HEIGHT / 2 - 4;
    const [cx, cy] = [r + 6, HEIGHT / 2 + 4];
    let angle = -Math.PI / 2;
    drawing = values.map((v, i) => {
      const share = Math.max(0, v) / total;
      const end = angle + share * Math.PI * 2;
      const large = end - angle > Math.PI ? 1 : 0;
      // Una porción que es toda la tarta no se puede dibujar con un solo arco: dos medias.
      const d = share >= 0.9999
        ? `M${cx - r},${cy} A${r},${r} 0 1 1 ${cx + r},${cy} A${r},${r} 0 1 1 ${cx - r},${cy} Z`
        : `M${cx},${cy} L${cx + r * Math.cos(angle)},${cy + r * Math.sin(angle)} `
          + `A${r},${r} 0 ${large} 1 ${cx + r * Math.cos(end)},${cy + r * Math.sin(end)} Z`;
      angle = end;
      const color = palette[i % palette.length];
      const lx = cx + r + 16;
      return (
        <g key={i}>
          {share > 0 ? <path d={d} fill={color} /> : null}
          <rect x={lx} y={10 + i * 18} width={10} height={10} rx={2} fill={color} />
          <text x={lx + 14} y={19 + i * 18} fontSize={11} fill={colors.muted} fontFamily={font}>
            {`${labels[i] ?? i + 1}: ${v}`}
          </text>
        </g>
      );
    });
  } else {
    const max = Math.max(...series.flatMap((s) => s.values), 1);
    const step = width / n;
    const y = (v: number) => HEIGHT - (Math.max(0, v) / max) * (HEIGHT - 10);
    drawing = (
      <>
        <line x1={0} y1={HEIGHT} x2={width} y2={HEIGHT} stroke={colors.border} strokeWidth={1} />
        {series.map((s, j) => {
          const color = palette[j % palette.length];
          if (kind === 'line') {
            const points = s.values.map((v, i) => `${step * i + step / 2},${y(v)}`).join(' ');
            return <polyline key={j} points={points} fill="none" stroke={color} strokeWidth={2.5}
              strokeLinejoin="round" strokeLinecap="round" />;
          }
          const barWidth = (step * 0.7) / series.length;
          return (
            <g key={j}>
              {s.values.map((v, i) => (
                <rect key={i} x={step * i + step * 0.15 + barWidth * j} y={y(v)} width={barWidth}
                  height={HEIGHT - y(v)} rx={2} fill={color} />
              ))}
            </g>
          );
        })}
        {labels.map((label, i) => (
          <text key={i} x={step * i + step / 2} y={HEIGHT + 16} fontSize={11} fill={colors.muted} textAnchor="middle" fontFamily={font}>
            {label}
          </text>
        ))}
      </>
    );
  }

  return (
    <div role="img" aria-label={description}>
      <svg aria-hidden="true" viewBox={`0 0 ${width} ${height}`} style={{ display: 'block', width: '100%', maxWidth: 640 }}>
        {drawing}
      </svg>
      {kind !== 'pie' && (series.length > 1 || (series.length === 1 && series[0].name)) ? (
        <div aria-hidden="true" style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
          {series.map((s, j) => (
            <span key={j} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <span style={{ width: 10, height: 10, borderRadius: 2, background: palette[j % palette.length] }} />
              <span style={{ color: colors.muted, fontSize: 12 }}>{s.name}</span>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
