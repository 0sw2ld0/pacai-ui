import React, { act } from 'react';
import TestRenderer from 'react-test-renderer';
import type { ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { UINode } from '@pacai-ui/lang-core';
import { PacaiScreen } from '../src/PacaiScreen';
import type { PacaiComponentProps } from '../src/types';

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

const Barras = ({ props }: PacaiComponentProps) => {
  if ((props.labels as string[]).length !== (props.values as number[]).length) throw new Error('faltan valores');
  return null;
};
const screen = (values: number[]): UINode[] => [
  { id: 'root', component: 'Stack', children: ['saldo', 'barras', 'nota'] },
  { id: 'saldo', component: 'Text', props: { text: 'Saldo' } },
  { id: 'barras', component: 'Barras', props: { labels: ['Enero', 'Febrero'], values } },
  { id: 'nota', component: 'Text', props: { text: 'Nota' } },
];

it('una pieza que falla deja un aviso, el resto sigue y se recupera al corregirse', () => {
  const failure = vi.fn();
  const view = (values: number[]) => <PacaiScreen nodes={screen(values)} components={{ Barras }} view="cuenta" onRenderError={failure} />;
  let r!: ReactTestRenderer;
  act(() => { r = TestRenderer.create(view([1])); });
  const visto = () => JSON.stringify(r.toJSON());
  for (const text of ['Saldo', 'No se pudo mostrar esta parte.', 'Nota']) expect(visto()).toContain(text);
  expect(r.root.findAll((n) => (n.type as unknown) === 'Text' && n.props.accessibilityRole === 'alert')).toHaveLength(1);
  expect(failure.mock.calls).toEqual([[{ view: 'cuenta', id: 'barras', component: 'Barras', error: new Error('faltan valores') }]]);
  act(() => { r.update(view([1, 2])); });
  expect(visto()).not.toContain('No se pudo mostrar');
});
