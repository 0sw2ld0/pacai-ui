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
  return { conv, r, eventos: events, prosa: prose, calls: n };
}

describe('cabeceras mal escritas', () => {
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
  ])('%s abre la pantalla, entera y a trozos', async (header, view) => {
    const marker = /^[`~]+/.exec(header)![0];
    const text = `Aquí va:\n${header}\n${BODY}\n${marker}\nListo.`;
    for (const step of [1, 7, text.length]) {
      const { conv, r, prosa: prose, calls: llamadas, eventos: events } = await turn([text], step);
      expect(llamadas).toBe(1);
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

  it('una apertura detrás de una frase y el nombre en la línea de abajo', async () => {
    const frase = await turn([block('Aquí va: ```pacai-ui-lang view= compras')]);
    expect(frase.conv.screens.last).toBe('compras');
    expect(frase.prosa).toBe('Aquí va:\n');
    expect((await turn([block('```pacai-ui-lang view=\ncompras')])).conv.screens.last).toBe('compras');
    expect((await turn([block('```pacai-ui-lang view=')])).conv.screens.last).toBe('pantalla');
  });

  it('un cambio con la cabecera suelta no necesita un nodo entero', () => {
    const screens = new Screens(catalog);
    parseMessage(block('```pacai-ui-lang view=compras'), screens);
    expect(parseMessage('```pacai-ui-lang view: "Compras"\ntotal "S/ 99.00"\n```', screens)).toMatchObject([{ type: 'ui', view: 'compras', errors: [] }]);
    expect(screens.get('compras')!.nodes.total.props).toEqual({ text: 'S/ 99.00' });
  });

  it('pacai-ui abre una pantalla del lenguaje y deja el JSON como estaba', async () => {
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
  ])('sigue siendo texto y no se pide nada: %s', async (text) => {
    for (const step of [1, text.length]) {
      const { r, prosa: prose, calls: llamadas } = await turn([text], step);
      expect(llamadas).toBe(1);
      expect(r.applied).toEqual([]);
      expect(prose).toBe(text);
    }
  });

  it("compat: '1.3' no cambia", async () => {
    const text = block('```pacai-ui-lang view= compras');
    const { r, prosa: prose, calls: llamadas } = await turn([text], 1, { compat: '1.3' });
    expect([r.applied, prose, llamadas]).toEqual([[], text, 1]);
  });
});

describe('bloque sin reconocer', () => {
  const good = block('```pacai-ui-lang view=compras');

  it.each([
    ['una sola comilla', block('`pacai-ui-lang view=compras')],
    ['sin marca', `pacai-ui-lang view=compras\n${BODY}`],
    ['otra valla', block('```')],
    ['otro nombre', block('```ui')],
    ['sin valla', BODY],
  ])('%s: avisa, pide la pantalla una vez y no la enseña cruda', async (_, mala) => {
    for (const step of [1, 7, mala.length]) {
      const { conv, r, eventos: events, prosa: prose, calls: llamadas } = await turn(['Va:\n' + mala, good], step);
      expect(llamadas).toBe(2);
      expect(prose).toBe('Va:\n');
      expect(r.applied).toMatchObject([{ view: null, data: null, errors: [expect.stringContaining('no se reconoce la cabecera')] }]);
      expect(events.map((e) => e.type).filter((t) => t !== 'text')).toEqual(['rejected', 'retry', 'screen', 'done']);
      expect(r.retry!.request).toContain('```pacai-ui-lang view=name');
      expect(Object.keys(conv.screens.get('compras')!.nodes)).toHaveLength(3);
    }
  });

  it('un cambio sin cabecera legible se pide con la vista actual; la prosa que nombra un id no', async () => {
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

  it('no insiste si la corrección tampoco se reconoce', async () => {
    const mala = block('`pacai-ui-lang view=compras');
    const { r, calls: llamadas, conv } = await turn([mala, mala]);
    expect(llamadas).toBe(2);
    expect(r.retry!.applied).toMatchObject([{ data: null }]);
    expect(conv.retryRequest).toBeNull();
  });

  it('una copia suelta detrás de la pantalla buena se aparta sin pedirla', async () => {
    const text = good + '\nListo.\n' + BODY;
    for (const step of [1, text.length]) {
      const { r, prosa: prose, calls: llamadas } = await turn([text], step);
      expect(llamadas).toBe(1);
      expect(prose).toBe('Listo.\n');
      expect(r.applied).toMatchObject([{ view: 'compras', errors: [], repairs: [expect.stringContaining('repite una pantalla')] }]);
    }
    expect(parseMessage(text, new Screens(catalog))).toMatchObject([{ type: 'ui', repairs: [expect.stringContaining('repite')] }, { type: 'text' }]);
  });

  it('root a solas no es el nombre de la vista', () => {
    const conv = new PacaiConversation({ catalog, model: async () => '' });
    conv.receiveAssistant('```pacai-ui-lang\nroot\n  a Text "A"\n```');
    expect(conv.screens.rev('root')).toBeNull();
  });

  it('con retry: false sólo avisa', async () => {
    const { r, calls: llamadas } = await turn([BODY], 1, { retry: false });
    expect(llamadas).toBe(1);
    expect(r.applied).toMatchObject([{ data: null, errors: [expect.any(String)] }]);
  });

  it('parseMessage y PacaiStream también avisan', () => {
    expect(parseMessage('Va:\n' + BODY, new Screens(catalog))).toMatchObject([{ type: 'text', text: 'Va:\n' }, { type: 'error' }]);
    const stream = new PacaiStream(catalog, { fenced: true });
    stream.push(block('`pacai-ui-lang view=compras'));
    expect(stream.close()).toMatchObject({ nodes: [], diagnostics: [{ line: null, message: expect.stringContaining('cabecera') }] });
  });
});

describe('props sin declarar en un componente propio', () => {
  const lee = (extra: Record<string, unknown>, compat?: '1.3') => parse('root Stack\n  a Campo label="Monto" color=red\n    ', createCatalog({
    components: { Campo: { props: { type: 'object', properties: { label: { type: 'string' } }, ...extra } } } }), { compat });

  it('llegan al componente y quedan anotadas', () => {
    expect(lee({})).toMatchObject({ diagnostics: [], repairs: ['a: Campo no declara color; llega igual al componente.'] });
    expect(lee({}).nodes[1].props).toEqual({ label: 'Monto', color: 'red' });
  });

  it('el esquema manda si dice qué hacer con ellas', () => {
    expect(lee({ additionalProperties: true }).repairs).toEqual([]);
    expect(lee({ patternProperties: { '^c': {} } }).repairs).toEqual([]);
    expect(lee({ additionalProperties: false }).nodes[1].props).toEqual({ label: 'Monto' });
    expect(lee({}, '1.3').repairs).toEqual([]);
  });
});

describe('pantalla en JSON', () => {
  const JSON_UI = '```pacai-ui view=compras\n{"id":"root","component":"Stack"}\n```';
  const notice = expect.stringContaining('en JSON');

  it.each([['con cierre', JSON_UI], ['cortada', JSON_UI.slice(0, 40)], ['con una lista', '```pacai-ui\n\n[{"id":"root"}]\n```']])(
    '%s: avisa en las tres lecturas, sin pedir nada', async (_, text) => {
      for (const step of [1, text.length]) {
        const { r, eventos: events, prosa: prose, calls: llamadas } = await turn([text], step);
        expect(llamadas).toBe(1);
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

  it('una valla pacai-ui con algo que no es JSON ni un nodo no deja el mensaje vacío: se pide una vez', async () => {
    const { r, calls: llamadas, conv } = await turn(['```pacai-ui view=compras\nraiz Pila\n```', block('```pacai-ui-lang view=compras')]);
    expect(llamadas).toBe(2);
    expect(r.applied).toEqual([{ view: null, data: null, errors: [expect.stringContaining('no se reconoce la cabecera')], repairs: [] }]);
    expect(conv.screens.last).toBe('compras');
  });

  it('junto a una pantalla que sí se lee, queda en sus reparaciones', async () => {
    const text = `${block('```pacai-ui-lang view=compras')}\n${JSON_UI}`;
    const { r, calls: llamadas } = await turn([text]);
    expect(llamadas).toBe(1);
    expect(r.applied).toMatchObject([{ view: 'compras', errors: [], repairs: [expect.stringContaining('se descarta')] }]);
    expect(parseMessage(text, new Screens(catalog))).toMatchObject([{ type: 'ui', view: 'compras', repairs: [expect.stringContaining('se descarta')] }]);
  });

  it("compat: '1.4' no cambia", async () => {
    const { r, eventos: events } = await turn([JSON_UI], 1, { compat: '1.4' });
    expect([r.applied, events.map((e) => e.type)]).toEqual([[], ['done']]);
    const stream = new PacaiStream(catalog, { fenced: true, compat: '1.4' });
    stream.push(JSON_UI);
    expect(stream.close().diagnostics).toEqual([]);
  });
});
