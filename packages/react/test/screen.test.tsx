import { useState } from 'react';
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createCatalog, parse, Screens } from '@pacai-ui/lang-core';
import type { ScreenState, UINode } from '@pacai-ui/lang-core';
import { createTheme, PacaiMessage, PacaiScreen, usePacaiStream } from '../src/index.ts';
import type { PacaiAction } from '../src/index.ts';

afterEach(cleanup);
const catalog = createCatalog();
const node = (id: string, component: string, fields: Partial<UINode> = {}): UINode => ({
  id, component, ...fields,
});

it('dibuja un Stack y títulos de texto con elementos DOM, y deja que la app sustituya componentes', () => {
  const nodes = [
    node('root', 'Stack', { props: { direction: 'grid', gap: 'large' }, children: ['title', 'custom', 'missing'] }),
    node('title', 'Text', { props: { text: '<strong>Hola</strong>', style: 'title' } }),
    node('custom', 'Custom', { props: { label: { $: 'message' } }, children: ['title2', 'root'] }),
    node('title2', 'Text', { props: { text: 'Adiós' } }),
  ];
  const { container } = render(<PacaiScreen nodes={nodes} accessibilityLabel="Resultados" placeholders
    defaultState={{ message: 'Etiqueta' }} theme={createTheme({ gap: { large: 32 } })}
    components={{ Custom: ({ props, children }) => <aside aria-label={String(props.label)}>{children}</aside> }} />);
  const region = screen.getByRole('region', { name: 'Resultados' });
  expect(region.firstElementChild).toHaveProperty('style.display', 'grid');
  expect(region.firstElementChild).toHaveProperty('style.gap', '32px');
  expect(screen.getByRole('heading', { name: '<strong>Hola</strong>' }).querySelector('strong')).toBeNull();
  expect(within(screen.getByRole('complementary', { name: 'Etiqueta' })).getByText('Adiós')).toBeTruthy();
  expect(container.querySelector('[aria-hidden=true]')).toBeTruthy();
});

it('ofrece una acción en Card y la expansión del detalle como controles independientes', () => {
  const send = vi.fn();
  render(<PacaiScreen nodes={[node('root', 'Card', {
    props: { title: 'Informe', detail: 'Detalle', tags: ['nuevo'] }, events: { press: { send: 'show' } },
  })]} onAction={send} />);
  const toggle = screen.getByRole('button', { name: 'Ver más' });
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByText('Detalle')).toBeTruthy();
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Informe' }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ name: 'show' }), 'Pulsé «Informe»');
});

it('sólo envía la acción de la fila o tarjeta pulsable más interna', () => {
  const send = vi.fn<(action: PacaiAction) => void>();
  render(<PacaiScreen onAction={send} nodes={[
    node('root', 'Card', { props: { subtitle: 'Exterior' }, children: ['table', 'inner'],
      events: { press: { send: 'outer' } } }),
    node('table', 'Table', { props: { columns: [{ key: 'id' }, { key: 'title' }],
      rows: [{ id: 'T1', title: 'Fila' }] }, events: { row_press: { send: 'row' } } }),
    node('inner', 'Card', { props: { subtitle: 'Interior' }, events: { press: { send: 'inner' } } }),
  ]} />);

  fireEvent.click(screen.getByRole('cell', { name: 'Fila' }));
  fireEvent.click(screen.getByRole('button', { name: 'id: T1, title: Fila' }));
  fireEvent.click(screen.getByText('Interior', { selector: 'span' }));
  fireEvent.click(screen.getByText('Exterior', { selector: 'span' }));
  expect(send.mock.calls.map(([action]) => action.name)).toEqual(['row', 'row', 'inner', 'outer']);
});

it('combina Select, Input, si, filter y search y envía la fila original de una Table escrita a mano', () => {
  const send = vi.fn();
  const row = { id: 'T1', title: 'Login', priority: 'high' };
  const nodes = [
    node('root', 'Stack', { children: ['priority', 'query', 'hint', 'table'] }),
    node('priority', 'Select', { props: { label: 'Prioridad', name: 'priority',
      options: [{ label: 'Todas', value: '' }, { label: 'Alta', value: 'high' }] } }),
    node('query', 'Input', { props: { label: 'Buscar', name: 'q' } }),
    node('hint', 'Text', { props: { si: { $: 'priority', es: 'high' }, text: { $: 'priority' } } }),
    node('table', 'Table', { props: { columns: [{ key: 'title', label: 'Título' }],
      rows: [row, { id: 'T2', title: 'Pago', priority: 'low' }], filter: { $: 'priority', key: 'priority' },
      search: { $: 'q' } }, events: { row_press: { send: 'open', with: ['priority'] } } }),
  ];
  function Controlled() {
    const [state, setState] = useState<ScreenState>({});
    return <PacaiScreen nodes={nodes} view="tickets" rev={2} state={state} onStateChange={setState}
      onAction={send} strings={{ noResults: 'Vacío' }} />;
  }
  render(<Controlled />);
  expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(3);
  expect(screen.queryByText('high')).toBeNull();
  fireEvent.change(screen.getByRole('combobox', { name: 'Prioridad' }), { target: { value: '1' } });
  expect(screen.getByText('high')).toBeTruthy();
  expect(screen.queryByText('Pago')).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: 'Buscar' }), { target: { value: 'nada' } });
  expect(screen.getByText('Vacío')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Buscar'), { target: { value: 'log' } });
  fireEvent.click(screen.getByRole('button', { name: 'Título: Login' }));
  expect(send).toHaveBeenCalledWith({
    view: 'tickets', rev: 2, node: 'table', event: 'row_press', name: 'open', values: { priority: 'high' }, item: row,
  }, 'Elegí «T1 · high · Login»');
});

it('mantiene List y listitem y envía el id desde un botón real', () => {
  const send = vi.fn();
  render(<PacaiScreen nodes={[node('root', 'List', {
    props: { items: [{ id: 'one', title: 'Comprar', subtitle: 'Hoy' }] },
    events: { item_press: { send: 'open' } },
  })]} onAction={send} />);
  const item = within(screen.getByRole('list')).getByRole('listitem');
  fireEvent.click(within(item).getByRole('button', { name: 'Comprar, Hoy' }));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ event: 'item_press', item: 'one' }), 'Elegí «one»');
});

it('muestra vacío un Select opcional sin valor y envía la primera opción al elegirla', () => {
  const send = vi.fn<(action: PacaiAction) => void>();
  const change = vi.fn();
  render(<PacaiScreen onAction={send} onStateChange={change} nodes={[
    node('root', 'Form', { children: ['select'], events: { submit: { send: 'save', with: ['x'] } } }),
    node('select', 'Select', { props: { label: 'Opción', name: 'x', options: [
      { value: 'a', label: 'a' }, { value: 'b', label: 'b' },
    ] } }),
  ]} />);
  const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Opción' });
  const submit = screen.getByRole('button', { name: 'Enviar' });
  expect(select.value).toBe('');
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(submit);
  fireEvent.change(select, { target: { value: '0' } });
  expect(change).toHaveBeenCalledWith({ x: 'a' });
  expect(select.selectedOptions[0].textContent).toBe('a');
  fireEvent.click(submit);
  expect(send.mock.calls.map(([action]) => action.values)).toEqual([{ x: null }, { x: 'a' }]);
});

it('envía un Form válido, aplica set antes de send y evita el doble envío pendiente', async () => {
  let finish!: () => void;
  const send = vi.fn(() => new Promise<void>((done) => { finish = done; }));
  render(<PacaiScreen view="report" rev={3} onAction={send} nodes={[
    node('root', 'Form', { props: { submit_label: 'Crear' }, children: ['name', 'amount', 'cancel', 'hidden'],
      events: { submit: [{ set: { status: 'new' } }, { send: 'create', with: ['name', 'amount', 'status'] }] } }),
    node('name', 'Input', { props: { label: 'Nombre', name: 'name', required: true } }),
    node('amount', 'Input', { props: { label: 'Importe', name: 'amount', kind: 'number' } }),
    node('cancel', 'Button', { props: { label: 'Cancelar' }, events: { press: { send: 'cancel' } } }),
    node('hidden', 'Input', { props: { label: 'Oculto', name: 'hidden', required: true, si: { $: 'show', es: true } } }),
  ]} />);
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Crear' });
  expect(submit.disabled).toBe(true);
  fireEvent.change(screen.getByRole('textbox', { name: 'Nombre' }), { target: { value: 'Ana' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Importe' }), { target: { value: '2,5' } });
  expect(submit.disabled).toBe(false);
  const form = screen.getByRole('form', { name: 'Crear' });
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith({
    view: 'report', rev: 3, node: 'root', event: 'submit', name: 'create', values: { name: 'Ana', amount: 2.5, status: 'new' },
  }, 'Envié el formulario «Crear»');
  expect(submit.disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Cancelar' }).disabled).toBe(true);
  await act(async () => finish());
  expect(submit.disabled).toBe(false);
});

it.each([['bar', 'rect'], ['line', 'polyline'], ['pie', 'path']])('dibuja Chart %s en SVG accesible', (kind, mark) => {
  render(<PacaiScreen nodes={[node('root', 'Chart', {
    props: { kind, labels: ['Enero'], series: [{ name: 'Ventas', values: [8] }] },
  })]} />);
  const graphic = screen.getByRole('img', { name: 'Gráfico. Ventas: Enero 8' });
  expect(graphic.querySelector(`svg ${mark}`)?.namespaceURI).toBe('http://www.w3.org/2000/svg');
});

it('dibuja Image con alt y usa ese texto si se bloquean imágenes remotas', () => {
  const nodes = [node('root', 'Image', { props: { src: 'https://example.test/logo.png', alt: 'Logo' } })];
  const { rerender } = render(<PacaiScreen nodes={nodes} />);
  expect(screen.getByRole('img', { name: 'Logo' }).getAttribute('src')).toBe('https://example.test/logo.png');
  rerender(<PacaiScreen nodes={nodes} remoteImages={false} />);
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.getByText('Logo')).toBeTruthy();
});

it('dibuja Code como texto y conserva sus saltos de línea', () => {
  const code = 'const a = 1;\n<a>';
  const { container } = render(<PacaiScreen nodes={[node('root', 'Code', { props: { language: 'ts', code } })]} />);
  expect(container.querySelector('pre > code')?.textContent).toBe(code);
  expect(container.querySelector('a')).toBeNull();
});

it('publica una pantalla parcial desde una valla dividida y la termina al cerrar', () => {
  const { result } = renderHook(() => usePacaiStream(catalog, { fenced: true }));
  const push = result.current.push;
  act(() => { push('Voy.\n``'); });
  expect(result.current.nodes).toHaveLength(0);
  act(() => { push('`pacai-ui-lang view=demo\nroot Stack\n  hello Text "Hola"\n  later'); });
  expect(result.current.done).toBe(false);
  expect(result.current.text.trim()).toBe('Voy.');
  expect(result.current.attrs).toMatchObject({ view: 'demo' });
  const { rerender } = render(<PacaiScreen nodes={result.current.nodes} />);
  expect(screen.getByText('Hola')).toBeTruthy();
  act(() => { push(' Text "Adiós"\n```\n'); result.current.close(); });
  rerender(<PacaiScreen nodes={result.current.nodes} />);
  expect(screen.getByText('Adiós')).toBeTruthy();
  expect(result.current.done).toBe(true);
  expect(result.current.diagnostics).toEqual([]);
  expect(result.current.push).toBe(push);
});

it('usa el lector 1.2 por defecto y respeta la compatibilidad en el hook de streaming', () => {
  const text = '```pacai-ui-es view=demo root Stack\n  title Text "Hola"\n```';
  const normal = renderHook(() => usePacaiStream(catalog, { fenced: true }));
  const legacy = renderHook(() => usePacaiStream(catalog, { fenced: true, compat: '1.0' }));
  act(() => {
    for (const result of [normal.result, legacy.result]) {
      result.current.push(text);
      result.current.close();
    }
  });
  expect(normal.result.current.nodes.map((item) => item.id)).toEqual(['root', 'title']);
  expect(normal.result.current.repairs).toContain('pacai-ui-es → pacai-ui-lang');
  expect(legacy.result.current.nodes).toEqual([]);
  expect(legacy.result.current.text).toBe(text);
});

it('dibuja PacaiMessage con prosa y vistas y aplica cada mensaje una sola vez', () => {
  const screens = new Screens(catalog);
  const first = 'Mira.\n```pacai-ui-lang view=demo\nroot Text "Primero"\n```\n';
  const patch = '```pacai-ui-lang view=demo\nroot Text "Segundo"\n```\n';
  const { rerender } = render(<PacaiMessage text={first} screens={screens} />);
  expect(screen.getByText('Mira.')).toBeTruthy();
  expect(screen.getByText('Primero')).toBeTruthy();
  rerender(<PacaiMessage text={first} screens={screens} theme="dark" />);
  expect(screens.rev('demo')).toBe(1);
  rerender(<PacaiMessage text={patch} screens={screens} />);
  expect(screen.getByText('Segundo')).toBeTruthy();
  expect(screens.rev('demo')).toBe(2);
});

it('aplica dos mensajes iguales si llevan su messageId, y un cambio sin valla', () => {
  const screens = new Screens(catalog);
  const valla = (texto: string) => '```pacai-ui-lang view=demo\n' + texto + '\n```';
  const { rerender } = render(<PacaiMessage messageId={1} text={valla('root Text "Uno"')} screens={screens} />);
  rerender(<PacaiMessage messageId={2} text={valla('root "Dos"')} screens={screens} />);
  rerender(<PacaiMessage messageId={3} text={'root "Tres"'} screens={screens} />);
  expect(screen.getByText('Tres')).toBeTruthy();
  rerender(<PacaiMessage messageId={4} text={valla('undo')} screens={screens} />);
  expect(screen.getByText('Dos')).toBeTruthy();
  rerender(<PacaiMessage messageId={5} text={valla('undo')} screens={screens} />);
  expect(screen.getByText('Uno')).toBeTruthy();
  expect(screens.rev('demo')).toBe(5);
});

it('si: escribir en un Input numérico enseña u oculta la pieza', () => {
  const { nodes, diagnostics, repairs } = parse(`root Stack
  monto Input "Monto" name=monto kind=number
  aviso Text "Necesita aprobación" si={"$":"monto","desde":500,"hasta":1000}
`, catalog);
  expect([diagnostics, repairs]).toEqual([[], []]);
  render(<PacaiScreen nodes={nodes} />);
  const input = screen.getByLabelText('Monto');
  const seen = ['', '499', '500', '750,5', '1000', '1001', '-', ''].map((value) => {
    fireEvent.change(input, { target: { value } });
    return screen.queryByText('Necesita aprobación') !== null;
  });
  expect(seen).toEqual([false, false, true, true, true, false, false, false]);
});
