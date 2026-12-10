import { cellText, isSafeImage, textOf } from '@pacai-ui/lang-core';
import type { PacaiComponentProps } from '@pacai-ui/react-shared';

export function Text({ props, screen }: PacaiComponentProps) {
  const { colors, fontSize } = screen.theme;
  const text = cellText(props.text, screen.strings);
  if (props.style === 'title') return <h2 style={{ fontSize: fontSize.title, margin: 0 }}>{text}</h2>;
  if (props.style === 'subtitle') return <h3 style={{ fontSize: fontSize.subtitle, margin: 0 }}>{text}</h3>;
  const small = props.style === 'caption' || props.style === 'muted';
  return <p style={{ margin: 0, whiteSpace: 'pre-wrap', fontSize: small ? fontSize.caption : fontSize.body,
    color: small ? colors.muted : colors.text }}>{text}</p>;
}

export function Image({ props, screen }: PacaiComponentProps) {
  const { colors, fontSize, radius } = screen.theme;
  const alt = textOf(props.alt);
  if (!isSafeImage(props.src) || (!screen.remoteImages && props.src.startsWith('https:'))) {
    return alt ? <span style={{ color: colors.muted, fontSize: fontSize.caption }}>{alt}</span> : null;
  }
  return <img src={props.src} alt={alt} style={{ display: 'block', maxWidth: '100%', borderRadius: radius - 2 }} />;
}

export function Code({ props, screen }: PacaiComponentProps) {
  const { colors, monoFontFamily, radius } = screen.theme;
  const language = textOf(props.language);
  return (
    <div style={{ padding: '10px 12px', border: `1px solid ${colors.border}`, borderRadius: radius - 2,
      background: colors.background, minWidth: 0 }}>
      {language && <span style={{ color: colors.muted, fontSize: 11 }}>{language}</span>}
      <pre tabIndex={0} aria-label={language || undefined} style={{ margin: 0, overflowX: 'auto', fontSize: 13 }}>
        <code style={{ fontFamily: monoFontFamily }}>{textOf(props.code)}</code>
      </pre>
    </div>
  );
}

export function Metric({ props, screen }: PacaiComponentProps) {
  const { colors, fontSize, radius } = screen.theme;
  return (
    <dl style={{ margin: 0, padding: '10px 14px', border: `1px solid ${colors.border}`, borderRadius: radius,
      background: colors.surface }}>
      <dt style={{ color: colors.muted }}>{cellText(props.label, screen.strings)}</dt>
      <dd style={{ margin: 0, fontSize: fontSize.metric, fontWeight: 600 }}>{cellText(props.value, screen.strings)}</dd>
      {props.detail != null && <dd style={{ margin: 0, color: colors.muted }}>{cellText(props.detail, screen.strings)}</dd>}
    </dl>
  );
}
