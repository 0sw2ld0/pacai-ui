import { describe, expect, it } from 'vitest';
import { PacaiConversation, PacaiStream, Screens, StreamParser, applyChange, createCatalog, parse, splitMessage } from '../src/index.ts';
import type { ConversationEvent } from '../src/index.ts';
import { parseMessage } from '../src/runtime/message.ts';
import testCases from '../../../conformance/casos/recuperacion-1.2.json';
import herramientas from '../../../conformance/catalogos/herramientas.json';
import type { LanguageVersion, ToolSpec } from '../src/index.ts';

const catalog = createCatalog({ tools: { list_items: {
  kind: 'query', description: 'List the items.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  outputSchema: { type: 'array' },
} } });
const block = (body: string, view = 'panel') => '```pacai-ui-lang-1.1 view=' + view + '\n' + body + '\n```';

const heading = 'root Stack direction=vertical gap=medium\n  title Text "Service overview" style=title\n'
  + '  panel Card "Details for the current reporting period" subtitle="Review the underlying data below"\n'
  + '    before Text "This text appears immediately above the current selection." style=body\n';
const footer = '\n    after Text "You can review and export the details from this panel." style=caption\n'
  + '  end Button "Download this report" variant=secondary @press={"send":"download_report"}';

describe('recuperación 1.1 con un modelo fijo', () => {
  it.each([
    ['prop ausente', 'target Text', 'target Text "Status: available"'],
    ['componente desconocido', 'target UnknownWidget "Filter records"', 'target Button "Filter records"'],
    ['línea partida ilegible', 'target Table columns=[\n    {"key":"name" "label":"Name"}] rows=[]',
      'target Table columns=[{"key":"name","label":"Name"}] rows=[]'],
  ])('%s restaura la pantalla original y mide el coste del intercambio', async (testCase, failure, fix) => {
    const body = heading + '    ' + failure + footer;
    const full = heading + '    ' + fix + footer;
    const fixed = block(fix);
    let calls = 0;
    const events: ConversationEvent[] = [];
    const conv = new PacaiConversation({ catalog, retry: true, model: async () => (++calls === 1 ? block(body) : fixed) });
    const result = await conv.say('Show the report.', { onEvent: (event) => events.push(event) });
    expect(calls).toBe(2);
    expect(result.applied[0].errors.length).toBeGreaterThan(0);
    expect(result.retry?.request).toContain('target (parent: panel, position: 2)');
    expect(result.retry?.request).toContain(failure.split('\n')[0]);
    expect(result.retry?.request).not.toContain('This text appears immediately');
    expect(result.retry?.applied[0]).toMatchObject({ errors: [], data: { view: 'panel', rev: 2, op: 'patch' } });
    expect(result.retry?.applied[0].data?.nodes.map((node) => node.id)).toEqual(['panel', 'target']);
    expect(Object.values(conv.screens.get('panel')!.nodes)).toEqual(parse(full, catalog, '1.1').nodes);
    expect(events.filter((event) => event.type === 'retry')).toHaveLength(1);

    // El reintento histórico, todavía accesible en 1.0, usaba esta misma rama para altas 1.1 con sangría.
    const legacy = new StreamParser(catalog, { version: '1.1', compat: '1.0' });
    legacy.push(body);
    const oldRequest = legacy.retryRequest(legacy.close().diagnostics)
      + '\nDevuélvelas en un bloque ```pacai-ui-lang-1.1 con el mismo view.';
    const bytes = (value: string) => Buffer.byteLength(value, 'utf8');
    const before = { request: bytes(oldRequest), reply: bytes(block(full)) };
    const after = { request: bytes(result.retry!.request), reply: bytes(fixed) };
    expect(after.reply).toBeLessThan(before.reply);
    expect(after.request + after.reply).toBeLessThan(before.request + before.reply);
    console.info(testCase, { antes: before, después: after });
  });

  it('ignora cambios a nodos válidos y conserva hijos de un contenedor rechazado', () => {
    const parser = new StreamParser(catalog, '1.1');
    parser.push('root Stack > first,broken,last\nfirst Text "First"\nbroken Unknown > detail\n  detail Text "Detail"\nlast Text "Last"');
    const { nodes, diagnostics } = parser.close();
    expect(nodes.map((node) => node.id)).toEqual(['root', 'first', 'last']);
    expect(parser.retryRequest(diagnostics)).toContain('broken (parent: root, position: 2)');
    const result = parser.retry('first Text "Different"\nbroken Card "Recovered" > first\nlast Text "Wrong"');
    expect(result.diagnostics).toEqual([]);
    expect(result.nodes).toEqual(parse('root Stack\n  first Text "First"\n  broken Card "Recovered"\n'
      + '    detail Text "Detail"\n  last Text "Last"', catalog, '1.1').nodes);
    expect(result.nodes[1]).toBe(nodes[1]);
  });

  it('rechaza un reintento para otra vista o para una revisión que ya cambió', () => {
    const conv = new PacaiConversation({ catalog, retry: true, model: async () => '' });
    const body = 'root Stack\n  item Text';
    conv.receiveAssistant(block(body));
    expect(conv.receiveRetry(block('item Text "Fixed"', 'other'))[0].data).toBeNull();
    expect(conv.screens.rev('panel')).toBe(1);
    expect(conv.screens.get('other')).toBeUndefined();
    conv.receiveAssistant(block(body, 'fresh'));
    conv.screens.apply({ view: 'fresh', lang11: true }, ['root Stack gap=large']);
    expect(conv.receiveRetry(block('item Text "Fixed"', 'fresh'))[0]).toMatchObject({ data: null, errors: [expect.stringContaining('cambió')] });
    expect(conv.screens.rev('fresh')).toBe(2);
  });

  it('publica la primera revisión si el primer intento dejó la raíz fuera', () => {
    const conv = new PacaiConversation({ catalog, retry: true, model: async () => '' });
    const source = 'root Stack\n  detail Text "Detail"';
    expect(conv.receiveAssistant(block(source.replace('root Stack', 'root Unknown')))[0].data).toBeNull();
    expect(conv.retryRequest).toContain('root (parent: none)');
    expect(conv.receiveRetry(block('root Stack'))[0]).toMatchObject({ data: { rev: 1, op: 'replace' }, errors: [] });
    expect(Object.values(conv.screens.get('panel')!.nodes)).toEqual(parse(source, catalog, '1.1').nodes);
  });

  it('un cambio plano rechazado conserva la línea original del padre y las líneas válidas pendientes', () => {
    const conv = new PacaiConversation({ catalog, retry: true, model: async () => '' });
    conv.receiveAssistant(block('root Stack > title,keep\ntitle Text "Original"\nkeep Text "Keep"'));
    conv.receiveAssistant(block('root Stack > title,item,keep\ntitle Text "New title"\nitem Text'));
    expect(conv.screens.rev('panel')).toBe(1);
    expect(conv.retryRequest).toContain('item (parent: root, position: 2)');
    expect(conv.retryRequest).not.toContain('root Stack >');
    expect(conv.receiveRetry(block('item Text "Added"\ntitle Text "Wrong"\nkeep Text "Ignored"'))[0].data)
      .toMatchObject({ op: 'patch', view: 'panel', rev: 2 });
    expect(conv.screens.get('panel')!.nodes).toMatchObject({ root: { children: ['title', 'item', 'keep'] },
      title: { props: { text: 'New title' } }, item: { props: { text: 'Added' } }, keep: { props: { text: 'Keep' } } });
  });
});

describe('lector 1.2 por defecto con y sin herramientas', () => {
  it.each(testCases.filter((testCase) => testCase.original !== undefined))('$nombre recupera la pantalla original', async (testCase) => {
    const version = testCase.version as LanguageVersion;
    const catalog = createCatalog(version === '1.1' ? { tools: herramientas as Record<string, ToolSpec> } : undefined);
    const responses = [testCase.texto!, ...(testCase.reintento === undefined ? [] : [testCase.reintento])];
    const events: ConversationEvent[] = [];
    const conv = new PacaiConversation({ catalog, model: async function* () {
      const next = responses.shift();
      if (next === undefined) throw new Error('Llamada inesperada al modelo fijo.');
      yield* next;
    } });
    const result = await conv.say('Show the tickets.', { onEvent: (event) => events.push(event) });

    expect(responses).toEqual([]);
    expect(conv.screens.compat).toBe('1.5');
    expect(conv.screens.version('panel')).toBe(version);
    expect(Object.values(conv.screens.get('panel')!.nodes)).toEqual(parse(testCase.original!, catalog, { version }).nodes);
    if (testCase.reintento === undefined) {
      expect(result.retry).toBeUndefined();
      expect(result.applied[0].errors).toEqual([]);
      expect(result.applied[0].repairs.length).toBeGreaterThan(0);
    } else {
      expect(result.retry!.request).toContain(version === '1.1' ? 'pacai-ui-lang-1.1 view=panel' : 'pacai-ui-lang view=panel');
      expect(result.retry!.applied[0]).toMatchObject({ data: { op: 'patch', view: 'panel', rev: 2 }, errors: [] });
      expect(events.filter((event) => event.type === 'retry')).toHaveLength(1);
    }
  });

  it('mantiene la compatibilidad elegida al restaurar pantallas y conversaciones', () => {
    const catalog = createCatalog();
    const text = '```pacai-ui-es view=demo\nroot Text "Hola"\n```';
    const legacyOptions = { catalog, compat: '1.0' as const, model: async () => '' };
    const legacy = new PacaiConversation(legacyOptions);
    const recovered = PacaiConversation.fromJSON(legacy.toJSON(), legacyOptions);
    expect(recovered.retry).toBe(false);
    expect(parseMessage(text, recovered.screens)).toEqual([{ type: 'text', text: text }]);
    expect(recovered.receiveAssistant(text)).toEqual([]);
    expect(splitMessage(text, { compat: '1.0' })).toEqual([{ type: 'text', text: text }]);
    expect(splitMessage(text, { catalog })[0].type).toBe('ui');
  });

  it.each(['1.0', '1.1'] as const)('applyChange descarta prosa con sintaxis %s y conserva el modo histórico', (version) => {
    const base = new Map(parse('root Text "Antes"', catalog, { version }).nodes.map((node) => [node.id, node]));
    const change = 'Here is the updated title.\nroot Text "Después"';
    expect(applyChange(base, change, catalog, { version })).toMatchObject({
      ok: true, nodes: [{ id: 'root', props: { text: 'Después' } }], notices: ['Línea 1: se descarta texto dentro del bloque.'],
    });
    expect(applyChange(base, change, catalog, { version, compat: '1.0' })).toMatchObject({ ok: false, diagnostics: [{ line: 1 }] });
  });

  it('ubica la sangría conflictiva en un cambio rechazado', () => {
    const screens = new Screens(catalog);
    const attrs = { view: 'demo', lang: true };
    screens.apply(attrs, ['root Stack > a,b', 'a Text "A"', 'b Text "B"']);
    const change = screens.apply(attrs, ['root Stack > a,b', '  a Text "A"', '    b Text "B"']);
    expect(change).toMatchObject({ data: null, errors: [expect.stringContaining('Línea 3 (b)')],
      repairs: ['Línea 3 (b): sangría ambigua en el cambio.'] });
    expect(screens.rev('demo')).toBe(1);
  });
});

describe('reparaciones de lectura', () => {
  it.each([
    ['pacai-ui-es', 'root Stack', '1.0', 'pacai-ui-es → pacai-ui-lang'],
    ['pacai-ui-lang2-1.1', 'root List items={"tool":"list_items","args":{}}', '1.1', 'pacai-ui-lang2-1.1 → pacai-ui-lang-1.1'],
    ['pacai-ui-lang2-1.1', 'root Stack', '1.0', 'pacai-ui-lang2-1.1 → pacai-ui-lang'],
    ['pacai-ui-lang', 'root Stack', '1.0', 'El primer nodo iba pegado a la valla.'],
  ] as const)('lee %s en el mensaje y en el stream con valla', (name, root, version, note) => {
    const inline = name === 'pacai-ui-lang';
    const source = '```' + name + ' view=demo' + (inline ? ' ' : '\n\n') + root + '\n```';
    const current = version === '1.1' ? catalog : createCatalog();
    const conv = new PacaiConversation({ catalog: current, model: async () => '' });
    expect(parseMessage(source, conv.screens)).toMatchObject([{ type: 'ui', repairs: [note] }]);
    expect(conv.screens.version('demo')).toBe(version);
    const stream = new PacaiStream(current, { fenced: true });
    for (const char of source) stream.push(char);
    expect(stream.close().diagnostics).toEqual([]);
    expect(stream.snapshot).toMatchObject({ nodes: [{ id: 'root' }], repairs: [note], text: '' });
  });

  it.each(['Use this as prose.', '{"root":1}', '[{"id":"root"}]', 'root Text', 'root Unknown', ''])
  ('mantiene como texto una valla cuyo primer contenido útil no es un nodo válido (%s)', (content) => {
    const source = '```pacai-ui-es view=demo\n' + content + '\n```';
    expect(splitMessage(source, catalog)).toEqual([{ type: 'text', text: source }]);
    const stream = new PacaiStream(catalog, { fenced: true });
    for (const char of source) stream.push(char);
    stream.close();
    expect(stream.snapshot).toMatchObject({ nodes: [], repairs: [], text: source });
  });

  it('descarta prosa sin reintento y muestra el padre elegido para una sangría ambigua', async () => {
    const source = block('root Stack > left,right,note\n  left Card "Left"\n    note Text "Note"\n'
      + '  This is the next section.\n  right Card "Right"\n     details Text "Details"');
    const conv = new PacaiConversation({ catalog, retry: true, model: async () => source });
    const result = await conv.say('Show sections.');
    expect(result.retry).toBeUndefined();
    expect(result.applied[0]).toMatchObject({ errors: [], repairs: [expect.stringContaining('Línea 4'),
      expect.stringContaining('Línea 6 (details)'), expect.stringContaining('Línea 3 (note)')] });
    expect(conv.screens.get('panel')!.nodes).toMatchObject({ root: { children: ['left', 'right', 'note'] }, right: { children: ['details'] } });
  });

  it('la prosa sangrada antes de root no determina la sangría del árbol', () => {
    const body = 'root Stack\n  label Text "Visible"';
    const expected = parse(body, catalog, '1.1');
    expect(parse('    Here is your screen.\n' + body, catalog, '1.1')).toEqual({ ...expected,
      repairs: ['Línea 1: se descarta texto dentro del bloque.'] });
  });
});
