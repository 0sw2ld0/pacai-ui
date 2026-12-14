import { describe, expect, it } from 'vitest';
import { PacaiConversation, PacaiStream, StreamParser, createCatalog, systemPrompt } from '../src/index.ts';
import type { ChatMessage, ConversationEvent } from '../src/index.ts';

const catalog = createCatalog();
const bloque = (cuerpo: string, vista = 'panel') => '```pacai-ui-lang view=' + vista + '\n' + cuerpo + '\n```';
const FALLIDA = bloque('root Stack\n  a Text "A"\n  b Text');

/** Contesta con cada respuesta en orden; una función puede lanzar. */
function conversacion(respuestas: (string | (() => string))[], opciones: { retry?: boolean; compat?: '1.0' | '1.2' | '1.3' } = {}) {
  let llamadas = 0;
  const conv = new PacaiConversation({ catalog, ...opciones, model: async () => {
    const r = respuestas[llamadas++];
    return typeof r === 'function' ? r() : r;
  } });
  return { conv, llamadas: () => llamadas };
}
const roles = (mensajes: ChatMessage[]) => mensajes.map((m) => m.role);

describe('el reintento dentro de una conversación', () => {
  it('un fallo de red al pedir la corrección conserva la primera respuesta y deja el historial limpio', async () => {
    const red = new Error('sin red');
    const { conv, llamadas } = conversacion([FALLIDA, () => { throw red; }, bloque('a Text "A2"')]);
    const eventos: ConversationEvent[] = [];
    const turno = await conv.say('Hola', { onEvent: (e) => eventos.push(e) });
    expect(llamadas()).toBe(2);
    expect(turno.retry).toMatchObject({ text: '', applied: [], error: red });
    expect(eventos[eventos.length - 1]).toMatchObject({ type: 'done', text: FALLIDA });
    expect(Object.keys(conv.screens.get('panel')!.nodes)).toEqual(['root', 'a']);
    expect(conv.messages[conv.messages.length - 1]).toMatchObject({ role: 'assistant', content: FALLIDA });
    expect(conv.retryRequest).toBeNull();
    await conv.say('Cambia A');
    expect(conv.screens.get('panel')!.nodes.a.props).toEqual({ text: 'A2' });
  });

  it('cortar durante la corrección rechaza el turno sin dejar la petición en el historial', async () => {
    const corte = new AbortController();
    const { conv } = conversacion([FALLIDA, () => { corte.abort(); throw new Error('cortado'); }]);
    const eventos: ConversationEvent[] = [];
    await expect(conv.say('Hola', { signal: corte.signal, onEvent: (e) => eventos.push(e) })).rejects.toThrow('cortado');
    expect(eventos[eventos.length - 1].type).toBe('aborted');
    expect(roles(conv.messages).pop()).toBe('assistant');
  });

  it('con compat 1.0 un fallo de red sigue rechazando el turno', async () => {
    const { conv } = conversacion([FALLIDA, () => { throw new Error('sin red'); }], { retry: true, compat: '1.0' });
    await expect(conv.say('Hola')).rejects.toThrow('sin red');
  });

  it('retry: false hace una sola llamada', async () => {
    const { conv, llamadas } = conversacion([FALLIDA], { retry: false });
    expect((await conv.say('Hola')).retry).toBeUndefined();
    expect(llamadas()).toBe(1);
  });

  it('otro bloque de la misma vista anula la corrección pendiente', async () => {
    const { conv, llamadas } = conversacion([FALLIDA + '\n' + bloque('a Text "A2"')]);
    await conv.say('Hola');
    expect(llamadas()).toBe(1);
    expect(conv.screens.get('panel')!.nodes.a.props).toEqual({ text: 'A2' });
  });

  it('una pantalla entera con una línea ilegible no sustituye a la anterior hasta corregirse', () => {
    const { conv } = conversacion([]);
    conv.receiveAssistant(bloque('root Stack\n  a Text "A"'));
    const [rechazado] = conv.receiveAssistant(bloque('root Stack\n  z Text "Z"\n  y Text "sin cerrar'));
    expect(rechazado.data).toBeNull();
    expect(Object.keys(conv.screens.get('panel')!.nodes)).toEqual(['root', 'a']);
    conv.prepareRetry();
    const [corregido] = conv.receiveRetry(bloque('y Text "Y"'));
    expect(corregido.data).toMatchObject({ op: 'replace', rev: 2 });
    expect(Object.keys(conv.screens.get('panel')!.nodes).sort()).toEqual(['root', 'y', 'z']);
  });
});

describe('líneas partidas', () => {
  it('un texto partido al margen no pierde lo que sigue ni llama al modelo', async () => {
    const { conv, llamadas } = conversacion([bloque('root Stack\n  t Text "Resumen\ndel mes" style=title\n  c Card "Metas"\n    x Text "Viaje"')]);
    const turno = await conv.say('Hola');
    expect(llamadas()).toBe(1);
    expect(turno.applied[0].errors).toEqual([]);
    expect(turno.applied[0].repairs).toEqual(['Línea 2 (t): iba partida en 2 líneas; se lee entera.']);
    expect(conv.screens.get('panel')!.nodes).toMatchObject({ root: { children: ['t', 'c'] }, t: { props: { text: 'Resumen del mes' } }, c: { children: ['x'] } });
  });

  it('una línea que no completa bien a la anterior no la estropea', () => {
    const { conv } = conversacion([]);
    const [r] = conv.receiveAssistant(bloque('root Stack\n  z Text "Z"\n  nope=1\n  y Text "Y"'));
    expect(r.errors).toHaveLength(1);
    expect(conv.screens.get('panel')!.nodes).toMatchObject({ z: { props: { text: 'Z' } }, y: { props: { text: 'Y' } } });
  });

  it('una tabla escrita en varias líneas crece fila a fila', () => {
    const lector = new StreamParser(catalog);
    lector.push('root Stack\n  t Table columns=[{"key":"n","label":"N"}] rows=[\n');
    const filas = ['{"n":1},\n', '{"n":2}\n', ']\n'].map((trozo) => lector.push(trozo).flat().find((n) => n.id === 't')?.props?.rows);
    expect(filas).toEqual([[{ n: 1 }], [{ n: 1 }, { n: 2 }], undefined]);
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
    for (const mencion of ['```pacai-ui-lang``` es el formato.', '***pacai-ui-lang*** es el formato.', '```pacai-ui-es view=x\nEsto no es un nodo.']) {
      const texto = mencion + '\n\n' + bloque('root Text "Hola"');
      for (const paso of [1, 7, texto.length]) {
        const stream = new PacaiStream(catalog, { fenced: true });
        for (let i = 0; i < texto.length; i += paso) stream.push(texto.slice(i, i + paso));
        expect(stream.close().nodes.map((n) => n.props?.text), mencion).toEqual(['Hola']);
      }
    }
  });

  it('un componente sin hijos no los tiene en ninguna lectura parcial', () => {
    const lector = new StreamParser(catalog);
    const cuerpo = 'root Stack\n  a Text "A"\n    b Button label=\n    c Text "C"\n  a Text "A2"\n    d Text "D"';
    for (const letra of cuerpo) {
      for (const nodo of lector.push(letra).flat()) if (nodo.component === 'Text') expect(nodo.children).toBeUndefined();
    }
    for (const nodo of lector.close().nodes) if (nodo.component === 'Text') expect(nodo.children).toBeUndefined();
  });
});

describe('lectura 1.3', () => {
  it('una prop que sobra no gasta una llamada ni pierde lo que hay dentro', async () => {
    const texto = bloque('root Stack\n  p Card "Campañas" color=azul\n    x Text "X" style=gigante');
    const { conv, llamadas } = conversacion([texto]);
    const turno = await conv.say('Hola');
    expect(llamadas()).toBe(1);
    expect(turno.applied[0]).toMatchObject({ errors: [], repairs: [
      'p: Card no tiene color; se quita color="azul".', 'x: style="gigante" no vale en Text; se quita.'] });
    expect(conv.screens.get('panel')!.nodes.p.children).toEqual(['x']);
  });

  it('una acción o una condición mal escritas se siguen pidiendo', () => {
    for (const linea of ['a Text "A" si={"$":"r","eu":"eu"}', 'a Button "A" href="https://ejemplo.com"', 'a Button "A" press="pagar"',
      'a Input "A" name=a kind=password', 'a Button "A" disabled=quizas', 'a Text "A" color=$tema']) {
      const { conv } = conversacion([]);
      conv.receiveAssistant(bloque('root Stack\n  ' + linea));
      expect(conv.retryRequest, linea).toContain('a (parent: root');
    }
  });

  it('un valor a medias no se toma por malo mientras llega', () => {
    const lector = new StreamParser(catalog);
    const vistos = [...'root Stack\n  a Text "A" style=title\n'].flatMap((letra) => lector.push(letra).flat()).filter((n) => n.id === 'a');
    expect(vistos.map((n) => n.props)).toEqual([{ text: '' }, { text: 'A' }, { text: 'A', style: 'title' }]);
    expect(lector.repairs).toEqual([]);
  });

  it('dos piezas con el mismo id se conservan, y compat 1.2 mantiene la última', () => {
    const texto = bloque('root Stack\n  hora Text "Jueves"\n  f Form "Guardar"\n    hora Input "Hora" name=hora');
    const nueva = conversacion([]).conv;
    nueva.receiveAssistant(texto);
    expect(nueva.screens.get('panel')!.nodes).toMatchObject({ root: { children: ['hora', 'f'] }, f: { children: ['hora_2'] } });
    const antes = conversacion([], { compat: '1.2' }).conv;
    antes.receiveAssistant(texto);
    expect(Object.keys(antes.screens.get('panel')!.nodes).sort()).toEqual(['f', 'hora', 'root']);
  });

  it('reescribir un formulario sin su lista no le quita los campos', () => {
    const base = bloque('root Stack\n  f Form "Guardar"\n    a Input "A" name=a\n    b Input "B" name=b');
    const { conv } = conversacion([]);
    conv.receiveAssistant(base);
    const [r] = conv.receiveAssistant(bloque('f Form "Enviar"'));
    expect(r).toMatchObject({ errors: [], repairs: ['f: la línea no trae sus hijos; se quedan a, b.'], data: { nodes: [{ id: 'f' }] } });
    expect(conv.screens.get('panel')!.nodes.f).toMatchObject({ props: { submit_label: 'Enviar' }, children: ['a', 'b'] });
    const antes = conversacion([], { compat: '1.2' }).conv;
    antes.receiveAssistant(base);
    antes.receiveAssistant(bloque('f Form "Enviar"'));
    expect(Object.keys(antes.screens.get('panel')!.nodes)).toEqual(['root', 'f']);
  });

  it('el manual sigue la revisión de la conversación', () => {
    const frase = 'The text of a Form is the label of its submit button';
    expect(conversacion([]).conv.systemMessage.content).toContain(frase);
    expect(conversacion([], { compat: '1.2' }).conv.systemMessage.content).not.toContain(frase);
    expect(systemPrompt(catalog, { compat: '1.2' })).not.toContain(frase);
    expect(systemPrompt(createCatalog({ catalog: 'none', components: {} }))).not.toContain(frase);
  });
});
