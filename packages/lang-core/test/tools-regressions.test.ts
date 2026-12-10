import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  createCatalog, PacaiConversation, PacaiStream, parse, parseMessage, Screens, splitMessage, StreamParser,
  systemPrompt, toolValueErrors,
} from '../src/index.ts';
import type { Json, ToolSpec } from '../src/index.ts';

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

it('usa la versión de cada ejemplo y documenta los argumentos de call en el manual', () => {
  const source = table('$estado');
  const prompt = systemPrompt(catalog, { examples: [source, block(source), block(source, '1.0'), block('root Text "Hola"', '1.0')] });
  const examples = prompt.split('Application screen examples:\n')[1];
  expect(examples.match(/pacai-ui-lang-1\.1/g)).toHaveLength(2);
  expect(examples).toContain('root Text "Hola"');
  expect(examples).toContain('"estado":{"$":"estado"}');
  expect(prompt).toContain('Actions: call, open_url, send, set');
  expect(prompt).toContain('with is required');
  expect(prompt).toContain('must match the state key and the mutation argument name');
  expect(systemPrompt(createCatalog())).not.toContain('Actions: call');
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
