// Un react-native mínimo para las pruebas en Node: cada pieza es un elemento anfitrión con su nombre, para leer el
// árbol con react-test-renderer sin Metro, Babel ni un simulador.
import React from 'react';

type Props = Record<string, unknown> & { children?: React.ReactNode };

function host(name: string) {
  const Host = (props: Props) => React.createElement(name, props, props.children);
  Host.displayName = name;
  return Host;
}

export const View = host('View');
export const Text = host('Text');
export const ScrollView = host('ScrollView');
export const TextInput = host('TextInput');
export const Image = host('Image');

export function Pressable({ style, children, ...rest }: Props) {
  const resolved = typeof style === 'function' ? (style as (s: { pressed: boolean }) => unknown)({ pressed: false }) : style;
  return React.createElement('Pressable', { ...rest, style: resolved }, children as React.ReactNode);
}

export const StyleSheet = {
  create: <T,>(styles: T): T => styles,
  hairlineWidth: 0.5,
  flatten: (s: unknown) => s,
};

export const Platform = {
  OS: 'ios',
  select: <T,>(spec: { ios?: T; android?: T; default?: T }): T | undefined => spec.ios ?? spec.default,
};

export const opened: string[] = [];
export const Linking = {
  openURL: async (url: string) => {
    opened.push(url);
    return true;
  },
};

export function useColorScheme(): 'light' | 'dark' {
  return 'light';
}

export type StyleProp<T> = T | T[] | null | undefined | false;
export type ViewStyle = Record<string, unknown>;
export type TextStyle = Record<string, unknown>;
export type KeyboardTypeOptions = string;
