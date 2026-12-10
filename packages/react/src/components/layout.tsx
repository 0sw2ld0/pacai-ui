import { useState } from 'react';
import { isSafeImage, textOf } from '@pacai-ui/lang-core';
import { withAlpha } from '@pacai-ui/react-shared';
import type { PacaiComponentProps } from '@pacai-ui/react-shared';

export function Stack({ props, children, screen }: PacaiComponentProps) {
  const size = props.gap === 'small' || props.gap === 'large' || props.gap === 'none' ? props.gap : 'medium';
  const gap = screen.theme.gap[size];
  if (props.direction === 'grid') {
    return <div style={{ display: 'grid', gap,
      gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${screen.theme.gridMinWidth}px), 1fr))` }}>{children}</div>;
  }
  return <div style={{ display: 'flex', flexDirection: props.direction === 'horizontal' ? 'row' : 'column',
    flexWrap: props.direction === 'horizontal' ? 'wrap' : 'nowrap', gap, minWidth: 0 }}>{children}</div>;
}

export function Card({ node, props, children, screen }: PacaiComponentProps) {
  const { colors, fontSize, radius } = screen.theme;
  const [open, setOpen] = useState(false);
  const title = textOf(props.title);
  const subtitle = textOf(props.subtitle);
  const meta = textOf(props.meta);
  const detail = textOf(props.detail);
  const tags = Array.isArray(props.tags) ? props.tags.map(textOf).filter(Boolean).slice(0, 8) : [];
  const image = isSafeImage(props.image) && (screen.remoteImages || !props.image.startsWith('https:')) ? props.image : null;
  const pressable = node.events?.press !== undefined;
  const activate = pressable && screen.pending === null ? () => screen.emit(node, 'press') : undefined;
  return (
    <article onClick={activate && ((event) => {
      const target = event.target;
      if (target instanceof Element && !target.closest('button, input, select, textarea, a, label, summary, [role="button"]')) {
        event.stopPropagation();
        activate();
      }
    })} style={{ display: 'grid', gap: 6, padding: 14, border: `1px solid ${colors.border}`,
      borderRadius: radius, background: colors.surface, minWidth: 0, cursor: activate ? 'pointer' : undefined }}>
      {image && <img src={image} alt="" style={{ width: '100%', aspectRatio: '16 / 9', objectFit: 'cover', borderRadius: radius - 2 }} />}
      {meta && <span style={{ color: colors.accent, fontSize: 12, textTransform: 'uppercase' }}>{meta}</span>}
      {(title || pressable) && <h3 style={{ margin: 0, fontSize: fontSize.subtitle }}>
        {pressable ? <button type="button" disabled={screen.pending !== null} aria-busy={screen.pending === node.id}
          onClick={(event) => { event.stopPropagation(); activate?.(); }}
          style={{ background: 'transparent', border: 0, padding: 0, color: colors.accent, textDecoration: 'underline',
            font: 'inherit', textAlign: 'start' }}>{title || subtitle || node.id}</button> : title}
      </h3>}
      {subtitle && <span style={{ color: colors.muted, fontSize: fontSize.caption }}>{subtitle}</span>}
      {tags.length > 0 && <ul style={{ display: 'flex', flexWrap: 'wrap', gap: 4, padding: 0, margin: 0, listStyle: 'none' }}>
        {tags.map((tag, index) => <li key={index} style={{ borderRadius: 999, padding: '2px 8px',
          background: withAlpha(colors.accent, 0.14), fontSize: 12 }}>{tag}</li>)}
      </ul>}
      {detail && <div>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
          style={{ color: colors.accent, border: 0, padding: 0, background: 'transparent', font: 'inherit' }}>
          {open ? screen.strings.showLess : screen.strings.showMore}
        </button>
        {open && <p style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>{detail}</p>}
      </div>}
      {children}
    </article>
  );
}
