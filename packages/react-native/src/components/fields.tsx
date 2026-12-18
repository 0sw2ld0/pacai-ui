import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { KeyboardTypeOptions } from 'react-native';
import type { Json } from '@pacai-ui/lang-core';
import { cellText, textOf } from '../actions.ts';
import type { PacaiTheme } from '../theme.ts';
import type { PacaiComponentProps } from '../types.ts';

import { missingRequired, optionsOf, same } from '@pacai-ui/react-shared';
export { missingRequired } from '@pacai-ui/react-shared';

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

/** `Button`: primary, secondary (default) or danger. Disabled by `disabled` or while a `send` is pending. */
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

/** `Form`: its fields and the submit button, which waits until the visible required fields are filled in. */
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
 * `Input`: text, number, multiline, email or date. Saves what the user types in `state[name]`: a `number`
 * as a number as soon as it reads as one (like the web demo), and a date as YYYY-MM-DD text.
 */
export function Input({ node, props, screen }: PacaiComponentProps) {
  const { colors, fontSize, radius } = screen.theme;
  const name = typeof props.name === 'string' ? props.name : node.id;
  const kind = typeof props.kind === 'string' ? props.kind : 'text';
  const label = textOf(props.label) || name;
  const value = screen.state[name];
  // The draft: «1.» or «-» are not numbers yet, but the user must be able to type them.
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

/**
 * `Select`: the options as pills (no native dependencies). A single choice, or several with `multiple`. With
 * `required` it starts with none and the `Form` is not sent until one is chosen; without `required`, if nothing is
 * saved the first one shows as chosen, as on the web and in the Mac app.
 */
export function Select({ node, props, screen }: PacaiComponentProps) {
  const { colors, fontSize } = screen.theme;
  const name = typeof props.name === 'string' ? props.name : node.id;
  const label = textOf(props.label) || name;
  const multiple = props.multiple === true;
  const options = optionsOf(props.options);
  const current = screen.state[name];
  const chosen = (option: ReturnType<typeof optionsOf>[number], index: number) => {
    if (multiple) return Array.isArray(current) && current.some((c) => same(c, option.value));
    if (current === undefined && props.required !== true) return index === 0;
    return same(current, option.value);
  };
  const choose = (option: ReturnType<typeof optionsOf>[number]) => {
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
