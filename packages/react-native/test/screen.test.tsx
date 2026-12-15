import React, { act } from 'react';
import TestRenderer from 'react-test-renderer';
import type { ReactTestInstance, ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';
import { createCatalog, parse } from '@pacai-ui/lang-core';
import type { Json, ToolProvider, UINode } from '@pacai-ui/lang-core';
import { PacaiScreen } from '../src/PacaiScreen';
import type { PacaiScreenProps } from '../src/PacaiScreen';
import { opened } from './mocks/react-native';
import type { PacaiComponentProps } from '../src/types';

const is = (n: ReactTestInstance, name: string) => (n.type as unknown) === name;

function render(props: PacaiScreenProps): ReactTestRenderer {
  let renderer!: ReactTestRenderer;
  act(() => { renderer = TestRenderer.create(<PacaiScreen {...props} />); });
  return renderer;
}

/** Todo el texto que se ve, en orden. */
function texts(renderer: ReactTestRenderer): string[] {
  return renderer.root.findAll((n) => is(n, 'Text') || is(n, 'SvgText'))
    .filter((n) => !n.findAll((c) => c !== n && (is(c, 'Text') || is(c, 'SvgText'))).length)
    .map((n) => React.Children.toArray(n.props.children).join(''));
}

function pressable(renderer: ReactTestRenderer, label: string): ReactTestInstance {
  return renderer.root.find((n) => is(n, 'Pressable') && n.props.accessibilityLabel === label);
}

function press(renderer: ReactTestRenderer, label: string) {
  act(() => { pressable(renderer, label).props.onPress(); });
}

function type(renderer: ReactTestRenderer, label: string, text: string) {
  const input = renderer.root.find((n) => is(n, 'TextInput') && n.props.accessibilityLabel === label);
  act(() => { input.props.onChangeText(text); });
}

const TICKETS: UINode[] = [
  { id: 'root', component: 'Stack', children: ['title', 'prio', 'q', 'table'] },
  { id: 'title', component: 'Text', props: { text: 'Open tickets', style: 'title' } },
  { id: 'prio', component: 'Select', props: { name: 'prio', label: 'Priority', options: [
    { value: '', label: 'All' }, { value: 'High', label: 'High' }, { value: 'Low', label: 'Low' }] } },
  { id: 'q', component: 'Input', props: { name: 'q', label: 'Search' } },
  { id: 'table', component: 'Table', props: {
    columns: [{ key: 'id', label: 'Id' }, { key: 'title', label: 'Title' }, { key: 'priority', label: 'Priority' }],
    rows: [
      { id: 'T-1', title: 'Login fails', priority: 'High' },
      { id: 'T-2', title: 'Typo on pricing page', priority: 'Low' },
      { id: 'T-3', title: 'Checkout error', priority: 'High' },
    ],
    filter: { $: 'prio', key: 'priority' }, search: { $: 'q' } },
    events: { row_press: { send: 'open_ticket' } } },
];

describe('PacaiScreen', () => {
  it('dibuja su catálogo en un entorno sin Object.hasOwn', () => {
    const hasOwn = Object.hasOwn;
    let renderer: ReactTestRenderer;
    try {
      Object.defineProperty(Object, 'hasOwn', { value: undefined });
      renderer = render({ nodes: [
        { id: 'root', component: 'Stack', children: ['inherited', 'title'] },
        { id: 'inherited', component: 'constructor' },
        { id: 'title', component: 'Text', props: { text: 'Hola' } },
      ] });
    } finally {
      Object.defineProperty(Object, 'hasOwn', { value: hasOwn });
    }
    expect(texts(renderer)).toEqual(['Hola']);
    act(() => renderer.unmount());
  });

  it('dibuja desde root y filtra la tabla con filter y search', () => {
    const r = render({ nodes: TICKETS });
    expect(texts(r)).toContain('Open tickets');
    expect(texts(r)).toEqual(expect.arrayContaining(['T-1', 'T-2', 'T-3']));
    press(r, 'High');
    expect(texts(r)).not.toContain('T-2');
    expect(texts(r)).toEqual(expect.arrayContaining(['T-1', 'T-3']));
    type(r, 'Search', 'checkout');
    expect(texts(r)).not.toContain('T-1');
    expect(texts(r)).toContain('T-3');
    type(r, 'Search', 'nothing like this');
    expect(texts(r)).toContain('Sin resultados');
  });

  it('row_press manda la fila entera en item, con el resumen de la web', () => {
    const onAction = vi.fn();
    const r = render({ nodes: TICKETS, onAction, view: 'tickets', rev: 3 });
    press(r, 'Id: T-2, Title: Typo on pricing page, Priority: Low');
    expect(onAction).toHaveBeenCalledTimes(1);
    const [action, summary] = onAction.mock.calls[0];
    expect(action).toEqual({ view: 'tickets', rev: 3, node: 'table', event: 'row_press', name: 'open_ticket',
      values: {}, item: { id: 'T-2', title: 'Typo on pricing page', priority: 'Low' } });
    expect(summary).toBe('Elegí «T-2 · Low · Typo on pricing page»');
  });

  it('combina argumentos de la fila y de un Select con nombres distintos', async () => {
    const str = { type: 'string' };
    const catalog = createCatalog({ tools: { assign: { kind: 'mutation', description: 'Asignar',
      inputSchema: { type: 'object', properties: { id: str, assignee: str },
        required: ['id', 'assignee'], additionalProperties: false }, outputSchema: true,
    } } });
    const { nodes, diagnostics } = parse([
      'root Stack',
      '  selected Select "Asignar a" name=asignado_a options=[{"value":"ana","label":"Ana"}]',
      '  tickets Table columns=[{"key":"ticket_id","label":"Ticket"}] rows=[{"ticket_id":"T-1"}] @row_press={"call":"assign","fromItem":{"id":"ticket_id"},"with":{"assignee":"asignado_a"}}',
    ].join('\n'), catalog, '1.1');
    expect(diagnostics).toEqual([]);
    const provider = vi.fn<ToolProvider>().mockResolvedValue(true);
    const r = render({ nodes, catalog, version: '1.1', toolProvider: provider });
    press(r, 'Ana');
    await act(async () => { pressable(r, 'Ticket: T-1').props.onPress(); });
    expect(provider).toHaveBeenCalledTimes(1);
    expect(provider.mock.calls[0][0]).toMatchObject({ name: 'assign', args: { id: 'T-1', assignee: 'ana' } });
    act(() => r.unmount());
  });

  it('un componente propio con dos consultas: carga, valor, cambio del Select y error', async () => {
    const str = { type: 'string' };
    const catalog = createCatalog({
      components: { Balance: { positional: 'label', queries: ['value', 'detail'], props: { type: 'object',
        properties: { label: str, value: { type: 'number' }, detail: str }, required: ['label', 'value'], additionalProperties: false } } },
      tools: { account: { kind: 'query', description: 'Cuenta', outputSchema: { type: 'object' },
        inputSchema: { type: 'object', properties: { id: str }, required: ['id'], additionalProperties: false } } },
    });
    const { nodes, diagnostics } = parse([
      'root Stack',
      '  acc Select "Cuenta" name=account options=[{"value":"a1","label":"Principal"},{"value":"a2","label":"Ahorros"}]',
      '  b Balance "Saldo" value={"tool":"account","args":{"id":"$account"},"field":"available"} detail={"tool":"account","args":{"id":"$account"},"field":"currency"}',
    ].join('\n'), catalog, '1.1');
    expect(diagnostics).toEqual([]);
    const Balance = ({ props }: PacaiComponentProps) => <>{React.createElement('Text', null, `${(props.value as number).toFixed(2)} ${String(props.detail)}`)}</>;
    let responder!: (value: Json) => void;
    const provider = vi.fn<ToolProvider>(() => new Promise((ok) => { responder = ok; }));
    const r = render({ nodes, catalog, version: '1.1', toolProvider: provider, components: { Balance }, defaultState: { account: 'a1' } });
    expect(texts(r)).toContain('Cargando…');
    await act(async () => { responder({ available: 10, currency: 'PEN' }); });
    expect(texts(r)).toContain('10.00 PEN');
    press(r, 'Ahorros');
    expect(texts(r)).toContain('Cargando…');
    expect(texts(r)).not.toContain('10.00 PEN');
    await act(async () => { responder({ available: 7 }); });
    expect(texts(r)).toContain('El resultado de «account» no trae el campo «currency».');
    expect(provider.mock.calls.map(([request]) => request.args)).toEqual([{ id: 'a1' }, { id: 'a2' }]);
    act(() => r.unmount());
  });

  it('si: un panel por opción, empezando por la primera', () => {
    const nodes: UINode[] = [
      { id: 'root', component: 'Stack', children: ['quarter', 'q1', 'q2'] },
      { id: 'quarter', component: 'Select', props: { name: 'quarter', label: 'Quarter',
        options: [{ value: 'q1', label: 'Q1' }, { value: 'q2', label: 'Q2' }] } },
      { id: 'q1', component: 'Stack', props: { si: { $: 'quarter', es: 'q1' } }, children: ['m1'] },
      { id: 'm1', component: 'Metric', props: { label: 'Revenue', value: '$1.2M', detail: 'Q1' } },
      { id: 'q2', component: 'Stack', props: { si: { $: 'quarter', es: 'q2' } }, children: ['m2'] },
      { id: 'm2', component: 'Metric', props: { label: 'Revenue', value: '$1.5M' } },
    ];
    const r = render({ nodes });
    expect(texts(r)).toContain('$1.2M');
    expect(texts(r)).not.toContain('$1.5M');
    press(r, 'Q2');
    expect(texts(r)).toContain('$1.5M');
    expect(texts(r)).not.toContain('$1.2M');
  });

  it('si: escribir en un Input numérico enseña u oculta la pieza', () => {
    const { nodes, diagnostics, repairs } = parse(`root Stack
  monto Input "Monto" name=monto kind=number
  aviso Text "Necesita aprobación" si={"$":"monto","mayor":1000}
`, createCatalog());
    expect([diagnostics, repairs]).toEqual([[], []]);
    const r = render({ nodes });
    const seen = ['', '1000', '1000,5', '-', '2000', ''].map((text) => {
      type(r, 'Monto', text);
      return texts(r).includes('Necesita aprobación');
    });
    expect(seen).toEqual([false, false, true, false, true, false]);
  });

  it('un Form no se envía hasta tener sus obligatorios, y manda los valores de with', () => {
    const onAction = vi.fn();
    const nodes: UINode[] = [
      { id: 'root', component: 'Form', props: { submit_label: 'Send' }, children: ['email', 'kind', 'msg', 'n'],
        events: { submit: { send: 'contact', with: ['email', 'kind', 'msg', 'n'] } } },
      { id: 'email', component: 'Input', props: { name: 'email', label: 'Email', kind: 'email', required: true } },
      { id: 'kind', component: 'Select', props: { name: 'kind', label: 'Topic', required: true,
        options: [{ value: 'bug', label: 'Bug' }, { value: 'idea', label: 'Idea' }] } },
      { id: 'msg', component: 'Input', props: { name: 'msg', label: 'Message', kind: 'multiline' } },
      { id: 'n', component: 'Input', props: { name: 'n', label: 'Quantity', kind: 'number' } },
    ];
    const r = render({ nodes, onAction });
    expect(pressable(r, 'Send').props.disabled).toBe(true);
    type(r, 'Email', 'ana@example.org');
    expect(pressable(r, 'Send').props.disabled).toBe(true);
    press(r, 'Idea');
    type(r, 'Quantity', '12');
    expect(pressable(r, 'Send').props.disabled).toBe(false);
    press(r, 'Send');
    expect(onAction.mock.calls[0][0]).toEqual({ node: 'root', event: 'submit', name: 'contact',
      values: { email: 'ana@example.org', kind: 'idea', msg: null, n: 12 } });
    expect(onAction.mock.calls[0][1]).toBe('Envié el formulario «Send»');
  });

  it('set cambia el estado, los enlaces lo leen y onStateChange lo recibe; un send sin with manda todo', () => {
    const onAction = vi.fn();
    const onStateChange = vi.fn();
    const nodes: UINode[] = [
      { id: 'root', component: 'Stack', children: ['shown', 'pick'] },
      { id: 'shown', component: 'Text', props: { text: { $: 'choice' } } },
      { id: 'pick', component: 'Button', props: { label: 'Pick B' },
        events: { press: [{ set: { choice: 'B' } }, { send: 'picked' }] } },
    ];
    const r = render({ nodes, onAction, onStateChange, defaultState: { choice: 'A' } });
    expect(texts(r)).toContain('A');
    press(r, 'Pick B');
    expect(texts(r)).toContain('B');
    expect(onStateChange).toHaveBeenLastCalledWith({ choice: 'B' });
    expect(onAction.mock.calls[0][0].values).toEqual({ choice: 'B' });
    expect(onAction.mock.calls[0][1]).toBe('Pulsé «Pick B»');
  });

  it('con estado controlado no guarda nada por su cuenta', () => {
    const onStateChange = vi.fn();
    const nodes: UINode[] = [
      { id: 'root', component: 'Stack', children: ['name', 'echo'] },
      { id: 'name', component: 'Input', props: { name: 'name', label: 'Name' } },
      { id: 'echo', component: 'Text', props: { text: { $: 'name' } } },
    ];
    const r = render({ nodes, state: { name: 'Ana' }, onStateChange });
    type(r, 'Name', 'Bea');
    expect(onStateChange).toHaveBeenCalledWith({ name: 'Bea' });
    expect(texts(r)).toContain('Ana');
  });

  it('item_press manda el id del elemento', () => {
    const onAction = vi.fn();
    const nodes: UINode[] = [{ id: 'root', component: 'List', props: { items: [
      { id: 't1', title: 'Buy avocado', subtitle: 'today' }, { id: 't2', title: 'Call Ana' }] },
    events: { item_press: { send: 'open_task' } } }];
    const r = render({ nodes, onAction });
    press(r, 'Call Ana');
    expect(onAction.mock.calls[0][0]).toMatchObject({ event: 'item_press', name: 'open_task', item: 't2' });
    expect(onAction.mock.calls[0][1]).toBe('Elegí «t2»');
  });

  it('open_url sólo abre https', () => {
    opened.length = 0;
    const nodes: UINode[] = [
      { id: 'root', component: 'Stack', children: ['ok', 'bad'] },
      { id: 'ok', component: 'Button', props: { label: 'Docs' }, events: { press: { open_url: 'https://example.org/docs' } } },
      { id: 'bad', component: 'Button', props: { label: 'Bad' }, events: { press: { open_url: 'javascript:alert(1)' } } },
    ];
    const r = render({ nodes });
    press(r, 'Docs');
    press(r, 'Bad');
    expect(opened).toEqual(['https://example.org/docs']);
    const onOpenUrl = vi.fn();
    const r2 = render({ nodes, onOpenUrl });
    press(r2, 'Docs');
    expect(onOpenUrl).toHaveBeenCalledWith('https://example.org/docs');
  });

  it('salta lo desconocido, lo que aún no llegó y los ciclos', () => {
    const nodes: UINode[] = [
      { id: 'root', component: 'Stack', children: ['a', 'later', 'weird', 'root'] },
      { id: 'a', component: 'Text', props: { text: 'Here' } },
      { id: 'weird', component: 'Hologram', props: {} },
    ];
    const r = render({ nodes });
    expect(texts(r)).toEqual(['Here']);
    const withHoles = render({ nodes, placeholders: true });
    // Un hueco por el hijo que falta (`later`); el desconocido no deja nada.
    expect(withHoles.root.findAll((n) => is(n, 'View') && !n.props.children && Array.isArray(n.props.style)).length)
      .toBe(1);
    expect(render({ nodes: [] }).toJSON()).toBeNull();
  });

  it('components añade piezas propias y sustituye las base', () => {
    const Badge = ({ props, children }: PacaiComponentProps) => (
      <>{React.createElement('Badge', { label: props.label })}{children}</>
    );
    const LoudText = ({ props }: PacaiComponentProps) => React.createElement('Loud', null, String(props.text).toUpperCase());
    const nodes: UINode[] = [
      { id: 'root', component: 'Badge', props: { label: { $: 'who' } }, children: ['t'] },
      { id: 't', component: 'Text', props: { text: 'hi' } },
    ];
    const r = render({ nodes, defaultState: { who: 'Ana' }, components: { Badge, Text: LoudText } });
    expect(r.root.findByType('Badge' as never).props.label).toBe('Ana');
    expect(r.root.findByType('Loud' as never).props.children).toBe('HI');
  });

  it('Card despliega su detalle sin llamar al agente y se pulsa entera', () => {
    const onAction = vi.fn();
    const nodes: UINode[] = [{ id: 'root', component: 'Card', props: { title: 'Avocado', meta: 'today · fruit',
      tags: ['fruit'], detail: 'Up 3% this week.' }, events: { press: { send: 'open_product' } } }];
    const r = render({ nodes, onAction, strings: { showMore: 'Show more', showLess: 'Show less' } });
    expect(texts(r)).toEqual(expect.arrayContaining(['today · fruit', 'Avocado', 'fruit', '▸ Show more']));
    expect(texts(r)).not.toContain('Up 3% this week.');
    act(() => { r.root.find((n) => is(n, 'Pressable') && n.props.accessibilityState?.expanded === false).props.onPress(); });
    expect(texts(r)).toContain('Up 3% this week.');
    expect(onAction).not.toHaveBeenCalled();
    press(r, 'Avocado');
    expect(onAction.mock.calls[0][0]).toMatchObject({ event: 'press', name: 'open_product' });
  });

  it('Chart dibuja barras, líneas y tarta con una descripción accesible', () => {
    const chart = (kind: string): UINode[] => [{ id: 'root', component: 'Chart', props: { kind,
      labels: ['Jan', 'Feb', 'Mar'], series: [{ name: 'Sales', values: [3, 5, 2] }, { name: 'Costs', values: [1, 2, 1] }] } }];
    const bars = render({ nodes: chart('bar') });
    expect(bars.root.findAllByType('Rect' as never)).toHaveLength(6);
    expect(texts(bars)).toEqual(expect.arrayContaining(['Jan', 'Feb', 'Mar', 'Sales', 'Costs']));
    const label = bars.root.find((n) => n.props.accessibilityRole === 'image').props.accessibilityLabel;
    expect(label).toBe('Gráfico. Sales: Jan 3, Feb 5, Mar 2; Costs: Jan 1, Feb 2, Mar 1');
    expect(render({ nodes: chart('line') }).root.findAllByType('Polyline' as never)).toHaveLength(2);
    const pie = render({ nodes: chart('pie') });
    expect(pie.root.findAllByType('Path' as never)).toHaveLength(3);
    expect(texts(pie)).toContain('Feb: 5');
  });

  it('Image sólo con https o data:image; si no, su alt', () => {
    const img = (src: string): UINode[] => [{ id: 'root', component: 'Image', props: { src, alt: 'A cat' } }];
    const ok = render({ nodes: img('https://example.org/cat.png') });
    expect(ok.root.findByType('Image' as never).props.accessibilityLabel).toBe('A cat');
    expect(texts(render({ nodes: img('http://example.org/cat.png') }))).toEqual(['A cat']);
    expect(texts(render({ nodes: img('https://example.org/cat.png'), remoteImages: false }))).toEqual(['A cat']);
  });

  it('Code y los estilos de Text', () => {
    const r = render({ nodes: [
      { id: 'root', component: 'Stack', props: { direction: 'horizontal', gap: 'small' }, children: ['c', 'm'] },
      { id: 'c', component: 'Code', props: { code: 'print("hello")', language: 'python' } },
      { id: 'm', component: 'Text', props: { text: 'Note', style: 'muted' } },
    ] });
    expect(texts(r)).toEqual(['python', 'print("hello")', 'Note']);
  });

  it('mientras un send espera (onAction devuelve una promesa), los controles se desactivan', async () => {
    let finish!: () => void;
    const onAction = vi.fn(() => new Promise<void>((ok) => { finish = ok; }));
    const nodes: UINode[] = [
      { id: 'root', component: 'Stack', children: ['save', 'other'] },
      { id: 'save', component: 'Button', props: { label: 'Save', variant: 'primary' }, events: { press: { send: 'save' } } },
      { id: 'other', component: 'Button', props: { label: 'Other' }, events: { press: { send: 'other' } } },
    ];
    const r = render({ nodes, onAction });
    press(r, 'Save');
    expect(pressable(r, 'Save').props.disabled).toBe(true);
    expect(pressable(r, 'Other').props.disabled).toBe(true);
    expect(texts(r)).toContain('Save …');
    press(r, 'Other');
    expect(onAction).toHaveBeenCalledTimes(1);
    await act(async () => { finish(); });
    expect(pressable(r, 'Save').props.disabled).toBe(false);
  });

  it('un send en change se ignora (change sólo admite set)', () => {
    const onAction = vi.fn();
    const nodes: UINode[] = [
      { id: 'root', component: 'Stack', children: ['f', 'echo'] },
      { id: 'f', component: 'Input', props: { name: 'f', label: 'Field' },
        events: { change: [{ send: 'typed' }, { set: { touched: true } }] } },
      { id: 'echo', component: 'Text', props: { text: { $: 'touched' } } },
    ];
    const r = render({ nodes, onAction });
    type(r, 'Field', 'x');
    expect(onAction).not.toHaveBeenCalled();
    expect(texts(r)).toContain('Sí');
  });
});
