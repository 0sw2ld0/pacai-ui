// Queries in custom components, and `field` (spec/ui-lang-1.5.md).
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
const read = (text: string, compat?: ReaderCompatibility, cat = catalog) => parse(text, cat, { version: '1.1', compat });
const map = (nodes: UINode[]) => new Map(nodes.map((n) => [n.id, n]));
const tick = () => new Promise((ok) => setTimeout(ok, 0));

describe('the catalog', () => {
  const withKeys = (queries: unknown) => () => createCatalog({ components: { Balance: { ...Balance, queries: queries as string[] } } });
  it('fails if queries names something that is not a prop of the schema', () => {
    expect(withKeys(['saldo'])).toThrow('Componente «Balance»: queries nombra «saldo», que no es una prop de su esquema.');
    for (const bad of [['constructor'], ['si'], [3]]) expect(withKeys(bad)).toThrow('que no es una prop de su esquema');
    for (const bad of ['value', ['value', 'value'], null]) expect(withKeys(bad)).toThrow('queries debe ser una lista de nombres únicos de props.');
    for (const valid of [undefined, [], ['value']]) expect(withKeys(valid)).not.toThrow();
  });

  it('says which props accept a query', () => {
    expect(['Balance', 'Table', 'Text', 'Nada'].map((c) => catalog.queryProps(c))).toEqual([['value', 'detail'], ['rows'], [], []]);
    expect(catalog.queryErrors('Balance', 'value', 3)).toEqual([]);
    expect(catalog.queryErrors('Balance', 'value', -1)).toHaveLength(1);
    expect(catalog.queryErrors('Table', 'rows', 'x')).toHaveLength(1);
  });
});

describe('reading', () => {
  it('a query that names the field by its id switches to its name', () => {
    const bad = screen(`value=${query('available', { id: '$acc' })}`);
    const { nodes, diagnostics, repairs } = read(bad);
    expect(diagnostics).toEqual([]);
    expect(nodes[2].props!.value).toMatchObject({ args: { id: { $: 'account' } } });
    expect(repairs).toContain('b: acc es el id de un campo; se usa su nombre, account.');
    // A real name wins over an identical id.
    const two = bad.replace('  b ', '  otro Input "Otra" name=acc\n  b ');
    expect(read(two)).toMatchObject({ nodes: expect.arrayContaining([expect.objectContaining({ id: 'b', props: expect.objectContaining({ value: expect.objectContaining({ args: { id: { $: 'acc' } } }) }) })]) });
    const change = applyChange(map(read(screen('value=3')).nodes), `b value=${query('available', { id: '$acc' })}`, catalog, { version: '1.1' });
    expect(change).toMatchObject({ ok: true, notices: expect.arrayContaining(['b: acc es el id de un campo; se usa su nombre, account.']) });
  });

  it('fills in the missing field if only one fits, and otherwise asks for it', () => {
    const number = { type: 'number' };
    const row = { type: 'array', items: { type: 'object' } };
    const cat = (output: Record<string, unknown>) => createCatalog({ components: { Balance },
      tools: { account: { ...tools.account, outputSchema: obj(output) } } });
    const one = `root Stack\n  b Balance "Saldo" value=${query(undefined, { id: 'A' })}\n`;
    const valid = read(one, undefined, cat({ owner: str, available: number, rows: row }));
    expect(valid.diagnostics).toEqual([]);
    expect(valid.nodes[1].props!.value).toEqual({ tool: 'account', args: { id: 'A' }, field: 'available' });
    expect(valid.repairs).toEqual(['b: a la consulta de value le faltaba field; el único campo que encaja es available.']);
    const table = read(`root Stack\n  b Table columns=[{"key":"a"}] rows=${query(undefined, { id: 'A' })}\n`, undefined, cat({ owner: str, rows: row }));
    expect(table.nodes[1].props!.rows).toMatchObject({ field: 'rows' });
    expect(JSON.stringify(read(one, undefined, cat({ a: number, b: number })).diagnostics)).toContain('uno de sus campos (a, b)');
    expect(JSON.stringify(read(one, undefined, cat({ owner: str })).diagnostics)).toContain('uno de sus campos (owner)');
    const other = one.replace('}}', '}').replace('"args":{"id":"A"}', '"args":{"id":"A"},"field":"saldo"}');
    expect(JSON.stringify(read(other, undefined, cat({ available: number })).diagnostics)).toContain('no trae el campo saldo (trae available)');
    // A schema that does not say what it returns is checked when the result arrives.
    expect(read(one)).toMatchObject({ diagnostics: [], repairs: [] });
  });

  it('a prop without queries says where they are allowed', () => {
    const { diagnostics } = read(screen(`value=3`) + `  t Text text=${query('owner')}\n`);
    expect(diagnostics).toMatchObject([{ id: 't' }]);
    expect(JSON.stringify(diagnostics)).toContain('Text.text no admite una consulta (sólo ');
    expect(JSON.stringify(diagnostics)).toContain('Balance.value, Balance.detail');
  });

  it('is valid in a strict component, and what is written reads back the same', () => {
    const { nodes, diagnostics } = read(screen(`value=${query('available')} detail=${query('currency')}`));
    expect(diagnostics).toEqual([]);
    expect(nodes[2].props).toEqual({ label: 'Saldo', value: { tool: 'account', args: { id: { $: 'account' } }, field: 'available' },
      detail: { tool: 'account', args: { id: { $: 'account' } }, field: 'currency' } });
    expect(read(toLang(nodes, catalog))).toMatchObject({ nodes, diagnostics: [], repairs: [] });
  });

  it.each([
    ['otra herramienta', `value=${query('available')} detail=${query('x', {}, 'total')}`, /comparten una llamada/],
    ['otros argumentos', `value=${query('available')} detail=${query('x', { id: '1' })}`, /comparten una llamada/],
    ['una prop sin declarar', `value=1 note=${query('x')}`, /Balance\.note no admite una consulta/],
    ['field vacío', `value=${query('')}`, /Consulta inválida en Balance\.value/],
    ['una herramienta que no existe', `value=${query('x', {}, 'nada')} detail=${query('y', {}, 'nada')}`, /^Consulta desconocida: nada\.$/],
    ['un argumento que falta', `value=${query('x', {})} detail=${query('y', {})}`, /^'id' is a required property$/],
  ])('rejects %s', (_, props, reason) => {
    const { nodes, diagnostics } = read(screen(props));
    expect(nodes.map((n) => n.id)).toEqual(['root', 'acc']);
    expect(diagnostics).toEqual([{ line: 3, id: 'b', message: expect.stringMatching(reason) }]);
  });

  it('compares the arguments regardless of the order of their keys', () => {
    const loose = createCatalog({ ...declaration, tools: { ...tools, account: { ...tools.account, inputSchema: obj({ a: {}, b: {} }) } } });
    expect(read(screen(`value=${query('x', { a: { p: 1, q: 2 }, b: 1 })} detail=${query('y', { b: 1, a: { q: 2, p: 1 } })}`), undefined, loose)
      .diagnostics).toEqual([]);
  });

  it('changes the reference when the field is renamed', () => {
    const { nodes } = read(['root Stack', '  f Form', '    i Input "Cuenta" name=account', '  s Select "Cuenta" name=account options=[{"value":"1"}]',
      '  t Table columns=[{"key":"id"}] rows=[{"id":"1"}] filter={"$":"account","key":"id"}',
      `  b Balance "Saldo" value=${query('available')} detail=${query('currency')}`].join('\n'));
    const b = nodes.find((n) => n.id === 'b')!;
    expect(b.props!.value).toEqual({ tool: 'account', args: { id: { $: 'account_filtro' } }, field: 'available' });
    expect(b.props!.detail).toEqual({ tool: 'account', args: { id: { $: 'account_filtro' } }, field: 'currency' });
  });

  it('a partial change can change both queries at once, but not just one', () => {
    const base = map(read(screen(`value=${query('available')} detail=${query('currency')}`)).nodes);
    const runChange = (line: string) => applyChange(base, line, catalog, { version: '1.1' });
    expect(runChange(`b value=${query('available', { id: '1' })} detail=${query('currency', { id: '1' })}`)).toMatchObject({ ok: true });
    expect(runChange(`b value=${query('available', { id: '1' })} detail="PEN"`)).toMatchObject({ ok: true });
    expect(runChange('b value=3')).toMatchObject({ ok: true });
    expect(runChange(`b value=${query('other')}`)).toMatchObject({ ok: true });
    expect(runChange(`b value=${query('available', { id: '1' })}`)).toMatchObject({ ok: false, diagnostics: [{ id: 'b' }] });
  });

  it('character by character gives the same result, and never shows a half-written descriptor', () => {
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
    expect({ nodes, diagnostics, repairs: stream.repairs }).toEqual(read(text));
    const optional = createCatalog({ ...declaration, components: { Balance: { ...Balance, props: { ...Balance.props, required: ['label'] } } } });
    const fast = new Flow(optional.forVersion('1.1'));
    const whole = new Flow(optional.forVersion('1.1'));
    for (const ch of text) {
      (whole as unknown as { tree: unknown }).tree = null;
      expect(fast.feed(ch)).toEqual(whole.feed(ch));
    }
    expect(fast.close()).toEqual(whole.close());
  });
});

describe('older readers', () => {
  it.each(['1.0', '1.2', '1.3', '1.4'] as const)('compat %s knows neither queries nor field', (compat) => {
    const reason = (props: string) => read(`root ${props}`, compat).diagnostics[0].message;
    expect(reason(`Balance "Saldo" value=${query(undefined, {}, 'total')}`)).toBe('Consulta inválida en Balance.value.');
    expect(reason(`List items=${query('rows')}`)).toBe('Consulta inválida en List.items.');
    const screens = new Screens(catalog, { compat });
    expect(screens.apply({ view: 'a', lang: true, lang11: true }, [`root List items=${query('rows')}`]).data).toBeNull();
    expect(read(`root List items=${query(undefined, { id: '1' })}`, compat).diagnostics).toEqual([]);
    expect(systemPrompt(catalog, { compat })).not.toMatch(/"field":"name"|Balance\.value/);
  });
});

describe('the manual', () => {
  it('names the custom targets only if there are tools', () => {
    const without = createCatalog({ components: { Balance: { ...Balance, queries: undefined } }, tools });
    expect(systemPrompt(catalog)).toContain('These props also accept a query: Balance.value, Balance.detail. Queries in one node must use the same tool and args. Example: data Balance value=');
    expect(systemPrompt(without)).not.toContain('also accept a query');
    expect(systemPrompt(without)).toContain('"field":"name"');
    expect(systemPrompt(createCatalog({ components: { Balance } }))).toBe(systemPrompt(createCatalog({ components: { Balance: { ...Balance, queries: undefined } } })));
  });

  it('accepts app examples with queries in custom components', () => {
    const example = `root Stack\n  b Balance "Saldo" value=${query(undefined, {}, 'total')}`;
    expect(systemPrompt(catalog, { examples: [example] })).toContain(example);
    expect(systemPrompt(catalog, { examples: [example], compat: '1.4' })).not.toContain(example);
  });
});

describe('execution', () => {
  async function result(props: string, value: Json, cat = catalog) {
    const { nodes } = read(screen(props), undefined, cat);
    const runtime = new ToolRuntime(cat.tools, async () => value, {}, undefined, cat);
    runtime.update(nodes, { account: '1' });
    await tick();
    const b = nodes.find((n) => n.id === 'b')!;
    return { estado: runtime.getSnapshot().queries.b, valores: runtime.queryValues(b), runtime, nodes, b };
  }

  it('splits the fields of a single response', async () => {
    const calls: unknown[] = [];
    const { nodes } = read(screen(`value=${query('available')} detail=${query('currency')}`) + `  c Balance "Otro" value=${query('available')}\n`);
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
  ])('is an error if %s', async (_, field, value, message) => {
    const { estado: state, valores: values } = await result(`value=${query(field)}`, value);
    expect(state).toEqual({ status: 'error', message });
    expect(values).toBeUndefined();
  });

  it('asking for a field of a list is an error, even if length exists', async () => {
    for (const field of ['length', '0']) {
      expect((await result(`value=${query(field, {}, 'total')}`, [1])).estado.status).toBe('error');
    }
  });

  it('an own field named __proto__ is valid', async () => {
    expect((await result(`value=${query('__proto__')}`, JSON.parse('{"available":1,"__proto__":7}') as Json)).valores).toEqual({ value: 7 });
  });

  it('does not give the old values to a node that now asks for another field', async () => {
    const { runtime, b } = await result(`value=${query('available')}`, { available: 1 });
    expect(runtime.queryValues(b)).toEqual({ value: 1 });
    expect(runtime.queryValues({ ...b, props: { ...b.props, value: { tool: 'account', args: { id: '1' }, field: 'otro' } } })).toBeUndefined();
  });

  it('unread nodes with two calls in one piece give an error and do not query', () => {
    const node: UINode = { id: 'b', component: 'Balance', props: { label: 'x', value: { tool: 'total', args: {} }, detail: { tool: 'account', args: { id: '1' } } } };
    let calls = 0;
    const runtime = new ToolRuntime(catalog.tools, async () => { calls++; return 1; }, {}, undefined, catalog);
    runtime.update([node], {});
    runtime.retry('b');
    expect(runtime.getSnapshot().queries.b).toMatchObject({ status: 'error', message: expect.stringContaining('comparten una llamada') });
    expect(calls).toBe(0);
  });
});
