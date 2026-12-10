import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { KeyboardTypeOptions } from 'react-native';
import type { Json, UINode } from '@pacai-ui/lang-core';
import { cellText, textOf } from '../actions.ts';
import type { PacaiTheme } from '../theme.ts';
import type { PacaiComponentProps, PacaiScreenApi } from '../types.ts';

function isEmpty(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === 'string' && !value.trim())
    || (Array.isArray(value) && value.length === 0);
}

/** Si a un `Form` le falta algún campo obligatorio que se ve (uno escondido con `si` no bloquea el envío). */
export function missingRequired(form: UINode, screen: PacaiScreenApi): string[] {
  const missing: string[] = [];
  const seen = new Set<string>();
  const walk = (node: UINode | undefined, depth: number) => {
    if (!node || depth > 12 || seen.has(node.id) || !screen.isVisible(node)) return;
    seen.add(node.id);
    const p = node.props ?? {};
    if ((node.component === 'Input' || node.component === 'Select') && p.required === true
      && typeof p.name === 'string' && isEmpty(screen.state[p.name])) {
      missing.push(p.name);
    }
    for (const id of node.children ?? []) walk(screen.nodes[id], depth + 1);
  };
  walk(form, 0);
  return missing;
}

type Variant = 'primary' | 'secondary' | 'danger';

function ButtonView({ label, variant, disabled, waiting, onPress, theme, hint }: {
  label: string; variant: Variant; disabled: boolean; waiting: boolean; onPress: () => void; theme: PacaiTheme;
  hint?: string;
}) {
  const { colors, radius } = theme;
  const look = variant === 'primary'
    ? { backgroundColor: colors.accent, borderColor: colors.accent, color: colors.accentText }
    : variant === 'danger'
      ? { backgroundColor: colors.surface, borderColor: colors.danger, color: colors.danger }
      : { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text };
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ disabled, busy: waiting }}
      style={({ pressed }) => [styles.button, {
        backgroundColor: look.backgroundColor, borderColor: look.borderColor, borderRadius: radius - 2,
        opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
      }]}
    >
      <Text style={[styles.buttonText, { color: look.color }]}>{label + (waiting ? ' …' : '')}</Text>
    </Pressable>
  );
}

/** `Button`: primary, secondary (por defecto) o danger. Se desactiva con `disabled` o mientras un `send` espera. */
export function Button({ node, props, screen }: PacaiComponentProps) {
  const variant: Variant = props.variant === 'primary' || props.variant === 'danger' ? props.variant : 'secondary';
  return (
    <View style={styles.start}>
      <ButtonView
        label={cellText(props.label, screen.strings)}
        variant={variant}
        disabled={props.disabled === true || screen.pending !== null}
        waiting={screen.pending === node.id}
        onPress={() => screen.emit(node, 'press')}
        theme={screen.theme}
      />
    </View>
  );
}

/** `Form`: sus campos y el botón de enviar, que espera a que estén los obligatorios que se ven. */
export function Form({ node, props, children, screen }: PacaiComponentProps) {
  const missing = missingRequired(node, screen);
  const label = textOf(props.submit_label) || screen.strings.submit;
  return (
    <View style={[styles.form, { borderTopColor: screen.theme.colors.border }]}>
      <View style={styles.fields}>{children}</View>
      <View style={styles.start}>
        <ButtonView
          label={label}
          variant="primary"
          disabled={screen.pending !== null || missing.length > 0}
          waiting={screen.pending === node.id}
          onPress={() => { if (!missingRequired(node, screen).length) screen.emit(node, 'submit'); }}
          theme={screen.theme}
          hint={missing.length ? `${screen.strings.required}: ${missing.join(', ')}` : undefined}
        />
      </View>
    </View>
  );
}

function FieldLabel({ text, required, theme }: { text: string; required: boolean; theme: PacaiTheme }) {
  return (
    <Text style={{ color: theme.colors.muted, fontSize: theme.fontSize.caption }}>
      {text + (required ? ' *' : '')}
    </Text>
  );
}

const KEYBOARD: Record<string, KeyboardTypeOptions> = {
  number: 'decimal-pad',
  email: 'email-address',
  date: 'numbers-and-punctuation',
};

function asText(value: Json | undefined): string {
  if (value === null || value === undefined) return '';
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

/**
 * `Input`: text, number, multiline, email o date. Guarda lo que escribe el usuario en `state[name]`: un `number`
 * como número en cuanto se lee como tal (como la demo web), y una fecha como texto AAAA-MM-DD.
 */
export function Input({ node, props, screen }: PacaiComponentProps) {
  const { colors, fontSize, radius } = screen.theme;
  const name = typeof props.name === 'string' ? props.name : node.id;
  const kind = typeof props.kind === 'string' ? props.kind : 'text';
  const label = textOf(props.label) || name;
  const value = screen.state[name];
  // El borrador: «1.» o «-» todavía no son un número, pero hay que dejar escribirlos.
  const [draft, setDraft] = useState(asText(value));
  useEffect(() => {
    if (kind !== 'number' || Number(draft) !== value) setDraft(asText(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const shown = kind === 'number' ? draft : asText(value);
  const placeholder = textOf(props.placeholder) || (kind === 'date' ? 'YYYY-MM-DD' : undefined);

  return (
    <View style={styles.field}>
      <FieldLabel text={label} required={props.required === true} theme={screen.theme} />
      <TextInput
        value={shown}
        onChangeText={(text) => {
          setDraft(text);
          let next: Json = text;
          if (kind === 'number' && text.trim() !== '' && Number.isFinite(Number(text.replace(',', '.')))) {
            next = Number(text.replace(',', '.'));
          }
          screen.setValue(node, name, next);
        }}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        multiline={kind === 'multiline'}
        keyboardType={KEYBOARD[kind] ?? 'default'}
        autoCapitalize={kind === 'email' ? 'none' : 'sentences'}
        autoCorrect={kind !== 'email'}
        inputMode={kind === 'number' ? 'decimal' : kind === 'email' ? 'email' : 'text'}
        accessibilityLabel={label}
        accessibilityHint={props.required === true ? screen.strings.required : undefined}
        style={[styles.control, {
          color: colors.text, backgroundColor: colors.background, borderColor: colors.border,
          borderRadius: radius - 2, fontSize: fontSize.body,
        }, kind === 'multiline' && styles.multiline]}
      />
    </View>
  );
}

type Option = { value: Json; label: string };

function optionsOf(value: unknown): Option[] {
  if (!Array.isArray(value)) return [];
  return value.filter((o) => typeof o === 'object' && o !== null && !Array.isArray(o))
    .map((o) => {
      const opt = o as Record<string, Json>;
      return { value: opt.value ?? null, label: textOf(opt.label) || cellText(opt.value) };
    });
}

function same(a: unknown, b: unknown): boolean {
  if (typeof a === 'string' && typeof b === 'string') return a.normalize('NFC') === b.normalize('NFC');
  return a === b;
}

/**
 * `Select`: las opciones como píldoras (sin dependencias nativas). Una sola elegida, o varias con `multiple`. Con
 * `required` empieza sin ninguna y el `Form` no se envía hasta elegir; sin `required`, si no hay nada guardado se
 * ve elegida la primera, como en la web y en la app de Mac.
 */
export function Select({ node, props, screen }: PacaiComponentProps) {
  const { colors, fontSize } = screen.theme;
  const name = typeof props.name === 'string' ? props.name : node.id;
  const label = textOf(props.label) || name;
  const multiple = props.multiple === true;
  const options = optionsOf(props.options);
  const current = screen.state[name];
  const chosen = (option: Option, index: number) => {
    if (multiple) return Array.isArray(current) && current.some((c) => same(c, option.value));
    if (current === undefined && props.required !== true) return index === 0;
    return same(current, option.value);
  };
  const choose = (option: Option) => {
    if (multiple) {
      const list = Array.isArray(current) ? current : [];
      const next = list.some((c) => same(c, option.value))
        ? list.filter((c) => !same(c, option.value)) : [...list, option.value];
      screen.setValue(node, name, next);
    } else {
      screen.setValue(node, name, option.value);
    }
  };
  return (
    <View style={styles.field} accessibilityRole={multiple ? undefined : 'radiogroup'} accessibilityLabel={label}>
      <FieldLabel text={label} required={props.required === true} theme={screen.theme} />
      <View style={styles.options}>
        {options.map((option, i) => {
          const on = chosen(option, i);
          return (
            <Pressable
              key={i}
              onPress={() => choose(option)}
              disabled={screen.pending !== null}
              accessibilityRole={multiple ? 'checkbox' : 'radio'}
              accessibilityState={{ checked: on, disabled: screen.pending !== null }}
              accessibilityLabel={option.label}
              style={[styles.option, {
                borderColor: on ? colors.accent : colors.border,
                backgroundColor: on ? colors.accent : colors.background,
              }]}
            >
              <Text style={{ color: on ? colors.accentText : colors.text, fontSize: fontSize.caption + 1 }}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  start: { alignItems: 'flex-start' },
  button: { borderWidth: 1, paddingHorizontal: 14, paddingVertical: 8 },
  buttonText: { fontSize: 14, fontWeight: '500' },
  form: { gap: 12, borderTopWidth: StyleSheet.hairlineWidth * 2, paddingTop: 12 },
  fields: { gap: 12 },
  field: { gap: 4 },
  control: { borderWidth: 1, paddingHorizontal: 10, paddingVertical: 8 },
  multiline: { minHeight: 84, textAlignVertical: 'top' },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  option: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
});
