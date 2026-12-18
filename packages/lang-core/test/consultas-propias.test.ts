// Consultas en componentes propios y `field` (spec/ui-lang-1.5.md).
import { describe, expect, it } from 'vitest';
import { Screens, StreamParser, ToolRuntime, applyChange, createCatalog, parse, systemPrompt, toLang } from '../src/index.ts';
import type { CatalogDeclaration, ComponentSpec, Json, ReaderCompatibility, ToolProvider, ToolSpec, UINode } from '../src/index.ts';
import { Flow } from '../src/lang/ui-lang.ts';

const str = { type: 'string' };
const obj = (properties: Record<string, unknown>, required = Object.keys(properties)) =>
  ({ type: 'object', properties, required, additionalProperties: false });
const Balance: ComponentSpec = { positional: 'label', queries: ['value', 'detail'],
  props: obj({ label: str, value: { $ref: '#/$defs/cifra' }, detail: str, note: str }, ['label', 'value']) };
Balance.props.$defs = { cifra: { type: 'number', minimum: 0 } };
const tools = {
  account: { kind: 'query', description: 'Cuenta', inputSchema: obj({ id: str }), outputSchema: { type: 'object', required: ['available'] } },
  total: { kind: 'query', description: 'Total', inputSchema: obj({}), outputSchema: true },
} satisfies Record<string, ToolSpec>;
const declaration = { components: { Balance }, tools } satisfies CatalogDeclaration;
const catalog = createCatalog(declaration);
const query = (field?: string, args: Json = { id: '$account' }, tool = 'account') =>
  JSON.stringify({ tool, args, ...(field !== undefined && { field }) });
const ACC = '  acc Input "Cuenta" name=account\n';
const screen = (props: string) => `root Stack\n${ACC}  b Balance "Saldo" ${props}\n`;
const lee = (text: string, compat?: ReaderCompatibility, cat = catalog) => parse(text, cat, { version: '1.1', compat });
const map = (nodes: UINode[]) => new Map(nodes.map((n) => [n.id, n]));
const tick = () => new Promise((ok) => setTimeout(ok, 0));

describe('el catálogo', () => {
  const withKeys = (queries: unknown) => () => createCatalog({ components: { Balance: { ...Balance, queries: queries as string[] } } });
  it('falla si queries no nombra props del esquema', () => {
    expect(withKeys(['saldo'])).toThrow('Componente «Balance»: queries nombra «saldo», que no es una prop de su esquema.');
    for (const bad of [['constructor'], ['si'], [3]]) expect(withKeys(bad)).toThrow('que no es una prop de su esquema');
    for (const bad of ['value', ['value', 'value'], null]) expect(withKeys(bad)).toThrow('queries debe ser una lista de nombres únicos de props.');
    for (const valid of [undefined, [], ['value']]) expect(withKeys(valid)).not.toThrow();
  });

  it('dice qué props admiten una consulta', () => {
    expect(['Balance', 'Table', 'Text', 'Nada'].map((c) => catalog.queryProps(c))).toEqual([['value', 'detail'], ['rows'], [], []]);
    expect(catalog.queryErrors('Balance', 'value', 3)).toEqual([]);
    expect(catalog.queryErrors('Balance', 'value', -1)).toHaveLength(1);
    expect(catalog.queryErrors('Table', 'rows', 'x')).toHaveLength(1);
  });
});

describe('la lectura', () => {
  it('una consulta que nombra el campo por su id pasa a usar su name', () => {
    const bad = screen(`value=${query('available', { id: '$acc' })}`);
    const { nodes, diagnostics, repairs } = lee(bad);
    expect(diagnostics).toEqual([]);
    expect(nodes[2].props!.value).toMatchObject({ args: { id: { $: 'account' } } });
    expect(repairs).toContain('b: acc es el id de un campo; se usa su nombre, account.');
    // Un name de verdad manda sobre un id igual.
    const dos = bad.replace('  b ', '  otro Input "Otra" name=acc\n  b ');
    expect(lee(dos)).toMatchObject({ nodes: expect.arrayContaining([expect.objectContaining({ id: 'b', props: expect.objectContaining({ value: expect.objectContaining({ args: { id: { $: 'acc' } } }) }) })]) });
    const change = applyChange(map(lee(screen('value=3')).nodes), `b value=${query('available', { id: '$acc' })}`, catalog, { version: '1.1' });
    expect(change).toMatchObject({ ok: true, notices: expect.arrayContaining(['b: acc es el id de un campo; se usa su nombre, account.']) });
  });

  it('completa el field que falta si sólo encaja uno, y si no lo pide', () => {
    const numero = { type: 'number' };
    const row = { type: 'array', items: { type: 'object' } };
    const cat = (output: Record<string, unknown>) => createCatalog({ components: { Balance },
      tools: { account: { ...tools.account, outputSchema: obj(output) } } });
    const one = `root Stack\n  b Balance "Saldo" value=${query(undefined, { id: 'A' })}\n`;
    const valid = lee(one, undefined, cat({ owner: str, available: numero, rows: row }));
    expect(valid.diagnostics).toEqual([]);
    expect(valid.nodes[1].props!.value).toEqual({ tool: 'account', args: { id: 'A' }, field: 'available' });
    expect(valid.repairs).toEqual(['b: a la consulta de value le faltaba field; el único campo que encaja es available.']);
    const tabla = lee(`root Stack\n  b Table columns=[{"key":"a"}] rows=${query(undefined, { id: 'A' })}\n`, undefined, cat({ owner: str, rows: row }));
    expect(tabla.nodes[1].props!.rows).toMatchObject({ field: 'rows' });
    expect(JSON.stringify(lee(one, undefined, cat({ a: numero, b: numero })).diagnostics)).toContain('uno de sus campos (a, b)');
    expect(JSON.stringify(lee(one, undefined, cat({ owner: str })).diagnostics)).toContain('uno de sus campos (owner)');
    const other = one.replace('}}', '}').replace('"args":{"id":"A"}', '"args":{"id":"A"},"field":"saldo"}');
    expect(JSON.stringify(lee(other, undefined, cat({ available: numero })).diagnostics)).toContain('no trae el campo saldo (trae available)');
    // Un esquema que no dice qué trae se comprueba al llegar el resultado.
    expect(lee(one)).toMatchObject({ diagnostics: [], repairs: [] });
  });

  it('una prop sin consultas dice dónde se puede', () => {
    const { diagnostics } = lee(screen(`value=3`) + `  t Text text=${query('owner')}\n`);
    expect(diagnostics).toMatchObject([{ id: 't' }]);
    expect(JSON.stringify(diagnostics)).toContain('Text.text no admite una consulta (sólo ');
    expect(JSON.stringify(diagnostics)).toContain('Balance.value, Balance.detail');
  });

  it('vale en un componente estricto, y lo escrito se vuelve a leer igual', () => {
    const { nodes, diagnostics } = lee(screen(`value=${query('available')} detail=${query('currency')}`));
    expect(diagnostics).toEqual([]);
    expect(nodes[2].props).toEqual({ label: 'Saldo', value: { tool: 'account', args: { id: { $: 'account' } }, field: 'available' },
      detail: { tool: 'account', args: { id: { $: 'account' } }, field: 'currency' } });
    expect(lee(toLang(nodes, catalog))).toMatchObject({ nodes, diagnostics: [], repairs: [] });
  });

  it.each([
    ['otra herramienta', `value=${query('available')} detail=${query('x', {}, 'total')}`, /comparten una llamada/],
    ['otros argumentos', `value=${query('available')} detail=${query('x', { id: '1' })}`, /comparten una llamada/],
    ['una prop sin declarar', `value=1 note=${query('x')}`, /Balance\.note no admite una consulta/],
    ['field vacío', `value=${query('')}`, /Consulta inválida en Balance\.value/],
    ['una herramienta que no existe', `value=${query('x', {}, 'nada')} detail=${query('y', {}, 'nada')}`, /^Consulta desconocida: nada\.$/],
    ['un argumento que falta', `value=${query('x', {})} detail=${query('y', {})}`, /^'id' is a required property$/],
  ])('rechaza %s', (_, props, reason) => {
    const { nodes, diagnostics } = lee(screen(props));
    expect(nodes.map((n) => n.id)).toEqual(['root', 'acc']);
    expect(diagnostics).toEqual([{ line: 3, id: 'b', message: expect.stringMatching(reason) }]);
  });

  it('compara los argumentos sin mirar el orden de sus claves', () => {
    const loose = createCatalog({ ...declaration, tools: { ...tools, account: { ...tools.account, inputSchema: obj({ a: {}, b: {} }) } } });
    expect(lee(screen(`value=${query('x', { a: { p: 1, q: 2 }, b: 1 })} detail=${query('y', { b: 1, a: { q: 2, p: 1 } })}`), undefined, loose)
      .diagnostics).toEqual([]);
  });

  it('cambia la referencia cuando el campo se renombra', () => {
    const { nodes } = lee(['root Stack', '  f Form', '    i Input "Cuenta" name=account', '  s Select "Cuenta" name=account options=[{"value":"1"}]',
      '  t Table columns=[{"key":"id"}] rows=[{"id":"1"}] filter={"$":"account","key":"id"}',
      `  b Balance "Saldo" value=${query('available')} detail=${query('currency')}`].join('\n'));
    const b = nodes.find((n) => n.id === 'b')!;
    expect(b.props!.value).toEqual({ tool: 'account', args: { id: { $: 'account_filtro' } }, field: 'available' });
    expect(b.props!.detail).toEqual({ tool: 'account', args: { id: { $: 'account_filtro' } }, field: 'currency' });
  });

  it('un cambio parcial puede cambiar las dos consultas a la vez, pero no una sola', () => {
    const base = map(lee(screen(`value=${query('available')} detail=${query('currency')}`)).nodes);
    const runChange = (line: string) => applyChange(base, line, catalog, { version: '1.1' });
    expect(runChange(`b value=${query('available', { id: '1' })} detail=${query('currency', { id: '1' })}`)).toMatchObject({ ok: true });
    expect(runChange(`b value=${query('available', { id: '1' })} detail="PEN"`)).toMatchObject({ ok: true });
    expect(runChange('b value=3')).toMatchObject({ ok: true });
    expect(runChange(`b value=${query('other')}`)).toMatchObject({ ok: true });
    expect(runChange(`b value=${query('available', { id: '1' })}`)).toMatchObject({ ok: false, diagnostics: [{ id: 'b' }] });
  });

  it('letra a letra queda lo mismo, y nunca enseña un descriptor a medias', () => {
    const text = screen(`detail="PEN" value=${query('available')}`) + `  l List items=${query('rows')}\n`;
    const stream = new StreamParser(catalog, '1.1');
    let view = false;
    for (const ch of text) {
      for (const node of stream.push(ch).flat()) {
        if (node.id !== 'b') continue;
        view = true;
        const value = node.props?.value as { field?: string } | undefined;
        if (value !== undefined) expect(value.field).toBe('available');
      }
    }
    expect(view).toBe(true);
    const { nodes, diagnostics } = stream.close();
    expect({ nodes, diagnostics, repairs: stream.repairs }).toEqual(lee(text));
    const optional = createCatalog({ ...declaration, components: { Balance: { ...Balance, props: { ...Balance.props, required: ['label'] } } } });
    const fast = new Flow(optional.forVersion('1.1'));
    const whole = new Flow(optional.forVersion('1.1'));
    for (const ch of text) {
      (whole as unknown as { tree: unknown }).tree = null;
      expect(fast.feed(ch)).toEqual(whole.feed(ch));
    }
    expect(fast.cerrar()).toEqual(whole.cerrar());
  });
});

describe('las lecturas anteriores', () => {
  it.each(['1.0', '1.2', '1.3', '1.4'] as const)('compat %s no conoce queries ni field', (compat) => {
    const reason = (props: string) => lee(`root ${props}`, compat).diagnostics[0].message;
    expect(reason(`Balance "Saldo" value=${query(undefined, {}, 'total')}`)).toBe('Consulta inválida en Balance.value.');
    expect(reason(`List items=${query('rows')}`)).toBe('Consulta inválida en List.items.');
    const screens = new Screens(catalog, { compat });
    expect(screens.apply({ view: 'a', lang: true, lang11: true }, [`root List items=${query('rows')}`]).data).toBeNull();
    expect(lee(`root List items=${query(undefined, { id: '1' })}`, compat).diagnostics).toEqual([]);
    expect(systemPrompt(catalog, { compat })).not.toMatch(/"field":"name"|Balance\.value/);
  });
});

describe('el manual', () => {
  it('nombra los destinos propios sólo si hay herramientas', () => {
    const without = createCatalog({ components: { Balance: { ...Balance, queries: undefined } }, tools });
    expect(systemPrompt(catalog)).toContain('These props also accept a query: Balance.value, Balance.detail. Queries in one node must use the same tool and args. Example: data Balance value=');
    expect(systemPrompt(without)).not.toContain('also accept a query');
    expect(systemPrompt(without)).toContain('"field":"name"');
    expect(systemPrompt(createCatalog({ components: { Balance } }))).toBe(systemPrompt(createCatalog({ components: { Balance: { ...Balance, queries: undefined } } })));
  });

  it('acepta ejemplos de la app con consultas propias', () => {
    const example = `root Stack\n  b Balance "Saldo" value=${query(undefined, {}, 'total')}`;
    expect(systemPrompt(catalog, { examples: [example] })).toContain(example);
    expect(systemPrompt(catalog, { examples: [example], compat: '1.4' })).not.toContain(example);
  });
});

describe('la ejecución', () => {
  async function result(props: string, value: Json, cat = catalog) {
    const { nodes } = lee(screen(props), undefined, cat);
    const runtime = new ToolRuntime(cat.tools, async () => value, {}, undefined, cat);
    runtime.update(nodes, { account: '1' });
    await tick();
    const b = nodes.find((n) => n.id === 'b')!;
    return { estado: runtime.getSnapshot().queries.b, valores: runtime.queryValues(b), runtime, nodes, b };
  }

  it('reparte los campos de una sola respuesta', async () => {
    const calls: unknown[] = [];
    const { nodes } = lee(screen(`value=${query('available')} detail=${query('currency')}`) + `  c Balance "Otro" value=${query('available')}\n`);
    const provider: ToolProvider = async ({ args }) => { calls.push(args); return { available: 5, currency: 'PEN' }; };
    const runtime = new ToolRuntime(catalog.tools, provider, {}, undefined, catalog);
    runtime.update(nodes, { account: '1' });
    await tick();
    expect(nodes.map((n) => runtime.queryValues(n))).toEqual([undefined, undefined, { value: 5, detail: 'PEN' }, { value: 5 }]);
    expect(calls).toEqual([{ id: '1' }]);
  });

  it.each([
    ['el campo falta', 'currency', { available: 1 }, 'El resultado de «account» no trae el campo «currency».'],
    ['el nombre es heredado', '__proto__', { available: 1 }, 'El resultado de «account» no trae el campo «__proto__».'],
    ['el valor no cumple la prop', 'available', { available: 'x' }, "'x' is not of type 'number'"],
    ['el valor no cumple el esquema por $ref', 'available', { available: -1 }, '-1 is less than the minimum of 0'],
    ['el resultado no cumple el de la herramienta', 'currency', { currency: 1 }, "'available' is a required property"],
  ])('es un error si %s', async (_, field, value, message) => {
    const { estado, valores } = await result(`value=${query(field)}`, value);
    expect(estado).toEqual({ status: 'error', message });
    expect(valores).toBeUndefined();
  });

  it('es un error pedir un campo de una lista, aunque length exista', async () => {
    for (const field of ['length', '0']) {
      expect((await result(`value=${query(field, {}, 'total')}`, [1])).estado.status).toBe('error');
    }
  });

  it('un campo propio llamado __proto__ sí vale', async () => {
    expect((await result(`value=${query('__proto__')}`, JSON.parse('{"available":1,"__proto__":7}') as Json)).valores).toEqual({ value: 7 });
  });

  it('no da los valores de antes a un nodo que ahora pide otro campo', async () => {
    const { runtime, b } = await result(`value=${query('available')}`, { available: 1 });
    expect(runtime.queryValues(b)).toEqual({ value: 1 });
    expect(runtime.queryValues({ ...b, props: { ...b.props, value: { tool: 'account', args: { id: '1' }, field: 'otro' } } })).toBeUndefined();
  });

  it('unos nodos sin leer con dos llamadas en una pieza dan error y no consultan', () => {
    const node: UINode = { id: 'b', component: 'Balance', props: { label: 'x', value: { tool: 'total', args: {} }, detail: { tool: 'account', args: { id: '1' } } } };
    let calls = 0;
    const runtime = new ToolRuntime(catalog.tools, async () => { calls++; return 1; }, {}, undefined, catalog);
    runtime.update([node], {});
    runtime.retry('b');
    expect(runtime.getSnapshot().queries.b).toMatchObject({ status: 'error', message: expect.stringContaining('comparten una llamada') });
    expect(calls).toBe(0);
  });
});
