import { describe, expect, it } from 'vitest';
import { PacaiConversation, PacaiStream, Screens, createCatalog, parse, parseMessage, splitMessage } from '../src/index.ts';
import type { ConversationEvent } from '../src/index.ts';

const catalog = createCatalog();
const CUERPO = 'root Stack\n  title Text "Compras"\n  total Text "S/ 120.50"';
const bloque = (cabecera: string) => `${cabecera}\n${CUERPO}\n\`\`\``;

async function turno(respuestas: string[], paso = 1, opciones: { retry?: boolean; compat?: '1.3' | '1.4' } = {}) {
  let n = 0;
  const conv = new PacaiConversation({ catalog, ...opciones, model: async function* () {
    const texto = respuestas[n++];
    for (let i = 0; i < texto.length; i += paso) yield texto.slice(i, i + paso);
  } });
  const eventos: ConversationEvent[] = [];
  const r = await conv.say('¿Qué compré?', { onEvent: (e) => eventos.push(e) });
  const prosa = eventos.map((e) => (e.type === 'text' ? e.delta : '')).join('');
  return { conv, r, eventos, prosa, llamadas: n };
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
  ])('%s abre la pantalla, entera y a trozos', async (cabecera, vista) => {
    const marca = /^[`~]+/.exec(cabecera)![0];
    const texto = `Aquí va:\n${cabecera}\n${CUERPO}\n${marca}\nListo.`;
    for (const paso of [1, 7, texto.length]) {
      const { conv, r, prosa, llamadas, eventos } = await turno([texto], paso);
      expect(llamadas).toBe(1);
      expect(r.applied).toMatchObject([{ view: vista, errors: [], repairs: [expect.stringContaining(`view=${vista}`)] }]);
      expect(Object.keys(conv.screens.get(vista)!.nodes)).toEqual(['root', 'title', 'total']);
      expect(prosa).toBe('Aquí va:\nListo.');
      expect(eventos.some((e) => e.type === 'screen' && e.partial)).toBe(true);
      const stream = new PacaiStream(catalog, { fenced: true });
      for (let i = 0; i < texto.length; i += paso) stream.push(texto.slice(i, i + paso));
      stream.close();
      expect(stream.snapshot).toMatchObject({ text: 'Aquí va:\nListo.', diagnostics: [], attrs: { view: vista } });
      expect(stream.snapshot.nodes).toHaveLength(3);
    }
  });

  it('una apertura detrás de una frase y el nombre en la línea de abajo', async () => {
    const frase = await turno([bloque('Aquí va: ```pacai-ui-lang view= compras')]);
    expect(frase.conv.screens.last).toBe('compras');
    expect(frase.prosa).toBe('Aquí va:\n');
    expect((await turno([bloque('```pacai-ui-lang view=\ncompras')])).conv.screens.last).toBe('compras');
    expect((await turno([bloque('```pacai-ui-lang view=')])).conv.screens.last).toBe('pantalla');
  });

  it('un cambio con la cabecera suelta no necesita un nodo entero', () => {
    const screens = new Screens(catalog);
    parseMessage(bloque('```pacai-ui-lang view=compras'), screens);
    expect(parseMessage('```pacai-ui-lang view: "Compras"\ntotal "S/ 99.00"\n```', screens)).toMatchObject([{ type: 'ui', view: 'compras', errors: [] }]);
    expect(screens.get('compras')!.nodes.total.props).toEqual({ text: 'S/ 99.00' });
  });

  it('pacai-ui abre una pantalla del lenguaje y deja el JSON como estaba', async () => {
    const { conv, eventos } = await turno([bloque('```pacai-ui view=compras')]);
    expect(conv.screens.last).toBe('compras');
    expect(eventos.some((e) => e.type === 'screen' && e.partial)).toBe(true);
    expect(splitMessage('```pacai-ui view=x\n{"id":"root"}\n```', catalog)).toEqual([{ type: 'ui', attrs: { view: 'x' }, lines: ['{"id":"root"}'] }]);
  });

  it.each([
    '```pacai-ui-lang``` view= es como empieza un bloque.',
    'Usa ```pacai-ui-lang view= x``` para abrirlo.',
    '***pacai-ui-lang view*** es el formato.\nNada más.',
    '```pacai-ui-lang es el nombre de la valla\nEsto no es una pantalla.\n```',
    '```js\nconst root = 1;\n```',
    '```text\n' + CUERPO + '\n```\nAsí se escribe.',
    'root cause: the server was down.\nWe fixed it.',
    'pacai es un formato.\nSe escribe por líneas.',
  ])('sigue siendo texto y no se pide nada: %s', async (texto) => {
    for (const paso of [1, texto.length]) {
      const { r, prosa, llamadas } = await turno([texto], paso);
      expect(llamadas).toBe(1);
      expect(r.applied).toEqual([]);
      expect(prosa).toBe(texto);
    }
  });

  it("compat: '1.3' no cambia", async () => {
    const texto = bloque('```pacai-ui-lang view= compras');
    const { r, prosa, llamadas } = await turno([texto], 1, { compat: '1.3' });
    expect([r.applied, prosa, llamadas]).toEqual([[], texto, 1]);
  });
});

describe('bloque sin reconocer', () => {
  const buena = bloque('```pacai-ui-lang view=compras');

  it.each([
    ['una sola comilla', bloque('`pacai-ui-lang view=compras')],
    ['sin marca', `pacai-ui-lang view=compras\n${CUERPO}`],
    ['otra valla', bloque('```')],
    ['otro nombre', bloque('```ui')],
    ['sin valla', CUERPO],
  ])('%s: avisa, pide la pantalla una vez y no la enseña cruda', async (_, mala) => {
    for (const paso of [1, 7, mala.length]) {
      const { conv, r, eventos, prosa, llamadas } = await turno(['Va:\n' + mala, buena], paso);
      expect(llamadas).toBe(2);
      expect(prosa).toBe('Va:\n');
      expect(r.applied).toMatchObject([{ view: null, data: null, errors: [expect.stringContaining('no se reconoce la cabecera')] }]);
      expect(eventos.map((e) => e.type).filter((t) => t !== 'text')).toEqual(['rejected', 'retry', 'screen', 'done']);
      expect(r.retry!.request).toContain('```pacai-ui-lang view=name');
      expect(Object.keys(conv.screens.get('compras')!.nodes)).toHaveLength(3);
    }
  });

  it('un cambio sin cabecera legible se pide con la vista actual; la prosa que nombra un id no', async () => {
    const { conv } = await turno([buena]);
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
    const mala = bloque('`pacai-ui-lang view=compras');
    const { r, llamadas, conv } = await turno([mala, mala]);
    expect(llamadas).toBe(2);
    expect(r.retry!.applied).toMatchObject([{ data: null }]);
    expect(conv.retryRequest).toBeNull();
  });

  it('una copia suelta detrás de la pantalla buena se aparta sin pedirla', async () => {
    const texto = buena + '\nListo.\n' + CUERPO;
    for (const paso of [1, texto.length]) {
      const { r, prosa, llamadas } = await turno([texto], paso);
      expect(llamadas).toBe(1);
      expect(prosa).toBe('Listo.\n');
      expect(r.applied).toMatchObject([{ view: 'compras', errors: [], repairs: [expect.stringContaining('repite una pantalla')] }]);
    }
    expect(parseMessage(texto, new Screens(catalog))).toMatchObject([{ type: 'ui', repairs: [expect.stringContaining('repite')] }, { type: 'text' }]);
  });

  it('root a solas no es el nombre de la vista', () => {
    const conv = new PacaiConversation({ catalog, model: async () => '' });
    conv.receiveAssistant('```pacai-ui-lang\nroot\n  a Text "A"\n```');
    expect(conv.screens.rev('root')).toBeNull();
  });

  it('con retry: false sólo avisa', async () => {
    const { r, llamadas } = await turno([CUERPO], 1, { retry: false });
    expect(llamadas).toBe(1);
    expect(r.applied).toMatchObject([{ data: null, errors: [expect.any(String)] }]);
  });

  it('parseMessage y PacaiStream también avisan', () => {
    expect(parseMessage('Va:\n' + CUERPO, new Screens(catalog))).toMatchObject([{ type: 'text', text: 'Va:\n' }, { type: 'error' }]);
    const stream = new PacaiStream(catalog, { fenced: true });
    stream.push(bloque('`pacai-ui-lang view=compras'));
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
  const aviso = expect.stringContaining('en JSON');

  it.each([['con cierre', JSON_UI], ['cortada', JSON_UI.slice(0, 40)], ['con una lista', '```pacai-ui\n\n[{"id":"root"}]\n```']])(
    '%s: avisa en las tres lecturas, sin pedir nada', async (_, texto) => {
      for (const paso of [1, texto.length]) {
        const { r, eventos, prosa, llamadas } = await turno([texto], paso);
        expect(llamadas).toBe(1);
        expect(r.applied).toEqual([{ view: null, data: null, errors: [aviso], repairs: [] }]);
        expect(eventos.filter((e) => e.type === 'rejected')).toHaveLength(1);
        expect(prosa).toBe('');
        const stream = new PacaiStream(catalog, { fenced: true });
        for (let i = 0; i < texto.length; i += paso) stream.push(texto.slice(i, i + paso));
        expect(stream.close()).toEqual({ nodes: [], diagnostics: [{ line: null, id: null, message: aviso }] });
        expect(stream.snapshot.json).toBe(true);
      }
      expect(parseMessage(texto, new Screens(catalog))).toEqual([{ type: 'error', errors: [aviso], repairs: [] }]);
    });

  it('una valla pacai-ui con algo que no es JSON ni un nodo no deja el mensaje vacío: se pide una vez', async () => {
    const { r, llamadas, conv } = await turno(['```pacai-ui view=compras\nraiz Pila\n```', bloque('```pacai-ui-lang view=compras')]);
    expect(llamadas).toBe(2);
    expect(r.applied).toEqual([{ view: null, data: null, errors: [expect.stringContaining('no se reconoce la cabecera')], repairs: [] }]);
    expect(conv.screens.last).toBe('compras');
  });

  it('junto a una pantalla que sí se lee, queda en sus reparaciones', async () => {
    const texto = `${bloque('```pacai-ui-lang view=compras')}\n${JSON_UI}`;
    const { r, llamadas } = await turno([texto]);
    expect(llamadas).toBe(1);
    expect(r.applied).toMatchObject([{ view: 'compras', errors: [], repairs: [expect.stringContaining('se descarta')] }]);
    expect(parseMessage(texto, new Screens(catalog))).toMatchObject([{ type: 'ui', view: 'compras', repairs: [expect.stringContaining('se descarta')] }]);
  });

  it("compat: '1.4' no cambia", async () => {
    const { r, eventos } = await turno([JSON_UI], 1, { compat: '1.4' });
    expect([r.applied, eventos.map((e) => e.type)]).toEqual([[], ['done']]);
    const stream = new PacaiStream(catalog, { fenced: true, compat: '1.4' });
    stream.push(JSON_UI);
    expect(stream.close().diagnostics).toEqual([]);
  });
});
