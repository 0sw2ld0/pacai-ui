import { describe, expect, it } from 'vitest';
import { actionsOf, initialState, isVisible, plain, resolve, visibleRows } from '../src/runtime';
import type { UINode } from '../src/types';

// Los vectores de `tests/conformidad/pacai-ui-filtro.json` del motor de AlfalfaCode (los corren `ui.filas_visibles`,
// la demo web y la app de Mac), reescritos aquí con sus piezas compartidas.
const COLUMNS = [{ key: 'ticket', label: 'Ticket' }, { key: 'priority', label: 'Priority' }, { key: 'n', label: 'N' }];
const ROWS = [
  { ticket: '#1042 Cannot access account', priority: 'High', n: 3 },
  { ticket: '#1041 Refund status', priority: 'Normal', n: 1 },
  { ticket: '#1040 Checkout error', priority: 'High', n: 2 },
  { ticket: '#1039 Café menu', priority: 'Low', n: 3 },   // en NFD: la búsqueda en NFC la encuentra
];
const ITEMS = [
  { id: 'a', title: 'Buy avocado', subtitle: 'today' },
  { id: 'b', title: 'Call Ana', subtitle: 'Tomorrow' },
  { id: 'c', title: 'Pay rent' },
];
const PRIO_OPTIONS = [{ value: 'high', label: 'High priority' }, { value: 'normal', label: 'Normal' }, { value: 'low', label: 'Low' }];
const prio = (extra: Record<string, unknown> = {}): UINode =>
  ({ id: 's', component: 'Select', props: { name: 'prio', label: 'Priority', options: PRIO_OPTIONS, ...extra } } as UINode);
const search: UINode = { id: 'q', component: 'Input', props: { name: 'q', label: 'Search' } };
const table = (extra: Record<string, unknown>): UINode =>
  ({ id: 't', component: 'Table', props: { columns: COLUMNS, rows: ROWS, ...extra } } as UINode);
const list = (extra: Record<string, unknown>): UINode =>
  ({ id: 'l', component: 'List', props: { items: ITEMS, ...extra } } as UINode);
const byPrio = { filter: { $: 'prio', key: 'priority' } };

const VECTORS: Array<[string, UINode[], Record<string, unknown>, number[]]> = [
  ['filtro-sin-elegir', [prio(), table(byPrio)], { prio: '' }, [0, 1, 2, 3]],
  ['filtro-null', [prio(), table(byPrio)], {}, [0, 1, 2, 3]],
  ['filtro-sin-mayusculas', [prio(), table(byPrio)], { prio: 'high' }, [0, 2]],
  ['filtro-por-etiqueta', [{ id: 's', component: 'Select', props: { name: 'prio', label: 'Priority',
    options: [{ value: 'h', label: 'High' }, { value: 'n', label: 'Normal' }] } }, table(byPrio)], { prio: 'h' }, [0, 2]],
  ['filtro-varias', [prio({ multiple: true }), table(byPrio)], { prio: ['normal', 'low'] }, [1, 3]],
  ['filtro-lista-vacia', [prio({ multiple: true }), table(byPrio)], { prio: [] }, [0, 1, 2, 3]],
  ['filtro-sin-coincidencias', [prio(), table(byPrio)], { prio: 'urgent' }, []],
  ['filtro-numero', [{ id: 's', component: 'Select', props: { name: 'n', options: [{ value: '3', label: 'Tres' }] } },
    table({ filter: { $: 'n', key: 'n' } })], { n: '3' }, [0, 3]],
  ['filtro-numero-en-estado', [table({ filter: { $: 'n', key: 'n' } })], { n: 2 }, [2]],
  ['buscar-sin-mayusculas', [search, table({ search: { $: 'q' } })], { q: 'ACCESS' }, [0]],
  ['buscar-en-cualquier-columna', [search, table({ search: { $: 'q' } })], { q: 'norm' }, [1]],
  ['buscar-espacios', [search, table({ search: { $: 'q' } })], { q: '   ' }, [0, 1, 2, 3]],
  ['buscar-nfd-nfc', [search, table({ search: { $: 'q' } })], { q: 'café' }, [3]],
  ['filtro-y-buscar', [prio(), search, table({ ...byPrio, search: { $: 'q' } })], { prio: 'high', q: 'error' }, [2]],
  ['filas-del-estado', [prio(), table({ ...byPrio, rows: { $: 'filas' } })], { prio: 'low', filas: ROWS }, [3]],
  ['lista-buscar-titulo', [search, list({ search: { $: 'q' } })], { q: 'call' }, [1]],
  ['lista-buscar-subtitulo', [search, list({ search: { $: 'q' } })], { q: 'TODAY' }, [0]],
  ['lista-sin-buscar', [search, list({ search: { $: 'q' } })], { q: '' }, [0, 1, 2]],
  ['lista-ignora-filter', [prio(), list({ filter: { $: 'prio', key: 'title' } })], { prio: 'high' }, [0, 1, 2]],
];

describe('visibleRows (ui.filas_visibles)', () => {
  for (const [id, nodes, state, expected] of VECTORS) {
    it(id, () => {
      const node = nodes.find((n) => n.component === 'Table' || n.component === 'List')!;
      expect(visibleRows(node, state as never, nodes)).toEqual(expected);
    });
  }

  it('sin los nodos de la pantalla no casa por etiqueta, pero sí por valor', () => {
    const node = table(byPrio);
    expect(visibleRows(node, { prio: 'high' })).toEqual([0, 2]);
    expect(visibleRows(node, { prio: 'h' })).toEqual([]);
  });

  it('acepta los nodos como mapa', () => {
    const nodes = { s: prio(), t: table(byPrio) };
    expect(visibleRows(nodes.t, { prio: 'low' }, nodes)).toEqual([3]);
  });

  it('salta lo que no es una fila y unas filas que no son lista no dan ninguna', () => {
    expect(visibleRows(table({ rows: [ROWS[0], 'x', null, [1], ROWS[1]] }), {})).toEqual([0, 4]);
    expect(visibleRows(table({ rows: { $: 'nada' } }), {})).toEqual([]);
    expect(visibleRows({ id: 'x', component: 'Text', props: { text: 'a' } }, {})).toEqual([]);
  });

  it('un filter mal escrito no filtra', () => {
    expect(visibleRows(table({ filter: { $: 'prio' } }), { prio: 'high' })).toEqual([0, 1, 2, 3]);
  });
});

describe('plain (ui._plano)', () => {
  it('compara en NFC, sin bordes ni mayúsculas', () => {
    expect(plain('  Café ')).toBe('café');
    expect(plain(3)).toBe('3');
    expect(plain(3.0)).toBe('3');
    expect(plain(1.5)).toBe('1.5');
    expect(plain(true)).toBe('true');
    expect(plain(null)).toBe('');
    expect(plain({ a: 1 })).toBe('');
    expect(plain(['a'])).toBe('');
  });
});

describe('resolve', () => {
  const state = { moneda: 'pen', n: 2, filas: [{ a: 1 }] };
  it('lee un enlace del estado y null si falta', () => {
    expect(resolve({ $: 'moneda' }, state)).toBe('pen');
    expect(resolve({ $: 'nada' }, state)).toBeNull();
  });
  it('lee dentro de listas y objetos', () => {
    expect(resolve([{ $: 'n' }, 'x', { label: { $: 'moneda' } }], state)).toEqual([2, 'x', { label: 'pen' }]);
  });
  it('si y filter no son enlaces', () => {
    const si = { $: 'mes', es: 'mar' };
    const filter = { $: 'prio', key: 'priority' };
    expect(resolve(si, { mes: 'x' })).toEqual(si);
    expect(resolve(filter, { prio: 'x' })).toEqual(filter);
  });
  it('los escalares quedan igual', () => {
    expect(resolve('a', state)).toBe('a');
    expect(resolve(null, state)).toBeNull();
    expect(resolve(false, state)).toBe(false);
  });
});

describe('isVisible (si)', () => {
  const node = (si: unknown): UINode => ({ id: 'p', component: 'Stack', props: { si } as never });
  it('sin si se ve siempre', () => {
    expect(isVisible({ id: 'p', component: 'Stack' }, {})).toBe(true);
    expect(isVisible(node(undefined), {})).toBe(true);
  });
  it('se ve sólo con el valor exacto, en NFC', () => {
    expect(isVisible(node({ $: 'mes', es: 'mar' }), { mes: 'mar' })).toBe(true);
    expect(isVisible(node({ $: 'mes', es: 'mar' }), { mes: 'apr' })).toBe(false);
    expect(isVisible(node({ $: 'mes', es: 'mar' }), {})).toBe(false);
    expect(isVisible(node({ $: 'k', es: 'café' }), { k: 'café' })).toBe(true);
    expect(isVisible(node({ $: 'mes', es: 'mar' }), { mes: 'Mar' })).toBe(false);
  });
  it('un si que no se puede leer no esconde', () => {
    expect(isVisible(node('mar'), {})).toBe(true);
    expect(isVisible(node({ es: 'mar' }), {})).toBe(true);
  });
});

describe('initialState (ui_lang.estado_de_si)', () => {
  const mes: UINode = { id: 'mes', component: 'Select', props: { name: 'mes', label: 'Month',
    options: [{ value: 'mar', label: 'March' }, { value: 'apr', label: 'April' }] } };
  const otro: UINode = { id: 'otro', component: 'Select', props: { name: 'otro', options: [{ value: 'a', label: 'A' }] } };
  const panel: UINode = { id: 'p', component: 'Text', props: { text: 'x', si: { $: 'mes', es: 'apr' } } };

  it('sólo el Select del que depende un si, en su primera opción', () => {
    expect(initialState([mes, panel, otro])).toEqual({ mes: 'mar' });
  });
  it('lo que ya está en el estado no se toca', () => {
    expect(initialState([mes, panel], { mes: 'apr' })).toEqual({});
  });
  it('vacío si es required o no tiene opciones', () => {
    const req = { ...mes, props: { ...mes.props, required: true } };
    expect(initialState([req, panel])).toEqual({ mes: '' });
    const empty = { ...mes, props: { name: 'mes', options: [] } };
    expect(initialState([empty, panel])).toEqual({ mes: '' });
  });
  it('un Select múltiple no cuenta y gana el primero de cada nombre', () => {
    const multi = { ...mes, props: { ...mes.props, multiple: true } };
    expect(initialState([multi, panel])).toEqual({});
    const second = { ...mes, id: 'mes2', props: { ...mes.props, options: [{ value: 'jun', label: 'June' }] } };
    expect(initialState({ mes, mes2: second, p: panel })).toEqual({ mes: 'mar' });
  });
});

describe('actionsOf', () => {
  it('siempre una lista', () => {
    expect(actionsOf({ send: 'x' })).toEqual([{ send: 'x' }]);
    expect(actionsOf([{ set: { a: 1 } }, { send: 'y', with: ['a'] }])).toHaveLength(2);
    expect(actionsOf(undefined)).toEqual([]);
  });
});
