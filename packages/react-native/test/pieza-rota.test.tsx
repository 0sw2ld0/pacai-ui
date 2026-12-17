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
const pantalla = (values: number[]): UINode[] => [
  { id: 'root', component: 'Stack', children: ['saldo', 'barras', 'nota'] },
  { id: 'saldo', component: 'Text', props: { text: 'Saldo' } },
  { id: 'barras', component: 'Barras', props: { labels: ['Enero', 'Febrero'], values } },
  { id: 'nota', component: 'Text', props: { text: 'Nota' } },
];

it('una pieza que falla deja un aviso, el resto sigue y se recupera al corregirse', () => {
  const fallo = vi.fn();
  const ver = (values: number[]) => <PacaiScreen nodes={pantalla(values)} components={{ Barras }} view="cuenta" onRenderError={fallo} />;
  let r!: ReactTestRenderer;
  act(() => { r = TestRenderer.create(ver([1])); });
  const visto = () => JSON.stringify(r.toJSON());
  for (const texto of ['Saldo', 'No se pudo mostrar esta parte.', 'Nota']) expect(visto()).toContain(texto);
  expect(r.root.findAll((n) => (n.type as unknown) === 'Text' && n.props.accessibilityRole === 'alert')).toHaveLength(1);
  expect(fallo.mock.calls).toEqual([[{ view: 'cuenta', id: 'barras', component: 'Barras', error: new Error('faltan valores') }]]);
  act(() => { r.update(ver([1, 2])); });
  expect(visto()).not.toContain('No se pudo mostrar');
});
