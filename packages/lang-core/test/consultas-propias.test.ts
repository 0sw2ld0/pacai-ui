// Consultas en componentes propios y `field` (spec/ui-lang-1.5.md).
import { describe, expect, it } from 'vitest';
import { Screens, StreamParser, ToolRuntime, applyChange, createCatalog, parse, systemPrompt, toLang } from '../src/index.ts';
import type { CatalogDeclaration, ComponentSpec, Json, ReaderCompatibility, ToolProvider, ToolSpec, UINode } from '../src/index.ts';
import { Flujo } from '../src/lang/ui-lang.ts';

const str = { type: 'string' };
const objeto = (properties: Record<string, unknown>, required = Object.keys(properties)) =>
  ({ type: 'object', properties, required, additionalProperties: false });
const Balance: ComponentSpec = { positional: 'label', queries: ['value', 'detail'],
  props: objeto({ label: str, value: { $ref: '#/$defs/cifra' }, detail: str, note: str }, ['label', 'value']) };
Balance.props.$defs = { cifra: { type: 'number', minimum: 0 } };
const tools = {
  account: { kind: 'query', description: 'Cuenta', inputSchema: objeto({ id: str }), outputSchema: { type: 'object', required: ['available'] } },
  total: { kind: 'query', description: 'Total', inputSchema: objeto({}), outputSchema: true },
} satisfies Record<string, ToolSpec>;
const declaracion = { components: { Balance }, tools } satisfies CatalogDeclaration;
const catalog = createCatalog(declaracion);
const consulta = (field?: string, args: Json = { id: '$account' }, tool = 'account') =>
  JSON.stringify({ tool, args, ...(field !== undefined && { field }) });
const ACC = '  acc Input "Cuenta" name=account\n';
const pantalla = (props: string) => `root Stack\n${ACC}  b Balance "Saldo" ${props}\n`;
const lee = (texto: string, compat?: ReaderCompatibility, cat = catalog) => parse(texto, cat, { version: '1.1', compat });
const mapa = (nodes: UINode[]) => new Map(nodes.map((n) => [n.id, n]));
const tick = () => new Promise((ok) => setTimeout(ok, 0));

describe('el catálogo', () => {
  const con = (queries: unknown) => () => createCatalog({ components: { Balance: { ...Balance, queries: queries as string[] } } });
  it('falla si queries no nombra props del esquema', () => {
    expect(con(['saldo'])).toThrow('Componente «Balance»: queries nombra «saldo», que no es una prop de su esquema.');
    for (const mal of [['constructor'], ['si'], [3]]) expect(con(mal)).toThrow('que no es una prop de su esquema');
    for (const mal of ['value', ['value', 'value'], null]) expect(con(mal)).toThrow('queries debe ser una lista de nombres únicos de props.');
    for (const bien of [undefined, [], ['value']]) expect(con(bien)).not.toThrow();
  });

  it('dice qué props admiten una consulta', () => {
    expect(['Balance', 'Table', 'Text', 'Nada'].map((c) => catalog.queryProps(c))).toEqual([['value', 'detail'], ['rows'], [], []]);
    expect(catalog.queryErrors('Balance', 'value', 3)).toEqual([]);
    expect(catalog.queryErrors('Balance', 'value', -1)).toHaveLength(1);
    expect(catalog.queryErrors('Table', 'rows', 'x')).toHaveLength(1);
  });
});

describe('la lectura', () => {
  it('vale en un componente estricto, y lo escrito se vuelve a leer igual', () => {
    const { nodes, diagnostics } = lee(pantalla(`value=${consulta('available')} detail=${consulta('currency')}`));
    expect(diagnostics).toEqual([]);
    expect(nodes[2].props).toEqual({ label: 'Saldo', value: { tool: 'account', args: { id: { $: 'account' } }, field: 'available' },
      detail: { tool: 'account', args: { id: { $: 'account' } }, field: 'currency' } });
    expect(lee(toLang(nodes, catalog))).toMatchObject({ nodes, diagnostics: [], repairs: [] });
  });

  it.each([
    ['otra herramienta', `value=${consulta('available')} detail=${consulta('x', {}, 'total')}`, /comparten una llamada/],
    ['otros argumentos', `value=${consulta('available')} detail=${consulta('x', { id: '1' })}`, /comparten una llamada/],
    ['una prop sin declarar', `value=1 note=${consulta('x')}`, /Consulta inválida en Balance\.note/],
    ['field vacío', `value=${consulta('')}`, /Consulta inválida en Balance\.value/],
    ['una herramienta que no existe', `value=${consulta('x', {}, 'nada')} detail=${consulta('y', {}, 'nada')}`, /^Consulta desconocida: nada\.$/],
    ['un argumento que falta', `value=${consulta('x', {})} detail=${consulta('y', {})}`, /^'id' is a required property$/],
  ])('rechaza %s', (_, props, motivo) => {
    const { nodes, diagnostics } = lee(pantalla(props));
    expect(nodes.map((n) => n.id)).toEqual(['root', 'acc']);
    expect(diagnostics).toEqual([{ line: 3, id: 'b', message: expect.stringMatching(motivo) }]);
  });

  it('compara los argumentos sin mirar el orden de sus claves', () => {
    const libre = createCatalog({ ...declaracion, tools: { ...tools, account: { ...tools.account, inputSchema: objeto({ a: {}, b: {} }) } } });
    expect(lee(pantalla(`value=${consulta('x', { a: { p: 1, q: 2 }, b: 1 })} detail=${consulta('y', { b: 1, a: { q: 2, p: 1 } })}`), undefined, libre)
      .diagnostics).toEqual([]);
  });

  it('cambia la referencia cuando el campo se renombra', () => {
    const { nodes } = lee(['root Stack', '  f Form', '    i Input "Cuenta" name=account', '  s Select "Cuenta" name=account options=[{"value":"1"}]',
      '  t Table columns=[{"key":"id"}] rows=[{"id":"1"}] filter={"$":"account","key":"id"}',
      `  b Balance "Saldo" value=${consulta('available')} detail=${consulta('currency')}`].join('\n'));
    const b = nodes.find((n) => n.id === 'b')!;
    expect(b.props!.value).toEqual({ tool: 'account', args: { id: { $: 'account_filtro' } }, field: 'available' });
    expect(b.props!.detail).toEqual({ tool: 'account', args: { id: { $: 'account_filtro' } }, field: 'currency' });
  });

  it('un cambio parcial puede cambiar las dos consultas a la vez, pero no una sola', () => {
    const base = mapa(lee(pantalla(`value=${consulta('available')} detail=${consulta('currency')}`)).nodes);
    const cambia = (linea: string) => applyChange(base, linea, catalog, { version: '1.1' });
    expect(cambia(`b value=${consulta('available', { id: '1' })} detail=${consulta('currency', { id: '1' })}`)).toMatchObject({ ok: true });
    expect(cambia(`b value=${consulta('available', { id: '1' })} detail="PEN"`)).toMatchObject({ ok: true });
    expect(cambia('b value=3')).toMatchObject({ ok: true });
    expect(cambia(`b value=${consulta('other')}`)).toMatchObject({ ok: true });
    expect(cambia(`b value=${consulta('available', { id: '1' })}`)).toMatchObject({ ok: false, diagnostics: [{ id: 'b' }] });
  });

  it('letra a letra queda lo mismo, y nunca enseña un descriptor a medias', () => {
    const texto = pantalla(`detail="PEN" value=${consulta('available')}`) + `  l List items=${consulta('rows')}\n`;
    const flujo = new StreamParser(catalog, '1.1');
    let vista = false;
    for (const letra of texto) {
      for (const nodo of flujo.push(letra).flat()) {
        if (nodo.id !== 'b') continue;
        vista = true;
        const value = nodo.props?.value as { field?: string } | undefined;
        if (value !== undefined) expect(value.field).toBe('available');
      }
    }
    expect(vista).toBe(true);
    const { nodes, diagnostics } = flujo.close();
    expect({ nodes, diagnostics, repairs: flujo.repairs }).toEqual(lee(texto));
    const opcional = createCatalog({ ...declaracion, components: { Balance: { ...Balance, props: { ...Balance.props, required: ['label'] } } } });
    const rapido = new Flujo(opcional.forVersion('1.1'));
    const entero = new Flujo(opcional.forVersion('1.1'));
    for (const letra of texto) {
      (entero as unknown as { arbol: unknown }).arbol = null;
      expect(rapido.alimentar(letra)).toEqual(entero.alimentar(letra));
    }
    expect(rapido.cerrar()).toEqual(entero.cerrar());
  });
});

describe('las lecturas anteriores', () => {
  it.each(['1.0', '1.2', '1.3', '1.4'] as const)('compat %s no conoce queries ni field', (compat) => {
    const motivo = (props: string) => lee(`root ${props}`, compat).diagnostics[0].message;
    expect(motivo(`Balance "Saldo" value=${consulta(undefined, {}, 'total')}`)).toBe('Consulta inválida en Balance.value.');
    expect(motivo(`List items=${consulta('rows')}`)).toBe('Consulta inválida en List.items.');
    const pantallas = new Screens(catalog, { compat });
    expect(pantallas.apply({ view: 'a', lang: true, lang11: true }, [`root List items=${consulta('rows')}`]).data).toBeNull();
    expect(lee(`root List items=${consulta(undefined, { id: '1' })}`, compat).diagnostics).toEqual([]);
    expect(systemPrompt(catalog, { compat })).not.toMatch(/"field":"name"|Balance\.value/);
  });
});

describe('el manual', () => {
  it('nombra los destinos propios sólo si hay herramientas', () => {
    const sin = createCatalog({ components: { Balance: { ...Balance, queries: undefined } }, tools });
    expect(systemPrompt(catalog)).toContain('These props also accept a query: Balance.value, Balance.detail. Queries in one node must use the same tool and args.\n');
    expect(systemPrompt(sin)).not.toContain('also accept a query');
    expect(systemPrompt(sin)).toContain('"field":"name"');
    expect(systemPrompt(createCatalog({ components: { Balance } }))).toBe(systemPrompt(createCatalog({ components: { Balance: { ...Balance, queries: undefined } } })));
  });

  it('acepta ejemplos de la app con consultas propias', () => {
    const ejemplo = `root Stack\n  b Balance "Saldo" value=${consulta(undefined, {}, 'total')}`;
    expect(systemPrompt(catalog, { examples: [ejemplo] })).toContain(ejemplo);
    expect(systemPrompt(catalog, { examples: [ejemplo], compat: '1.4' })).not.toContain(ejemplo);
  });
});

describe('la ejecución', () => {
  async function resultado(props: string, value: Json, cat = catalog) {
    const { nodes } = lee(pantalla(props), undefined, cat);
    const runtime = new ToolRuntime(cat.tools, async () => value, {}, undefined, cat);
    runtime.update(nodes, { account: '1' });
    await tick();
    const b = nodes.find((n) => n.id === 'b')!;
    return { estado: runtime.getSnapshot().queries.b, valores: runtime.queryValues(b), runtime, nodes, b };
  }

  it('reparte los campos de una sola respuesta', async () => {
    const llamadas: unknown[] = [];
    const { nodes } = lee(pantalla(`value=${consulta('available')} detail=${consulta('currency')}`) + `  c Balance "Otro" value=${consulta('available')}\n`);
    const provider: ToolProvider = async ({ args }) => { llamadas.push(args); return { available: 5, currency: 'PEN' }; };
    const runtime = new ToolRuntime(catalog.tools, provider, {}, undefined, catalog);
    runtime.update(nodes, { account: '1' });
    await tick();
    expect(nodes.map((n) => runtime.queryValues(n))).toEqual([undefined, undefined, { value: 5, detail: 'PEN' }, { value: 5 }]);
    expect(llamadas).toEqual([{ id: '1' }]);
  });

  it.each([
    ['el campo falta', 'currency', { available: 1 }, 'El resultado de «account» no trae el campo «currency».'],
    ['el nombre es heredado', '__proto__', { available: 1 }, 'El resultado de «account» no trae el campo «__proto__».'],
    ['el valor no cumple la prop', 'available', { available: 'x' }, "'x' is not of type 'number'"],
    ['el valor no cumple el esquema por $ref', 'available', { available: -1 }, '-1 is less than the minimum of 0'],
    ['el resultado no cumple el de la herramienta', 'currency', { currency: 1 }, "'available' is a required property"],
  ])('es un error si %s', async (_, field, value, message) => {
    const { estado, valores } = await resultado(`value=${consulta(field)}`, value);
    expect(estado).toEqual({ status: 'error', message });
    expect(valores).toBeUndefined();
  });

  it('es un error pedir un campo de una lista, aunque length exista', async () => {
    for (const field of ['length', '0']) {
      expect((await resultado(`value=${consulta(field, {}, 'total')}`, [1])).estado.status).toBe('error');
    }
  });

  it('un campo propio llamado __proto__ sí vale', async () => {
    expect((await resultado(`value=${consulta('__proto__')}`, JSON.parse('{"available":1,"__proto__":7}') as Json)).valores).toEqual({ value: 7 });
  });

  it('no da los valores de antes a un nodo que ahora pide otro campo', async () => {
    const { runtime, b } = await resultado(`value=${consulta('available')}`, { available: 1 });
    expect(runtime.queryValues(b)).toEqual({ value: 1 });
    expect(runtime.queryValues({ ...b, props: { ...b.props, value: { tool: 'account', args: { id: '1' }, field: 'otro' } } })).toBeUndefined();
  });

  it('unos nodos sin leer con dos llamadas en una pieza dan error y no consultan', () => {
    const nodo: UINode = { id: 'b', component: 'Balance', props: { label: 'x', value: { tool: 'total', args: {} }, detail: { tool: 'account', args: { id: '1' } } } };
    let llamadas = 0;
    const runtime = new ToolRuntime(catalog.tools, async () => { llamadas++; return 1; }, {}, undefined, catalog);
    runtime.update([nodo], {});
    runtime.retry('b');
    expect(runtime.getSnapshot().queries.b).toMatchObject({ status: 'error', message: expect.stringContaining('comparten una llamada') });
    expect(llamadas).toBe(0);
  });
});
