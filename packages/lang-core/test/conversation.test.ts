/** `PacaiConversation` con un modelo falso: streaming, corte, reintento y guardar/recuperar. */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  LANGUAGE_REMINDER, PacaiConversation, createCatalog, screenHeader, splitMessage, systemPrompt,
} from '../src/index';
import type { ChatMessage, ConversationEvent, ModelFunction } from '../src/index';

const cat = createCatalog();

const PANTALLA = 'Here they are:\n```pacai-ui-lang view=tickets\nroot Stack direction=vertical gap=medium\n'
  + '  titulo Text "Open tickets" style=title\n'
  + '  lista Table columns=[{"key":"id","label":"Id"}] rows=[{"id":"T-1"}] @row_press={"send":"abrir"}\n```\nAnything else?';

/** Un modelo que devuelve cada respuesta a trozos de `n` caracteres y apunta los mensajes que recibió. */
function falso(respuestas: string[], n = 3): { model: ModelFunction; llamadas: ChatMessage[][] } {
  const llamadas: ChatMessage[][] = [];
  const model: ModelFunction = (messages) => {
    llamadas.push(messages.map((m) => ({ ...m })));
    const texto = respuestas.shift() ?? '';
    return (async function* trozos() {
      for (let i = 0; i < texto.length; i += n) yield texto.slice(i, i + n);
    })();
  };
  return { model, llamadas };
}

function prosaDe(texto: string): string {
  return splitMessage(texto).map((t) => (t.type === 'text' ? t.text : '')).join('');
}

describe('PacaiConversation', () => {
  it('envía las opciones del prompt junto con las instrucciones del arnés', async () => {
    const { model, llamadas } = falso([PANTALLA]);
    const promptOptions = {
      preamble: 'Estás en soporte.',
      rules: ['Muestra los tickets recientes primero.'],
      examples: ['root Text "Sin tickets"'],
    };
    const options = { catalog: cat, model, system: 'Help with tickets.', promptOptions };
    const conv = new PacaiConversation(options);
    await conv.say('Show my tickets');
    expect(llamadas[0][0]).toEqual({
      role: 'system', content: 'Help with tickets.\n\n' + systemPrompt(cat, promptOptions),
    });
    expect(PacaiConversation.fromJSON(conv.toJSON(), options).systemMessage).toEqual(conv.systemMessage);
  });

  it('manda el sistema, el mensaje y la línea de idioma, y emite la prosa y la pantalla mientras llegan', async () => {
    for (const n of [1, 2, 7, 1000]) {
      const { model, llamadas } = falso([PANTALLA], n);
      const conv = new PacaiConversation({ catalog: cat, model, system: 'You help with tickets.' });
      const eventos: ConversationEvent[] = [];
      const r = await conv.say('Show my tickets', { onEvent: (e) => eventos.push(e) });

      expect(llamadas[0]).toEqual([
        { role: 'system', content: 'You help with tickets.\n\n' + systemPrompt(cat).trimStart() },
        { role: 'user', content: 'Show my tickets' },
        { role: 'user', content: LANGUAGE_REMINDER },
      ]);
      const textos = eventos.filter((e) => e.type === 'text').map((e) => (e as { delta: string }).delta);
      expect(textos.join('')).toBe(prosaDe(PANTALLA));
      expect(textos.join('')).not.toContain('`');

      const pantallas = eventos.filter((e) => e.type === 'screen') as Array<Extract<ConversationEvent, { type: 'screen' }>>;
      const finales = pantallas.filter((e) => !e.partial);
      expect(finales).toHaveLength(1);
      expect(finales[0].update).toMatchObject({ view: 'tickets', op: 'replace', rev: 1 });
      const parciales = pantallas.filter((e) => e.partial);
      expect(parciales.length).toBeGreaterThan(0);
      expect(parciales.every((e) => e.update.op === 'patch' && e.update.rev === 1)).toBe(true);
      expect(eventos.indexOf(parciales[0])).toBeLessThan(eventos.indexOf(finales[0]));
      // Los parciales cubren los tres nodos antes del final.
      expect(new Set(parciales.flatMap((e) => e.update.nodes.map((x) => x.id)))).toEqual(new Set(['root', 'titulo', 'lista']));
      expect(eventos.at(-1)).toEqual({ type: 'done', text: PANTALLA, applied: r.applied });

      expect(conv.messages.at(-1)).toEqual({ role: 'assistant', content: PANTALLA });
      expect(conv.screens.rev('tickets')).toBe(1);
      expect(conv.screens.last).toBe('tickets');
    }
  });

  it('no suelta como prosa una valla que llega a media línea', async () => {
    const texto = 'Mira: ```pacai-ui-lang view=a\nroot Text "Hola"\n```\nFin';
    const { model } = falso([texto], 1);
    const conv = new PacaiConversation({ catalog: cat, model });
    let prosa = '';
    await conv.say('x', { onEvent: (e) => { if (e.type === 'text') prosa += e.delta; } });
    expect(prosa).toBe(prosaDe(texto));
    expect(prosa).toBe('Mira:\nFin');
  });

  it('acepta un modelo que devuelve el texto entero', async () => {
    const conv = new PacaiConversation({ catalog: cat, model: async () => PANTALLA });
    const eventos: ConversationEvent[] = [];
    const r = await conv.say('Show', { onEvent: (e) => eventos.push(e) });
    expect(r.text).toBe(PANTALLA);
    expect(r.applied[0].data?.op).toBe('replace');
    expect(eventos.filter((e) => e.type === 'text').map((e) => (e as { delta: string }).delta).join('')).toBe(prosaDe(PANTALLA));
  });

  it('una acción lleva la pantalla delante, no la repite y avisa si está desfasada', async () => {
    const { model, llamadas } = falso([PANTALLA, '```pacai-ui-lang view=tickets\ntitulo Text "T-1" style=title\n```', 'Ok', 'Ok']);
    const conv = new PacaiConversation({ catalog: cat, model });
    await conv.say('Show');
    const accion = { view: 'tickets', rev: 1, node: 'lista', event: 'row_press', name: 'abrir', values: {}, item: { id: 'T-1' } };
    await conv.act({ ...accion, texts: ['T-1'] });
    const segunda = llamadas[1].slice(-3);
    expect(segunda[0].content.startsWith(screenHeader('tickets', 1) + '\nroot Stack direction=vertical gap=medium > titulo,lista\n')).toBe(true);
    expect(segunda[1].content).toBe('T-1\n\n[Acción en la pantalla] {"view": "tickets", "node": "lista", "event": "row_press", '
      + '"name": "abrir", "values": {}, "item": {"id": "T-1"}}');
    expect(segunda[2].content).toBe(LANGUAGE_REMINDER);
    expect(conv.screens.rev('tickets')).toBe(2);

    await conv.act(accion);                       // rev 1 cuando ya va por la 2
    const tercera = llamadas[2].slice(-3);
    expect(tercera[0].content.startsWith('Current screen (view=tickets, rev 2): the one above')).toBe(true);
    expect(tercera[1].content).toContain('Ojo: el usuario tenía delante la revisión 1 de la pantalla y ya va por la 2');

    await conv.say('Thanks');                     // la rev 2 ya está en el historial
    expect(llamadas[3].slice(-2).map((m) => m.content)).toEqual(['Thanks', LANGUAGE_REMINDER]);
  });

  it('se corta con signal: emite aborted, rechaza y no guarda la respuesta', async () => {
    const control = new AbortController();
    const model: ModelFunction = (_m, { signal }) => (async function* trozos() {
      yield 'Hola ';
      control.abort();
      expect(signal).toBe(control.signal);
      yield 'mundo';
    })();
    const conv = new PacaiConversation({ catalog: cat, model });
    const eventos: ConversationEvent[] = [];
    await expect(conv.say('x', { signal: control.signal, onEvent: (e) => eventos.push(e) })).rejects.toThrow();
    expect(eventos.map((e) => e.type)).toEqual(['text', 'aborted']);
    expect(conv.messages.map((m) => m.role)).toEqual(['user', 'user']);
  });

  it('sin retry, un bloque rechazado se avisa y no se pide nada más', async () => {
    const { model, llamadas } = falso(['```pacai-ui-lang view=mala\nroot Banana\n```']);
    const conv = new PacaiConversation({ catalog: cat, model, retry: false });
    const eventos: ConversationEvent[] = [];
    const r = await conv.say('x', { onEvent: (e) => eventos.push(e) });
    expect(llamadas).toHaveLength(1);
    expect(r.retry).toBeUndefined();
    expect(eventos.find((e) => e.type === 'rejected')).toEqual({ type: 'rejected', view: 'mala',
      errors: ['línea 1 (root): Banana no está en el catálogo.', '(root): Falta root.'] });
    expect(conv.retryRequest).toBeNull();
  });

  it('con retry, un alta con una línea mala pide sólo esa línea, una vez, y aplica la corrección', async () => {
    const alta = '```pacai-ui-lang view=panel\nroot Stack\n  a Text "A"\n  b Banana "B"\n```';
    const { model, llamadas } = falso([alta, '```pacai-ui-lang view=panel\nroot Stack\n  a Text "A"\n  b Text "B"\n```']);
    const conv = new PacaiConversation({ catalog: cat, model, compat: '1.0', retry: true });
    const eventos: ConversationEvent[] = [];
    const r = await conv.say('x', { onEvent: (e) => eventos.push(e) });
    expect(llamadas).toHaveLength(2);
    expect(r.applied[0].data?.rev).toBe(1);
    expect(r.applied[0].errors.length).toBeGreaterThan(0);
    expect(r.retry?.request).toMatch(/^Reescribe el bloque entero de PACAI UI Lang/);
    expect(r.retry?.request).toContain('Banana');
    expect(llamadas[1].at(-1)).toEqual({ role: 'user', content: r.retry?.request });
    expect(r.retry?.applied[0].data).toMatchObject({ view: 'panel', op: 'replace', rev: 2 });
    expect(r.retry?.applied[0].errors).toEqual([]);
    expect(Object.keys(conv.screens.get('panel')!.nodes)).toEqual(['root', 'a', 'b']);
    expect(eventos.map((e) => e.type).filter((t) => t !== 'text')).toContain('retry');
    expect(conv.messages.map((m) => m.role)).toEqual(['user', 'user', 'assistant', 'user', 'assistant']);
  });

  it('con retry, un cambio rechazado se pide entero y la respuesta se aplica como otra cualquiera', async () => {
    const { model, llamadas } = falso([PANTALLA, '```pacai-ui-lang view=tickets\ntitulo Banana "x"\n```',
      '```pacai-ui-lang view=tickets\ntitulo Text "Arreglado"\n```']);
    const conv = new PacaiConversation({ catalog: cat, model, compat: '1.0', retry: true });
    await conv.say('Show');
    const r = await conv.say('Change the title');
    expect(r.applied[0].data).toBeNull();
    expect(r.retry?.request).toMatch(/^El motor rechazó el bloque: .*\nVuelve a mandar el bloque entero, corregido\.$/s);
    expect(r.retry?.applied[0].data).toMatchObject({ op: 'patch', rev: 2 });
    expect(llamadas).toHaveLength(3);
  });

  it('toJSON y fromJSON guardan el historial y las pantallas', async () => {
    const { model } = falso([PANTALLA]);
    const conv = new PacaiConversation({ catalog: cat, model });
    await conv.say('Show');
    const guardada = JSON.parse(JSON.stringify(conv));
    expect(guardada.version).toBe(1);
    const { model: otro, llamadas } = falso(['Ok']);
    const recuperada = PacaiConversation.fromJSON(guardada, { catalog: cat, model: otro });
    expect(recuperada.messages).toEqual(conv.messages);
    expect(recuperada.screens.toJSON()).toEqual(conv.screens.toJSON());
    expect(recuperada.screens.lines('tickets')).toBe(conv.screens.lines('tickets'));
    await recuperada.say('Next');
    // El modelo no ha visto la pantalla todavía con su cabecera: va delante.
    expect(llamadas[0].slice(-3)[0].content.startsWith(screenHeader('tickets', 1))).toBe(true);
    // Y la conversación original no se tocó.
    expect(conv.messages).toHaveLength(3);
  });

  it('la prosa que sale a trozos es la del texto entero, troceado como sea', async () => {
    const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'conformance', 'vectores');
    const textos: string[] = [PANTALLA, 'a ``` b\n```pacai-ui-lang view=z\nroot Text "1"\n', 'x ~~~pacai-ui-lang view=q\nroot Text "q"\n~~~\ny',
      'Uno: dos ::: tres\n**negrita**\n```js\nconst a = 1;\n```\nfin'];
    for (const f of ['conversaciones.json', 'sesiones.json']) {
      const datos = JSON.parse(readFileSync(join(raiz, f), 'utf-8'));
      for (const v of datos.vectores) {
        for (const e of v.eventos ?? []) if (e.tipo === 'modelo') textos.push(e.texto);
        for (const t of v.turnos ?? []) textos.push(t);
      }
    }
    for (const texto of textos) {
      for (const n of [1, 2, 5, 13]) {
        const { model } = falso([texto], n);
        const conv = new PacaiConversation({ catalog: cat, model });
        let prosa = '';
        await conv.say('x', { onEvent: (e) => { if (e.type === 'text') prosa += e.delta; } });
        expect(prosa, JSON.stringify(texto)).toBe(prosaDe(texto));
      }
    }
  });
});
