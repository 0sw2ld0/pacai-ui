import { useEffect, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createCatalog, Screens } from '@pacai-ui/lang-core';
import type { UINode } from '@pacai-ui/lang-core';
import { englishStrings, PacaiMessage, PacaiScreen } from '../src/index.ts';
import type { PacaiComponentProps, PacaiRenderError } from '../src/index.ts';

// React escribe en la consola cada error que atrapa una barrera.
beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const Barras = ({ props }: PacaiComponentProps) => {
  const { labels, values } = props as { labels: string[]; values: number[] };
  if (labels.length !== values.length) throw new Error(`Faltan valores: ${values.length} de ${labels.length}`);
  return <p>{`barras ${values.join(',')}`}</p>;
};
const pantalla = (values: number[]): UINode[] => [
  { id: 'root', component: 'Stack', children: ['saldo', 'barras', 'nota'] },
  { id: 'saldo', component: 'Text', props: { text: 'Saldo' } },
  { id: 'barras', component: 'Barras', props: { labels: ['Enero', 'Febrero'], values } },
  { id: 'nota', component: 'Text', props: { text: 'Nota' } },
];
const components = { Barras };

it('una pieza que falla deja un aviso en su sitio y el resto de la pantalla y de la app', () => {
  const fallo = vi.fn<(e: PacaiRenderError) => void>();
  const { container } = render(<main><h1>Chat</h1><PacaiScreen nodes={pantalla([1])} components={components} view="cuenta" onRenderError={fallo} /></main>);
  expect(container.textContent).toBe('ChatSaldoNo se pudo mostrar esta parte.Nota');
  expect(screen.getByRole('alert').textContent).toBe('No se pudo mostrar esta parte.');
  expect(fallo.mock.calls).toEqual([[{ view: 'cuenta', id: 'barras', component: 'Barras', error: new Error('Faltan valores: 1 de 2') }]]);
});

it('no necesita onRenderError y el aviso se puede cambiar', () => {
  const { rerender } = render(<PacaiScreen nodes={pantalla([1])} components={components} strings={englishStrings} />);
  expect(screen.getByRole('alert').textContent).toBe('This part could not be shown.');
  rerender(<PacaiScreen nodes={pantalla([1])} components={components} strings={{ failed: 'Sin gráfica' }} />);
  expect(screen.getByRole('alert').textContent).toBe('Sin gráfica');
});

it('se recupera cuando llega una corrección y sólo avisa otra vez de un fallo distinto', () => {
  const fallo = vi.fn();
  const ver = (values: number[]) => <PacaiScreen nodes={pantalla(values)} components={components} onRenderError={fallo} />;
  const { rerender } = render(ver([1]));
  rerender(ver([1]));
  rerender(ver([1]));
  expect(fallo).toHaveBeenCalledTimes(1);
  rerender(ver([1, 2]));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('barras 1,2')).toBeTruthy();
  rerender(ver([1]));
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(fallo).toHaveBeenCalledTimes(1);
  rerender(ver([]));
  expect(fallo).toHaveBeenCalledTimes(2);
});

it.each([
  ['al dibujarse', Barras],
  ['al montar', () => { useEffect(() => { throw new Error('tarde'); }, []); return <p>tarde</p>; }],
])('una app que guarda en su estado un fallo %s no entra en un bucle', (_, Pieza) => {
  let dibujos = 0;
  function App() {
    const [fallos, setFallos] = useState<string[]>([]);
    dibujos++;
    return <><p>{`fallos: ${fallos.length}`}</p>
      <PacaiScreen nodes={pantalla([1])} components={{ Barras: Pieza }} onRenderError={(e) => setFallos((f) => [...f, e.id])} /></>;
  }
  render(<App />);
  expect(screen.getByText('fallos: 1')).toBeTruthy();
  expect(dibujos).toBeLessThan(6);
});

it('un contenedor, la raíz y un error al montar también quedan aislados', () => {
  const Caja = () => { throw new Error('caja'); };
  const Tarde = () => { useEffect(() => { throw new Error('tarde'); }, []); return <p>tarde</p>; };
  const nodes: UINode[] = [
    { id: 'root', component: 'Stack', children: ['a', 'b', 'c'] },
    { id: 'a', component: 'Caja', children: ['dentro'] },
    { id: 'dentro', component: 'Text', props: { text: 'dentro' } },
    { id: 'b', component: 'Tarde' },
    { id: 'c', component: 'Text', props: { text: 'sigue' } },
  ];
  const { container, rerender } = render(<PacaiScreen nodes={nodes} components={{ Caja, Tarde }} />);
  expect(screen.getAllByRole('alert')).toHaveLength(2);
  expect(container.textContent).toContain('sigue');
  rerender(<PacaiScreen nodes={[{ id: 'root', component: 'Caja' }]} components={{ Caja, Tarde }} />);
  expect(container.textContent).toBe('No se pudo mostrar esta parte.');
});

it('al cambiar el estado se prueba otra vez, y los demás campos no pierden lo escrito', () => {
  const Cuenta = ({ screen: s }: PacaiComponentProps) => { if (s.state.nombre !== 'Ana') throw new Error('sin nombre'); return <p>Hola Ana</p>; };
  render(<PacaiScreen components={{ Cuenta }} nodes={[
    { id: 'root', component: 'Stack', children: ['nombre', 'cuenta'] },
    { id: 'nombre', component: 'Input', props: { label: 'Nombre', name: 'nombre' } },
    { id: 'cuenta', component: 'Cuenta' },
  ]} />);
  expect(screen.getByRole('alert')).toBeTruthy();
  const campo = screen.getByRole('textbox') as HTMLInputElement;
  act(() => { fireEvent.change(campo, { target: { value: 'Ana' } }); });
  expect(screen.getByText('Hola Ana')).toBeTruthy();
  expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('Ana');
  expect(screen.getByRole('textbox')).toBe(campo);
});

it('PacaiMessage pasa el aviso con la vista y enseña el de una pantalla en JSON', () => {
  const schema = { type: 'object', properties: {} };
  const catalog = createCatalog({ components: { Rota: { schema, description: 'x' } } as never });
  const fallo = vi.fn();
  const screens = new Screens(catalog);
  render(<PacaiMessage text={'Va:\n```pacai-ui-lang view=cuenta\nroot Stack\n  r Rota\n  t Text "Sigue"\n```'} screens={screens}
    components={{ Rota: () => { throw new Error('rota'); } }} onRenderError={fallo} />);
  expect(screen.getByText('Sigue')).toBeTruthy();
  expect(fallo).toHaveBeenCalledWith(expect.objectContaining({ view: 'cuenta', id: 'r', component: 'Rota' }));
  cleanup();
  render(<PacaiMessage text={'```pacai-ui view=a\n{"id":"root"}\n```'} screens={screens} />);
  expect(screen.getByRole('alert').textContent).toContain('en JSON');
});
