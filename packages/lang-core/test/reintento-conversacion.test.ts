import { describe, expect, it } from 'vitest';
import { PacaiConversation, PacaiStream, StreamParser, createCatalog, systemPrompt } from '../src/index.ts';
import type { ChatMessage, ConversationEvent } from '../src/index.ts';

const catalog = createCatalog();
const block = (body: string, view = 'panel') => '```pacai-ui-lang view=' + view + '\n' + body + '\n```';
const FAILED = block('root Stack\n  a Text "A"\n  b Text');

/** Contesta con cada respuesta en orden; una función puede lanzar. */
function conversation(replies: (string | (() => string))[], options: { retry?: boolean; compat?: '1.0' | '1.2' | '1.3' } = {}) {
  let calls = 0;
  const conv = new PacaiConversation({ catalog, ...options, model: async () => {
    const r = replies[calls++];
    return typeof r === 'function' ? r() : r;
  } });
  return { conv, calls: () => calls };
}
const roles = (messages: ChatMessage[]) => messages.map((m) => m.role);

describe('el reintento dentro de una conversación', () => {
  it('un fallo de red al pedir la corrección conserva la primera respuesta y deja el historial limpio', async () => {
    const networkError = new Error('sin red');
    const { conv, calls: llamadas } = conversation([FAILED, () => { throw networkError; }, block('a Text "A2"')]);
    const events: ConversationEvent[] = [];
    const turn = await conv.say('Hola', { onEvent: (e) => events.push(e) });
    expect(llamadas()).toBe(2);
    expect(turn.retry).toMatchObject({ text: '', applied: [], error: networkError });
    expect(events[events.length - 1]).toMatchObject({ type: 'done', text: FAILED });
    expect(Object.keys(conv.screens.get('panel')!.nodes)).toEqual(['root', 'a']);
    expect(conv.messages[conv.messages.length - 1]).toMatchObject({ role: 'assistant', content: FAILED });
    expect(conv.retryRequest).toBeNull();
    await conv.say('Cambia A');
    expect(conv.screens.get('panel')!.nodes.a.props).toEqual({ text: 'A2' });
  });

  it('cortar durante la corrección rechaza el turno sin dejar la petición en el historial', async () => {
    const cut = new AbortController();
    const { conv } = conversation([FAILED, () => { cut.abort(); throw new Error('cortado'); }]);
    const events: ConversationEvent[] = [];
    await expect(conv.say('Hola', { signal: cut.signal, onEvent: (e) => events.push(e) })).rejects.toThrow('cortado');
    expect(events[events.length - 1].type).toBe('aborted');
    expect(roles(conv.messages).pop()).toBe('assistant');
  });

  it('con compat 1.0 un fallo de red sigue rechazando el turno', async () => {
    const { conv } = conversation([FAILED, () => { throw new Error('sin red'); }], { retry: true, compat: '1.0' });
    await expect(conv.say('Hola')).rejects.toThrow('sin red');
  });

  it('retry: false hace una sola llamada', async () => {
    const { conv, calls: llamadas } = conversation([FAILED], { retry: false });
    expect((await conv.say('Hola')).retry).toBeUndefined();
    expect(llamadas()).toBe(1);
  });

  it('otro bloque de la misma vista anula la corrección pendiente', async () => {
    const { conv, calls: llamadas } = conversation([FAILED + '\n' + block('a Text "A2"')]);
    await conv.say('Hola');
    expect(llamadas()).toBe(1);
    expect(conv.screens.get('panel')!.nodes.a.props).toEqual({ text: 'A2' });
  });

  it('una pantalla entera con una línea ilegible no sustituye a la anterior hasta corregirse', () => {
    const { conv } = conversation([]);
    conv.receiveAssistant(block('root Stack\n  a Text "A"'));
    const [rejected] = conv.receiveAssistant(block('root Stack\n  z Text "Z"\n  y Text "sin cerrar'));
    expect(rejected.data).toBeNull();
    expect(Object.keys(conv.screens.get('panel')!.nodes)).toEqual(['root', 'a']);
    conv.prepareRetry();
    const [fixed] = conv.receiveRetry(block('y Text "Y"'));
    expect(fixed.data).toMatchObject({ op: 'replace', rev: 2 });
    expect(Object.keys(conv.screens.get('panel')!.nodes).sort()).toEqual(['root', 'y', 'z']);
  });
});

describe('líneas partidas', () => {
  it('un texto partido al margen no pierde lo que sigue ni llama al modelo', async () => {
    const { conv, calls: llamadas } = conversation([block('root Stack\n  t Text "Resumen\ndel mes" style=title\n  c Card "Metas"\n    x Text "Viaje"')]);
    const turn = await conv.say('Hola');
    expect(llamadas()).toBe(1);
    expect(turn.applied[0].errors).toEqual([]);
    expect(turn.applied[0].repairs).toEqual(['Línea 2 (t): iba partida en 2 líneas; se lee entera.']);
    expect(conv.screens.get('panel')!.nodes).toMatchObject({ root: { children: ['t', 'c'] }, t: { props: { text: 'Resumen del mes' } }, c: { children: ['x'] } });
  });

  it('una línea que no completa bien a la anterior no la estropea', () => {
    const { conv } = conversation([]);
    const [r] = conv.receiveAssistant(block('root Stack\n  z Text "Z"\n  nope=1\n  y Text "Y"'));
    expect(r.errors).toHaveLength(1);
    expect(conv.screens.get('panel')!.nodes).toMatchObject({ z: { props: { text: 'Z' } }, y: { props: { text: 'Y' } } });
  });

  it('una tabla escrita en varias líneas crece fila a fila', () => {
    const lector = new StreamParser(catalog);
    lector.push('root Stack\n  t Table columns=[{"key":"n","label":"N"}] rows=[\n');
    const rows = ['{"n":1},\n', '{"n":2}\n', ']\n'].map((chunk) => lector.push(chunk).flat().find((n) => n.id === 't')?.props?.rows);
    expect(rows).toEqual([[{ n: 1 }], [{ n: 1 }, { n: 2 }], undefined]);
    expect(lector.close().diagnostics).toEqual([]);
  });

  it('compat 1.0 no une líneas', () => {
    const lector = new StreamParser(catalog, { compat: '1.0' });
    lector.push('root Stack\n  t Text "Resumen\ndel mes"\n');
    expect(lector.close().diagnostics.length).toBeGreaterThan(0);
  });
});

describe('lo que se dibuja mientras llega', () => {
  it('una mención de la valla no se come la pantalla siguiente', () => {
    for (const mention of ['```pacai-ui-lang``` es el formato.', '***pacai-ui-lang*** es el formato.', '```pacai-ui-es view=x\nEsto no es un nodo.']) {
      const text = mention + '\n\n' + block('root Text "Hola"');
      for (const step of [1, 7, text.length]) {
        const stream = new PacaiStream(catalog, { fenced: true });
        for (let i = 0; i < text.length; i += step) stream.push(text.slice(i, i + step));
        expect(stream.close().nodes.map((n) => n.props?.text), mention).toEqual(['Hola']);
      }
    }
  });

  it('un componente sin hijos no los tiene en ninguna lectura parcial', () => {
    const lector = new StreamParser(catalog);
    const body = 'root Stack\n  a Text "A"\n    b Button label=\n    c Text "C"\n  a Text "A2"\n    d Text "D"';
    for (const ch of body) {
      for (const node of lector.push(ch).flat()) if (node.component === 'Text') expect(node.children).toBeUndefined();
    }
    for (const node of lector.close().nodes) if (node.component === 'Text') expect(node.children).toBeUndefined();
  });
});

describe('lectura 1.3', () => {
  it('una prop que sobra no gasta una llamada ni pierde lo que hay dentro', async () => {
    const text = block('root Stack\n  p Card "Campañas" color=azul\n    x Text "X" style=gigante');
    const { conv, calls: llamadas } = conversation([text]);
    const turn = await conv.say('Hola');
    expect(llamadas()).toBe(1);
    expect(turn.applied[0]).toMatchObject({ errors: [], repairs: [
      'p: Card no tiene color; se quita color="azul".', 'x: style="gigante" no vale en Text; se quita.'] });
    expect(conv.screens.get('panel')!.nodes.p.children).toEqual(['x']);
  });

  it('una acción o una condición mal escritas se siguen pidiendo', () => {
    for (const line of ['a Text "A" si={"$":"r","eu":"eu"}', 'a Button "A" href="https://ejemplo.com"', 'a Button "A" press="pagar"',
      'a Input "A" name=a kind=password', 'a Button "A" disabled=quizas', 'a Text "A" color=$tema']) {
      const { conv } = conversation([]);
      conv.receiveAssistant(block('root Stack\n  ' + line));
      expect(conv.retryRequest, line).toContain('a (parent: root');
    }
  });

  it('un valor a medias no se toma por malo mientras llega', () => {
    const lector = new StreamParser(catalog);
    const vistos = [...'root Stack\n  a Text "A" style=title\n'].flatMap((ch) => lector.push(ch).flat()).filter((n) => n.id === 'a');
    expect(vistos.map((n) => n.props)).toEqual([{ text: '' }, { text: 'A' }, { text: 'A', style: 'title' }]);
    expect(lector.repairs).toEqual([]);
  });

  it('dos piezas con el mismo id se conservan, y compat 1.2 mantiene la última', () => {
    const text = block('root Stack\n  hora Text "Jueves"\n  f Form "Guardar"\n    hora Input "Hora" name=hora');
    const fresh = conversation([]).conv;
    fresh.receiveAssistant(text);
    expect(fresh.screens.get('panel')!.nodes).toMatchObject({ root: { children: ['hora', 'f'] }, f: { children: ['hora_2'] } });
    const before = conversation([], { compat: '1.2' }).conv;
    before.receiveAssistant(text);
    expect(Object.keys(before.screens.get('panel')!.nodes).sort()).toEqual(['f', 'hora', 'root']);
  });

  it('reescribir un formulario sin su lista no le quita los campos', () => {
    const base = block('root Stack\n  f Form "Guardar"\n    a Input "A" name=a\n    b Input "B" name=b');
    const { conv } = conversation([]);
    conv.receiveAssistant(base);
    const [r] = conv.receiveAssistant(block('f Form "Enviar"'));
    expect(r).toMatchObject({ errors: [], repairs: ['f: la línea no trae sus hijos; se quedan a, b.'], data: { nodes: [{ id: 'f' }] } });
    expect(conv.screens.get('panel')!.nodes.f).toMatchObject({ props: { submit_label: 'Enviar' }, children: ['a', 'b'] });
    const before = conversation([], { compat: '1.2' }).conv;
    before.receiveAssistant(base);
    before.receiveAssistant(block('f Form "Enviar"'));
    expect(Object.keys(before.screens.get('panel')!.nodes)).toEqual(['root', 'f']);
  });

  it('el manual sigue la revisión de la conversación', () => {
    const frase = 'The text of a Form is the label of its submit button';
    expect(conversation([]).conv.systemMessage.content).toContain(frase);
    expect(conversation([], { compat: '1.2' }).conv.systemMessage.content).not.toContain(frase);
    expect(systemPrompt(catalog, { compat: '1.2' })).not.toContain(frase);
    expect(systemPrompt(createCatalog({ catalog: 'none', components: {} }))).not.toContain(frase);
  });
});
