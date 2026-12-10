import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  applyChange, createCatalog, FenceSplitter, PacaiConversation, PacaiStream, parse, parseMessage, queryArgs, Screens,
  splitMessage, StreamParser, systemPrompt, toLang, toolValueErrors,
} from '../src/index.ts';
import type { ConversationEvent, Json, ToolSpec } from '../src/index.ts';

const input = (key: string) => ({
  type: 'object', properties: { [key]: { type: 'string' } }, required: [key], additionalProperties: false,
});
const tools = {
  tickets: { kind: 'query', description: 'Tickets', inputSchema: input('estado'), outputSchema: true },
  cerrar: { kind: 'mutation', description: 'Cierra', inputSchema: input('id'), outputSchema: true },
} satisfies Record<string, ToolSpec>;
const catalog = createCatalog({ tools });
const table = (arg: Json) => 'root Table columns=[{"key":"id"},{"key":"estado"}] '
  + `rows={"tool":"tickets","args":{"estado":${JSON.stringify(arg)}}}`;
const block = (text: string, version = '1.1') =>
  [version === '1.1' ? '```pacai-ui-lang-1.1 view=demo' : '```pacai-ui-lang view=demo', text, '```'].join('\n');

const enums = { ...input('estado'), properties: { estado: { $ref: '#/$defs/status' } },
  $defs: { status: { type: 'string', enum: ['open', 'closed'] } } };
const filters = createCatalog({ tools: {
  optional: { ...tools.tickets, inputSchema: { ...enums, required: [] } },
  required: { ...tools.tickets, inputSchema: enums },
  numeric: { ...tools.tickets, inputSchema: { ...enums, properties: { estado: { type: 'integer' } } } },
} });
const select = (values: string[]) => `selector Select name=estado options=${JSON.stringify(values.map((value) => ({ value })))}`;
const query = (name: string) => `tabla Table columns=[{"key":"id"}] rows={"tool":"${name}","args":{"estado":{"$":"estado"}}}`;

it('omite sólo referencias directas vacías opcionales y deja las obligatorias en espera', () => {
  const descriptor = { tool: 'optional', args: { estado: { $: 'estado' } } };
  const optional = filters.tools.optional.inputSchema;
  const selects = new Map([['estado', true]]);
  for (const state of [{}, { estado: null }, { estado: '' }, { estado: [] }]) {
    expect(queryArgs(descriptor, state, optional, selects)).toEqual({ args: {}, keys: ['estado'], missing: false });
    expect(queryArgs(descriptor, state, enums, selects)).toEqual({ args: {}, keys: ['estado'], missing: true });
  }
  expect(queryArgs(descriptor, { estado: null }, optional).args).toEqual({ estado: null });
  expect(queryArgs({ ...descriptor, args: { estado: '' } }, {}, optional).args).toEqual({ estado: '' });
  expect(queryArgs({ ...descriptor, args: { estado: [{ $: 'estado' }] } }, { estado: '' }, optional, selects).args)
    .toEqual({ estado: [''] });
});

it('diagnostica opciones incompatibles con línea e id en un alta y al cambiar cualquiera de los nodos', () => {
  const screen = (values: string[], tool: string) => ['root Stack > selector,tabla', select(values), query(tool)].join('\n');
  expect(parse(screen(['', 'open', 'closed'], 'optional'), filters, '1.1').diagnostics).toEqual([]);
  expect(parse(screen(['open', 'other'], 'optional'), filters, '1.1').diagnostics).toEqual([
    { line: 2, id: 'selector', message: expect.stringContaining('La opción "other"') },
  ]);
  expect(parse(screen(['', 'open'], 'required'), filters, '1.1').diagnostics[0]).toMatchObject({ line: 2, id: 'selector' });
  expect(parse(screen(['42'], 'numeric'), filters, '1.1').diagnostics[0]).toMatchObject({ line: 2, id: 'selector' });
  const initial = parse(screen(['', 'open'], 'optional'), filters, '1.1');
  const nodes = new Map(initial.nodes.map((node) => [node.id, node]));
  expect(applyChange(nodes, select(['other']), filters, '1.1')).toMatchObject({ ok: false,
    diagnostics: [{ line: 1, id: 'selector' }] });
  expect(applyChange(nodes, query('required'), filters, '1.1')).toMatchObject({ ok: false,
    diagnostics: [{ line: 1, id: 'tabla', message: expect.stringContaining('del Select «selector»') }] });
  expect(nodes.get('selector')?.props?.options).toEqual([{ value: '' }, { value: 'open' }]);
});

it('sólo repara una lista de submit con una clave sobrante y un argumento obligatorio sin fuente', () => {
  const form = (keys: string[]) => `root Form @submit={"call":"cerrar","with":${JSON.stringify(keys)}}\n  ticket Input name=ticket_id`;
  const repaired = parse(form(['ticket_id']), catalog, '1.1');
  expect(repaired.diagnostics).toEqual([]);
  expect(repaired.repairs).toEqual(['root: with mapea «id» a la clave de estado «ticket_id».']);
  expect(repaired.nodes[0].events).toEqual({ submit: { call: 'cerrar', with: { id: 'ticket_id' } } });
  for (const keys of [['ticket_id', 'otra'], ['id', 'otra'], ['ticket_id', 'ticket_id']]) {
    const result = parse(form(keys), catalog, '1.1');
    expect(result.diagnostics[0]).toMatchObject({ line: 1, id: 'root' });
    expect(result.repairs).toEqual([]);
  }
  const twoRequired = createCatalog({ tools: { cerrar: { ...tools.cerrar, inputSchema: {
    ...input('id'), properties: { id: { type: 'string' }, motivo: { type: 'string' } }, required: ['id', 'motivo'],
  } } } });
  expect(parse(form(['ticket_id']), twoRequired, '1.1').diagnostics[0]).toMatchObject({ line: 1, id: 'root' });
  const result = parse(form(['motivo', 'ticket_id']), twoRequired, '1.1');
  expect(result.diagnostics).toEqual([]);
  expect(result.nodes[0].events?.submit).toEqual({ call: 'cerrar', with: { motivo: 'motivo', id: 'ticket_id' } });
});

it('enseña el descriptor entero, el filtro remoto y el formulario mapeado en el prompt 1.1', () => {
  const prompt = systemPrompt(filters);
  expect(prompt).toContain('series={"tool":"weekly_volume"');
  expect(prompt).toContain('"status":{"$":"estado"}');
  expect(prompt).toContain('Never combine remote args and local filter= or search=');
  expect(prompt).toContain('leaves a required argument waiting');
  expect(prompt).toContain('@submit={"call":"cerrar_ticket","with":{"id":"ticket_id"}}');
  expect(prompt).toContain('Input "Ticket ID" name=ticket_id');
});

it('contrasta las consultas enlazadas con las consultas que toman valores fijos del encargo', () => {
  const prompt = systemPrompt(filters);
  expect(prompt).toContain('Use only component names declared in this catalog.');
  expect(prompt).toContain('Put values the user fixes in the request directly in query args as literals.');
  expect(prompt).toContain('Add a bound Select or Input only if the user asks to choose, filter or search.');
  const blocks = splitMessage(prompt, filters).flatMap((part) => part.type === 'ui' ? [part] : []);
  const linked = blocks.findIndex((part) => part.attrs.view === 'tickets');
  expect(linked).toBeGreaterThanOrEqual(0);
  expect(blocks[linked].lines.join('\n')).toContain('"status":{"$":"estado"}');
  expect(blocks[linked + 1]).toMatchObject({ attrs: { view: 'support_week' }, lines: [
    'root Stack',
    '  tags List items={"tool":"list_tags","args":{"inbox":"support"}}',
    expect.stringContaining('series={"tool":"weekly_volume","args":{"week":"2026-W49"}}'),
  ] });
});

it('repara ambos tipos de referencia, respeta $$ y diagnostica las claves inválidas con su línea e id', () => {
  for (const ref of ['$descripción', { $: 'descripción' }]) {
    const result = parse(table(ref), catalog, '1.1');
    expect(result.diagnostics).toEqual([]);
    expect(result.nodes[0].props?.rows).toMatchObject({ args: { estado: { $: 'descripcion' } } });
  }
  for (const ref of ['$1abc', { $: '1abc' }]) {
    expect(parse(table(ref), catalog, '1.1').diagnostics).toContainEqual(
      { line: 1, id: 'root', message: 'Referencia de estado inválida en args.' },
    );
  }
  expect(parse(table('$$descripción'), catalog, '1.1').nodes[0].props?.rows)
    .toMatchObject({ args: { estado: '$$descripción' } });
});

it('repara las claves with y fromItem de call y conserva literal el nombre de la columna', () => {
  const button = parse('root Button "Cerrar" @press={"call":"cerrar","with":["íd"]}', catalog, '1.1');
  expect(button.diagnostics).toEqual([]);
  expect(button.nodes[0].events?.press).toEqual({ call: 'cerrar', with: ['id'] });
  const row = parse(table('abierto') + ' @row_press={"call":"cerrar","fromItem":{"íd":"identificación"}}', catalog, '1.1');
  expect(row.diagnostics).toEqual([]);
  expect(row.nodes[0].events?.row_press).toEqual({ call: 'cerrar', fromItem: { id: 'identificación' } });
  expect(parse(table('abierto') + ' @row_press={"call":"cerrar","fromItem":{"íd":"a","id":"b"}}', catalog, '1.1').diagnostics)
    .toContainEqual(expect.objectContaining({ line: 1, id: 'root', message: expect.stringContaining('Argumentos inválidos en call') }));
});

it('mapea argumentos a claves ASCII de estado, conserva el mapa al escribir y valida cada fuente', () => {
  const form = 'root Form @submit={"call":"cerrar","with":{"id":"identificación"}}\n  ident Input name=identificación';
  const parsed = parse(form, catalog, '1.1');
  expect(parsed.diagnostics).toEqual([]);
  expect(parsed.repairs).toEqual(expect.arrayContaining([expect.stringContaining('identificación → identificacion')]));
  expect(parsed.nodes[0].events?.submit).toEqual({ call: 'cerrar', with: { id: 'identificacion' } });
  expect(parse(toLang(parsed.nodes, catalog), catalog, '1.1').nodes).toEqual(parsed.nodes);
  const row = table('abierto') + ' @row_press={"call":"cerrar","fromItem":{"id":"ticket_id"},"with":{"id":"seleccion"}}';
  expect(parse(row, catalog, '1.1').diagnostics).toContainEqual(
    { line: 1, id: 'root', message: 'Un argumento de call tiene más de una fuente.' },
  );
  const wrongArg = form.replace('"id":"identificación"', '"otro":"identificación"');
  expect(parse(wrongArg, catalog, '1.1').diagnostics[0]).toMatchObject({ line: 1, id: 'root',
    message: expect.stringContaining("('otro' was unexpected)") });
  const wrongKey = form.replace('"id":"identificación"', '"id":"1identificación"');
  expect(parse(wrongKey, catalog, '1.1').diagnostics[0].message).toContain('Argumentos inválidos en call');
  expect(parse(form, catalog).diagnostics).not.toEqual([]);
});

it('usa la versión de cada ejemplo y documenta los argumentos de call en el manual', () => {
  const source = table('$estado');
  const prompt = systemPrompt(catalog, { examples: [source, block(source), block(source, '1.0'), block('root Text "Hola"', '1.0')] });
  const examples = prompt.split('Application screen examples:\n')[1];
  expect(examples.match(/pacai-ui-lang-1\.1/g)).toHaveLength(2);
  expect(examples).toContain('root Text "Hola"');
  expect(examples).toContain('"estado":{"$":"estado"}');
  expect(prompt).toContain('Actions: call, open_url, send, set');
  expect(prompt).toContain('with is required');
  expect(prompt.trimStart().split('\n')[0]).toContain('exactly with ```pacai-ui-lang-1.1 view=name');
  expect(prompt).toContain('Do not use pacai-ui-1.1 or pacai-ui.');
  expect(prompt).toContain('```pacai-ui-lang-1.1 view=tickets\nroot Stack');
  expect(prompt).toContain('"with":{"assignee":"asignado_a"}');
  expect(systemPrompt(createCatalog())).not.toContain('Actions: call');
});

const aliasBlock = (body: string) => block(body).replace('pacai-ui-lang-1.1', 'pacai-ui-1.1');
const fenceRepair = 'pacai-ui-1.1 → pacai-ui-lang-1.1';

it('repara la valla abreviada en el lector, en un alta, en un cambio y en el stream dividido', () => {
  const body = table('abierto');
  const source = aliasBlock('\n' + body);
  const attrs = { view: 'demo', lang: true, lang11: true, alias11: true };
  expect(splitMessage(source, catalog)).toEqual([{ type: 'ui', attrs, lines: [body] }]);
  expect(splitMessage(source, '1.1')).toEqual(splitMessage(source, catalog));
  expect(splitMessage(source)).toEqual([{ type: 'text', text: source }]);
  const screens = new Screens(catalog);
  expect(screens.apply(attrs, [body])).toMatchObject({ data: { rev: 1, version: '1.1' }, errors: [], repairs: [fenceRepair] });
  expect(parseMessage(aliasBlock(table('cerrado')), screens)).toMatchObject([{ type: 'ui', rev: 2, repairs: [fenceRepair] }]);
  expect(new Screens(createCatalog()).apply(attrs, [body]).data).toBeNull();

  const splitter = new FenceSplitter(true);
  expect(splitter.push('```pacai-ui-1')).toEqual([]);
  expect(splitter.push('.1 view=demo\n \n')).toEqual([]);
  expect(splitter.push(body).slice(0, 1)).toEqual([{ type: 'open', attrs }]);
  const stream = new PacaiStream(catalog, { fenced: true });
  for (const ch of source.slice(0, source.indexOf(body))) stream.push(ch);
  expect(stream.snapshot.attrs).toBeNull();
  expect(stream.push(body)).toEqual([]);
  expect(stream.snapshot.repairs).toEqual([fenceRepair]);
  expect(stream.push('\n').flat()).toMatchObject([{ id: 'root' }]);
  stream.push('```');
  expect(stream.close().diagnostics).toEqual([]);
  expect(stream.snapshot).toMatchObject({ text: '', json: false, attrs, repairs: [fenceRepair] });

  const disabled = new PacaiStream(createCatalog(), { fenced: true });
  disabled.push(source);
  disabled.close();
  expect(disabled.snapshot).toMatchObject({ text: source, nodes: [], repairs: [] });

  const json = new PacaiStream(catalog, { fenced: true });
  json.push('```pacai-ui\n{"profile":"pacai.ui/1.1"}\n```');
  json.close();
  expect(json.snapshot).toMatchObject({ json: true, text: '', nodes: [], repairs: [] });
});

it.each(['\n  {"profile":"pacai.ui/1.1"}', '\n  [{"id":"root"}]', '\n '])(
  'deja como texto una valla abreviada vacía o con cuerpo JSON (%s)',
  async (body) => {
    const source = aliasBlock(body) + '\n' + block('root Text "Después"');
    const parts = splitMessage(source, catalog);
    expect(parts.map((part) => part.type)).toEqual(['text', 'ui']);
    const stream = new PacaiStream(catalog, { fenced: true });
    for (const ch of source) stream.push(ch);
    stream.close();
    expect(stream.snapshot.repairs).toEqual([]);
    expect(stream.snapshot.text).toBe(aliasBlock(body) + '\n');
    const events: ConversationEvent[] = [];
    const conversation = new PacaiConversation({ catalog, model: async function* () { yield* source; } });
    const { applied } = await conversation.say('Hola', { onEvent: (e) => events.push(e) });
    expect(applied).toMatchObject([{ errors: [], repairs: [], data: { version: '1.1' } }]);
    expect(events.flatMap((e) => e.type === 'text' ? [e.delta] : []).join('')).toBe(aliasBlock(body) + '\n');
  },
);

it('emite la reparación de la valla en los eventos parciales y finales de PacaiConversation', async () => {
  const source = aliasBlock('root Text "Hola"');
  const events: ConversationEvent[] = [];
  const conversation = new PacaiConversation({ catalog: createCatalog(), version: '1.1',
    model: async function* () { yield* source; } });
  const { applied } = await conversation.say('Hola', { onEvent: (e) => events.push(e) });
  expect(applied).toMatchObject([{ errors: [], repairs: [fenceRepair], data: { version: '1.1' } }]);
  expect(events.filter((e) => e.type === 'screen')).toMatchObject([
    { partial: true, repairs: [fenceRepair] }, { partial: false, repairs: [fenceRepair] },
  ]);
  expect(events.some((e) => e.type === 'text')).toBe(false);
});

it('mantiene la valla 1.1 como texto salvo habilitación por catálogo o versión explícita', async () => {
  const texto = block('root Text "Hola"');
  const base = createCatalog();
  const screens = new Screens(base);
  expect(splitMessage(texto)).toEqual([{ type: 'text', text: texto }]);
  expect(splitMessage(texto, catalog)[0].type).toBe('ui');
  expect(splitMessage(texto, '1.1')[0].type).toBe('ui');
  expect(parseMessage(texto, screens)).toEqual([{ type: 'text', text: texto }]);
  expect(screens.apply({ lang: true, lang11: true, view: 'demo' }, ['root Text "Hola"']).data).toBeNull();
  expect(parseMessage(texto, new Screens(base, '1.1'))[0]).toMatchObject({ type: 'ui', version: '1.1' });
  const stream = new PacaiStream(base, { fenced: true });
  stream.push(texto);
  stream.close();
  expect(stream.snapshot.text).toBe(texto);
  expect(stream.snapshot.nodes).toEqual([]);
  const conversation = new PacaiConversation({ catalog: base, model: async () => texto });
  const events: string[] = [];
  expect((await conversation.say('Hola', { onEvent: (e) => events.push(e.type) })).applied).toEqual([]);
  expect(events).toContain('text');
  expect(events).not.toContain('screen');
});

it('usa la versión de la valla aunque el stream esté habilitado para 1.1', () => {
  const stream = new PacaiStream(catalog, { fenced: true, version: '1.1' });
  stream.push(block(table('$estado'), '1.0'));
  expect(stream.close().diagnostics.length).toBeGreaterThan(0);
  stream.reset();
  stream.push(block(table('$estado')));
  expect(stream.close().diagnostics).toEqual([]);
  expect(stream.snapshot.nodes[0].props?.rows).toMatchObject({ tool: 'tickets' });
});

it('publica el descriptor sólo después de recibir toda su línea', () => {
  const reader = new StreamParser(catalog, '1.1');
  const text = table('$estado');
  for (const character of text) {
    const published = reader.push(character).flat();
    expect(published.every((node) => !node.props?.rows || Array.isArray(node.props.rows))).toBe(true);
  }
  expect(reader.push('\n').flat()[0].props?.rows).toMatchObject({ args: { estado: { $: 'estado' } } });
});

it('actualiza la consulta si la reparación del filtro renombra el Select', () => {
  const text = ['root Stack', '  selector Select name=prio options=[{"value":"open"}]',
    '  form Form', '    campo Input name=prio',
    `  ${table('$prio').replace('root Table', 'tabla Table')} filter={"$":"prio","key":"estado"}`,
  ].join('\n');
  const { nodes, diagnostics } = parse(text, catalog, '1.1');
  expect(diagnostics).toEqual([]);
  expect(nodes.find((node) => node.id === 'selector')?.props?.name).toBe('prio_filtro');
  expect(nodes.find((node) => node.id === 'tabla')?.props?.rows).toMatchObject({ args: { estado: { $: 'prio_filtro' } } });
});

it('valida ciclos, referencias a la raíz, format y claves admisibles de entrada', () => {
  const withSchema = (outputSchema: ToolSpec['outputSchema']) =>
    createCatalog({ tools: { tickets: { ...tools.tickets, outputSchema } } });
  expect(() => withSchema({ $ref: '#/$defs/a', $defs: { a: { $ref: '#/$defs/b' }, b: { $ref: '#/$defs/a' } } })).toThrow();
  expect(() => withSchema({ $ref: '#' })).toThrow();
  const schema = { type: 'string', format: 'date', $defs: { copia: { $ref: '#' } } };
  expect(withSchema(schema).tools.tickets.outputSchema).toEqual(schema);
  expect(toolValueErrors(schema, 'sin-validar-fecha')).toEqual([]);
  expect(() => createCatalog({ tools: { cerrar: { ...tools.cerrar, inputSchema: input('1id') } } })).toThrow();
  expect(() => createCatalog({ tools: { tickets: {
    ...tools.tickets, inputSchema: { ...input('estado'), patternProperties: { '^x': { type: 'string' } } },
  } } })).toThrow();
});

it('el runtime usa sintaxis de asignación disponible en ES2020', () => {
  const source = readFileSync(new URL('../src/runtime/tools.ts', import.meta.url), 'utf8');
  expect(source).not.toMatch(/\|\|=|&&=|\?\?=/);
});
