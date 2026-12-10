import { useEffect, useId, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { cellText, textOf } from '@pacai-ui/lang-core';
import { missingRequired, optionsOf, same } from '@pacai-ui/react-shared';
import type { PacaiComponentProps, PacaiTheme } from '@pacai-ui/react-shared';

function buttonStyle(theme: PacaiTheme, variant: unknown, disabled: boolean): CSSProperties {
  const { colors, radius } = theme;
  const primary = variant === 'primary';
  const danger = variant === 'danger';
  return {
    background: primary ? colors.accent : colors.surface,
    color: primary ? colors.accentText : danger ? colors.danger : colors.text,
    border: `1px solid ${primary ? colors.accent : danger ? colors.danger : colors.border}`,
    borderRadius: radius - 2, font: 'inherit', padding: '8px 14px', opacity: disabled ? 0.5 : 1,
    cursor: disabled ? 'default' : 'pointer', alignSelf: 'start',
  };
}

export function Button({ node, props, screen }: PacaiComponentProps) {
  const label = cellText(props.label, screen.strings);
  const disabled = props.disabled === true || screen.pending !== null;
  const waiting = screen.pending === node.id;
  return <button type="button" disabled={disabled} aria-busy={waiting} aria-label={label || node.id}
    style={buttonStyle(screen.theme, props.variant, disabled)}
    onClick={() => screen.emit(node, 'press')}>{label}{waiting && ' …'}</button>;
}

export function Form({ node, props, children, screen }: PacaiComponentProps) {
  const label = textOf(props.submit_label) || screen.strings.submit;
  const missing = missingRequired(node, screen);
  const disabled = screen.pending !== null || missing.length > 0;
  const waiting = screen.pending === node.id;
  const hint = useId();
  return <form aria-label={label} noValidate onSubmit={(event) => {
    event.preventDefault();
    if (!disabled) screen.emit(node, 'submit');
  }} style={{ display: 'grid', gap: 12, paddingTop: 12, borderTop: `1px solid ${screen.theme.colors.border}` }}>
    {children}
    <button type="submit" disabled={disabled} aria-busy={waiting} aria-label={label}
      aria-describedby={missing.length ? hint : undefined}
      style={{ ...buttonStyle(screen.theme, 'primary', disabled), justifySelf: 'start' }}>{label}{waiting && ' …'}</button>
    {missing.length > 0 && <small id={hint} style={{ color: screen.theme.colors.muted }}>
      {screen.strings.required} · {missing.join(', ')}
    </small>}
  </form>;
}

function Field({ id, label, required, theme, children }: {
  id: string; label: string; required: boolean; theme: PacaiTheme; children: ReactNode;
}) {
  return <div style={{ display: 'grid', gap: 4 }}>
    <label htmlFor={id} style={{ color: theme.colors.muted, fontSize: theme.fontSize.caption }}>
      {label}{required && <span aria-hidden="true"> *</span>}
    </label>
    {children}
  </div>;
}

function controlStyle({ colors, radius }: PacaiTheme): CSSProperties {
  return { color: colors.text, background: colors.background, border: `1px solid ${colors.border}`,
    borderRadius: radius - 2, padding: '8px 10px', minWidth: 0, font: 'inherit' };
}

export function Input({ node, props, screen }: PacaiComponentProps) {
  const id = useId();
  const name = typeof props.name === 'string' ? props.name : node.id;
  const label = textOf(props.label) || name;
  const required = props.required === true;
  const value = screen.state[name];
  const number = props.kind === 'number';
  const [draft, setDraft] = useState(() => textOf(value));
  useEffect(() => {
    setDraft((previous) => number && previous.trim() && Number(previous.replace(',', '.')) === value
      ? previous : textOf(value));
  }, [number, value]);
  const control = {
    id, name, required, value: number ? draft : textOf(value),
    placeholder: textOf(props.placeholder) || undefined, style: controlStyle(screen.theme),
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const text = event.currentTarget.value;
      const parsed = Number(text.replace(',', '.'));
      setDraft(text);
      screen.setValue(node, name, number && text.trim() !== '' && Number.isFinite(parsed) ? parsed : text);
    },
  };
  return <Field id={id} label={label} required={required} theme={screen.theme}>
    {props.kind === 'multiline' ? <textarea rows={3} {...control} /> : <input {...control}
      type={props.kind === 'email' || props.kind === 'date' ? props.kind : 'text'}
      inputMode={number ? 'decimal' : undefined} />}
  </Field>;
}

export function Select({ node, props, screen }: PacaiComponentProps) {
  const id = useId();
  const name = typeof props.name === 'string' ? props.name : node.id;
  const label = textOf(props.label) || name;
  const required = props.required === true;
  const multiple = props.multiple === true;
  const options = optionsOf(props.options);
  const current = screen.state[name];
  const selected = options.findIndex((option) => same(current, option.value));
  const singleValue = selected >= 0 ? String(selected) : current === undefined && !required && options.length ? '0' : '';
  const multipleValues = options.flatMap((option, index) => Array.isArray(current) && current.some((v) => same(v, option.value))
    ? [String(index)] : []);
  return <Field id={id} label={label} required={required} theme={screen.theme}>
    <select id={id} name={name} required={required} multiple={multiple} value={multiple ? multipleValues : singleValue}
      disabled={screen.pending !== null} style={controlStyle(screen.theme)} onChange={(event) => {
        const values = Array.from(event.currentTarget.selectedOptions, ({ value }) => options[Number(value)]?.value ?? null);
        screen.setValue(node, name, multiple ? values : values[0] ?? null);
      }}>
      {!multiple && <option value="" disabled hidden />}
      {options.map((option, index) => <option key={index} value={index}>{option.label}</option>)}
    </select>
  </Field>;
}
