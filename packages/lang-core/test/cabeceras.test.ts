import { describe, expect, it } from 'vitest';
import { PacaiConversation, PacaiStream, Screens, createCatalog, parse, parseMessage, splitMessage } from '../src/index.ts';
import type { ConversationEvent } from '../src/index.ts';

const catalog = createCatalog();
const BODY = 'root Stack\n  title Text "Compras"\n  total Text "S/ 120.50"';
const block = (header: string) => `${header}\n${BODY}\n\`\`\``;

async function turn(replies: string[], step = 1, options: { retry?: boolean; compat?: '1.3' | '1.4' } = {}) {
  let n = 0;
  const conv = new PacaiConversation({ catalog, ...options, model: async function* () {
    const text = replies[n++];
    for (let i = 0; i < text.length; i += step) yield text.slice(i, i + step);
  } });
  const events: ConversationEvent[] = [];
  const r = await conv.say('¿Qué compré?', { onEvent: (e) => events.push(e) });
  const prose = events.map((e) => (e.type === 'text' ? e.delta : '')).join('');
  return { conv, r, eventos: events, prose: prose, calls: n };
}

describe('malformed headers', () => {
  it.each([
    ['```pacai-ui-lang view= compras', 'compras'],
    ['```pacai-ui-lang view =compras', 'compras'],
    ['```pacai-ui-lang view = compras', 'compras'],
    ['```pacai-ui-lang view: compras', 'compras'],
    ['```pacai-ui-lang view:compras', 'compras'],
    ['```pacai-ui-lang View=compras', 'compras'],
    ['```pacai-ui-lang {view=compras}', 'compras'],
    ['```pacai-ui-lang, view=compras', 'compras'],
    ['```pacai-ui-lang view="compras"', 'compras'],
    ["```pacai-ui-lang view='Mis compras'", 'mis_compras'],
    ['```pacai-ui-lang view=“Mis compras”', 'mis_compras'],
    ['```pacai-ui-lang view=mis compras', 'mis_compras'],
    ['```pacai-ui-lang view=compras-Año', 'compras_ano'],
    ['```pacai-ui-lang view=2026', 'view_2026'],
    ['```pacai-ui-lang view=compras title="Mis compras"', 'compras'],
    ['```pacai-ui-lang title="Mis compras" view=compras', 'compras'],
    ['```pacai-ui-lang compras', 'compras'],
    ['```PACAI-UI-Lang view=compras', 'compras'],
    ['```pacai_ui_lang view=compras', 'compras'],
    ['```pacai-lang view=compras', 'compras'],
    ['``` pacai-ui-lang view=compras', 'compras'],
    ['````pacai-ui-lang view=compras', 'compras'],
    ['~~~ pacai-ui-lang view=compras', 'compras'],
  ])('%s opens the screen, whole and in chunks', async (header, view) => {
    const marker = /^[`~]+/.exec(header)![0];
    const text = `Aquí va:\n${header}\n${BODY}\n${marker}\nListo.`;
    for (const step of [1, 7, text.length]) {
      const { conv, r, prose: prose, calls: calls, eventos: events } = await turn([text], step);
      expect(calls).toBe(1);
      expect(r.applied).toMatchObject([{ view: view, errors: [], repairs: [expect.stringContaining(`view=${view}`)] }]);
      expect(Object.keys(conv.screens.get(view)!.nodes)).toEqual(['root', 'title', 'total']);
      expect(prose).toBe('Aquí va:\nListo.');
      expect(events.some((e) => e.type === 'screen' && e.partial)).toBe(true);
      const stream = new PacaiStream(catalog, { fenced: true });
      for (let i = 0; i < text.length; i += step) stream.push(text.slice(i, i + step));
      stream.close();
      expect(stream.snapshot).toMatchObject({ text: 'Aquí va:\nListo.', diagnostics: [], attrs: { view: view } });
      expect(stream.snapshot.nodes).toHaveLength(3);
    }
  });

  it('an opening after a sentence, and the name on the line below', async () => {
    const sentence = await turn([block('Aquí va: ```pacai-ui-lang view= compras')]);
    expect(sentence.conv.screens.last).toBe('compras');
    expect(sentence.prose).toBe('Aquí va:\n');
    expect((await turn([block('```pacai-ui-lang view=\ncompras')])).conv.screens.last).toBe('compras');
    expect((await turn([block('```pacai-ui-lang view=')])).conv.screens.last).toBe('pantalla');
  });

  it('a change with a loosely written header does not need a whole node', () => {
    const screens = new Screens(catalog);
    parseMessage(block('```pacai-ui-lang view=compras'), screens);
    expect(parseMessage('```pacai-ui-lang view: "Compras"\ntotal "S/ 99.00"\n```', screens)).toMatchObject([{ type: 'ui', view: 'compras', errors: [] }]);
    expect(screens.get('compras')!.nodes.total.props).toEqual({ text: 'S/ 99.00' });
  });

  it('pacai-ui opens a screen in the language and leaves JSON as it was', async () => {
    const { conv, eventos: events } = await turn([block('```pacai-ui view=compras')]);
    expect(conv.screens.last).toBe('compras');
    expect(events.some((e) => e.type === 'screen' && e.partial)).toBe(true);
    expect(splitMessage('```pacai-ui view=x\n{"id":"root"}\n```', catalog)).toEqual([{ type: 'ui', attrs: { view: 'x' }, lines: ['{"id":"root"}'] }]);
  });

  it.each([
    '```pacai-ui-lang``` view= es como empieza un bloque.',
    'Usa ```pacai-ui-lang view= x``` para abrirlo.',
    '***pacai-ui-lang view*** es el formato.\nNada más.',
    '```pacai-ui-lang es el nombre de la valla\nEsto no es una pantalla.\n```',
    '```js\nconst root = 1;\n```',
    '```text\n' + BODY + '\n```\nAsí se escribe.',
    'root cause: the server was down.\nWe fixed it.',
    'pacai es un formato.\nSe escribe por líneas.',
  ])('stays text and nothing is requested: %s', async (text) => {
    for (const step of [1, text.length]) {
      const { r, prose: prose, calls: calls } = await turn([text], step);
      expect(calls).toBe(1);
      expect(r.applied).toEqual([]);
      expect(prose).toBe(text);
    }
  });

  it("compat: '1.3' changes nothing", async () => {
    const text = block('```pacai-ui-lang view= compras');
    const { r, prose: prose, calls: calls } = await turn([text], 1, { compat: '1.3' });
    expect([r.applied, prose, calls]).toEqual([[], text, 1]);
  });
});

describe('unrecognized block', () => {
  const good = block('```pacai-ui-lang view=compras');

  it.each([
    ['una sola comilla', block('`pacai-ui-lang view=compras')],
    ['sin marca', `pacai-ui-lang view=compras\n${BODY}`],
    ['otra valla', block('```')],
    ['otro nombre', block('```ui')],
    ['sin valla', BODY],
  ])('%s: gives a notice, asks for the screen once and does not show it raw', async (_, bad) => {
    for (const step of [1, 7, bad.length]) {
      const { conv, r, eventos: events, prose: prose, calls: calls } = await turn(['Va:\n' + bad, good], step);
      expect(calls).toBe(2);
      expect(prose).toBe('Va:\n');
      expect(r.applied).toMatchObject([{ view: null, data: null, errors: [expect.stringContaining('no se reconoce la cabecera')] }]);
      expect(events.map((e) => e.type).filter((t) => t !== 'text')).toEqual(['rejected', 'retry', 'screen', 'done']);
      expect(r.retry!.request).toContain('```pacai-ui-lang view=name');
      expect(Object.keys(conv.screens.get('compras')!.nodes)).toHaveLength(3);
    }
  });

  it('a change with an unreadable header is requested with the current view; prose naming an id is not', async () => {
    const { conv } = await turn([good]);
    conv.receiveAssistant('`pacai-ui-lang view=compras`');
    expect(conv.retryRequest).toBeNull();
    conv.receiveAssistant('PACAI dice:\ntotal de las compras del mes');
    expect(conv.retryRequest).toBeNull();
    conv.receiveAssistant('pacai-ui-lang view=compras\ntotal "S/ 99.00"');
    expect(conv.retryRequest).toContain('use view=compras if the block changes the current screen');
    conv.prepareRetry();
    expect(conv.receiveRetry('```pacai-ui-lang view=compras\ntotal "S/ 99.00"\n```')).toMatchObject([{ view: 'compras', data: { op: 'patch' } }]);
  });

  it('does not insist if the fix is not recognized either', async () => {
    const bad = block('`pacai-ui-lang view=compras');
    const { r, calls: calls, conv } = await turn([bad, bad]);
    expect(calls).toBe(2);
    expect(r.retry!.applied).toMatchObject([{ data: null }]);
    expect(conv.retryRequest).toBeNull();
  });

  it('a stray copy after the good screen is set aside without asking for it', async () => {
    const text = good + '\nListo.\n' + BODY;
    for (const step of [1, text.length]) {
      const { r, prose: prose, calls: calls } = await turn([text], step);
      expect(calls).toBe(1);
      expect(prose).toBe('Listo.\n');
      expect(r.applied).toMatchObject([{ view: 'compras', errors: [], repairs: [expect.stringContaining('repite una pantalla')] }]);
    }
    expect(parseMessage(text, new Screens(catalog))).toMatchObject([{ type: 'ui', repairs: [expect.stringContaining('repite')] }, { type: 'text' }]);
  });

  it('root on its own is not the view name', () => {
    const conv = new PacaiConversation({ catalog, model: async () => '' });
    conv.receiveAssistant('```pacai-ui-lang\nroot\n  a Text "A"\n```');
    expect(conv.screens.rev('root')).toBeNull();
  });

  it('with retry: false it only gives a notice', async () => {
    const { r, calls: calls } = await turn([BODY], 1, { retry: false });
    expect(calls).toBe(1);
    expect(r.applied).toMatchObject([{ data: null, errors: [expect.any(String)] }]);
  });

  it('parseMessage and PacaiStream also give a notice', () => {
    expect(parseMessage('Va:\n' + BODY, new Screens(catalog))).toMatchObject([{ type: 'text', text: 'Va:\n' }, { type: 'error' }]);
    const stream = new PacaiStream(catalog, { fenced: true });
    stream.push(block('`pacai-ui-lang view=compras'));
    expect(stream.close()).toMatchObject({ nodes: [], diagnostics: [{ line: null, message: expect.stringContaining('cabecera') }] });
  });
});

describe('undeclared props in a custom component', () => {
  const read = (extra: Record<string, unknown>, compat?: '1.3') => parse('root Stack\n  a Campo label="Monto" color=red\n    ', createCatalog({
    components: { Campo: { props: { type: 'object', properties: { label: { type: 'string' } }, ...extra } } } }), { compat });

  it('reach the component and are noted', () => {
    expect(read({})).toMatchObject({ diagnostics: [], repairs: ['a: Campo no declara color; llega igual al componente.'] });
    expect(read({}).nodes[1].props).toEqual({ label: 'Monto', color: 'red' });
  });

  it('the schema wins if it says what to do with them', () => {
    expect(read({ additionalProperties: true }).repairs).toEqual([]);
    expect(read({ patternProperties: { '^c': {} } }).repairs).toEqual([]);
    expect(read({ additionalProperties: false }).nodes[1].props).toEqual({ label: 'Monto' });
    expect(read({}, '1.3').repairs).toEqual([]);
  });
});

describe('screen in JSON', () => {
  const JSON_UI = '```pacai-ui view=compras\n{"id":"root","component":"Stack"}\n```';
  const notice = expect.stringContaining('en JSON');

  it.each([['con cierre', JSON_UI], ['cortada', JSON_UI.slice(0, 40)], ['con una lista', '```pacai-ui\n\n[{"id":"root"}]\n```']])(
    '%s: gives a notice in all three readers, without asking for anything', async (_, text) => {
      for (const step of [1, text.length]) {
        const { r, eventos: events, prose: prose, calls: calls } = await turn([text], step);
        expect(calls).toBe(1);
        expect(r.applied).toEqual([{ view: null, data: null, errors: [notice], repairs: [] }]);
        expect(events.filter((e) => e.type === 'rejected')).toHaveLength(1);
        expect(prose).toBe('');
        const stream = new PacaiStream(catalog, { fenced: true });
        for (let i = 0; i < text.length; i += step) stream.push(text.slice(i, i + step));
        expect(stream.close()).toEqual({ nodes: [], diagnostics: [{ line: null, id: null, message: notice }] });
        expect(stream.snapshot.json).toBe(true);
      }
      expect(parseMessage(text, new Screens(catalog))).toEqual([{ type: 'error', errors: [notice], repairs: [] }]);
    });

  it('a pacai-ui fence with neither JSON nor a node is requested once, not left as an empty message', async () => {
    const { r, calls: calls, conv } = await turn(['```pacai-ui view=compras\nraiz Pila\n```', block('```pacai-ui-lang view=compras')]);
    expect(calls).toBe(2);
    expect(r.applied).toEqual([{ view: null, data: null, errors: [expect.stringContaining('no se reconoce la cabecera')], repairs: [] }]);
    expect(conv.screens.last).toBe('compras');
  });

  it('next to a screen that can be read, it ends up in its repairs', async () => {
    const text = `${block('```pacai-ui-lang view=compras')}\n${JSON_UI}`;
    const { r, calls: calls } = await turn([text]);
    expect(calls).toBe(1);
    expect(r.applied).toMatchObject([{ view: 'compras', errors: [], repairs: [expect.stringContaining('se descarta')] }]);
    expect(parseMessage(text, new Screens(catalog))).toMatchObject([{ type: 'ui', view: 'compras', repairs: [expect.stringContaining('se descarta')] }]);
  });

  it("compat: '1.4' changes nothing", async () => {
    const { r, eventos: events } = await turn([JSON_UI], 1, { compat: '1.4' });
    expect([r.applied, events.map((e) => e.type)]).toEqual([[], ['done']]);
    const stream = new PacaiStream(catalog, { fenced: true, compat: '1.4' });
    stream.push(JSON_UI);
    expect(stream.close().diagnostics).toEqual([]);
  });
});
