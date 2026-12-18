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

const SCREEN = 'Here they are:\n```pacai-ui-lang view=tickets\nroot Stack direction=vertical gap=medium\n'
  + '  titulo Text "Open tickets" style=title\n'
  + '  lista Table columns=[{"key":"id","label":"Id"}] rows=[{"id":"T-1"}] @row_press={"send":"abrir"}\n```\nAnything else?';

/** Un modelo que devuelve cada respuesta a trozos de `n` caracteres y apunta los mensajes que recibió. */
function fakeModel(replies: string[], n = 3): { model: ModelFunction; calls: ChatMessage[][] } {
  const calls: ChatMessage[][] = [];
  const model: ModelFunction = (messages) => {
    calls.push(messages.map((m) => ({ ...m })));
    const text = replies.shift() ?? '';
    return (async function* chunks() {
      for (let i = 0; i < text.length; i += n) yield text.slice(i, i + n);
    })();
  };
  return { model, calls };
}

function proseOf(text: string): string {
  return splitMessage(text).map((t) => (t.type === 'text' ? t.text : '')).join('');
}

describe('PacaiConversation', () => {
  it('envía las opciones del prompt junto con las instrucciones del arnés', async () => {
    const { model, calls: llamadas } = fakeModel([SCREEN]);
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
      const { model, calls: llamadas } = fakeModel([SCREEN], n);
      const conv = new PacaiConversation({ catalog: cat, model, system: 'You help with tickets.' });
      const events: ConversationEvent[] = [];
      const r = await conv.say('Show my tickets', { onEvent: (e) => events.push(e) });

      expect(llamadas[0]).toEqual([
        { role: 'system', content: 'You help with tickets.\n\n' + systemPrompt(cat).trimStart() },
        { role: 'user', content: 'Show my tickets' },
        { role: 'user', content: LANGUAGE_REMINDER },
      ]);
      const texts = events.filter((e) => e.type === 'text').map((e) => (e as { delta: string }).delta);
      expect(texts.join('')).toBe(proseOf(SCREEN));
      expect(texts.join('')).not.toContain('`');

      const screens = events.filter((e) => e.type === 'screen') as Array<Extract<ConversationEvent, { type: 'screen' }>>;
      const finales = screens.filter((e) => !e.partial);
      expect(finales).toHaveLength(1);
      expect(finales[0].update).toMatchObject({ view: 'tickets', op: 'replace', rev: 1 });
      const partials = screens.filter((e) => e.partial);
      expect(partials.length).toBeGreaterThan(0);
      expect(partials.every((e) => e.update.op === 'patch' && e.update.rev === 1)).toBe(true);
      expect(events.indexOf(partials[0])).toBeLessThan(events.indexOf(finales[0]));
      // Los parciales cubren los tres nodos antes del final.
      expect(new Set(partials.flatMap((e) => e.update.nodes.map((x) => x.id)))).toEqual(new Set(['root', 'titulo', 'lista']));
      expect(events.at(-1)).toEqual({ type: 'done', text: SCREEN, applied: r.applied });

      expect(conv.messages.at(-1)).toEqual({ role: 'assistant', content: SCREEN });
      expect(conv.screens.rev('tickets')).toBe(1);
      expect(conv.screens.last).toBe('tickets');
    }
  });

  it('no suelta como prosa una valla que llega a media línea', async () => {
    const text = 'Mira: ```pacai-ui-lang view=a\nroot Text "Hola"\n```\nFin';
    const { model } = fakeModel([text], 1);
    const conv = new PacaiConversation({ catalog: cat, model });
    let prose = '';
    await conv.say('x', { onEvent: (e) => { if (e.type === 'text') prose += e.delta; } });
    expect(prose).toBe(proseOf(text));
    expect(prose).toBe('Mira:\nFin');
  });

  it('acepta un modelo que devuelve el texto entero', async () => {
    const conv = new PacaiConversation({ catalog: cat, model: async () => SCREEN });
    const events: ConversationEvent[] = [];
    const r = await conv.say('Show', { onEvent: (e) => events.push(e) });
    expect(r.text).toBe(SCREEN);
    expect(r.applied[0].data?.op).toBe('replace');
    expect(events.filter((e) => e.type === 'text').map((e) => (e as { delta: string }).delta).join('')).toBe(proseOf(SCREEN));
  });

  it('una acción lleva la pantalla delante, no la repite y avisa si está desfasada', async () => {
    const { model, calls: llamadas } = fakeModel([SCREEN, '```pacai-ui-lang view=tickets\ntitulo Text "T-1" style=title\n```', 'Ok', 'Ok']);
    const conv = new PacaiConversation({ catalog: cat, model });
    await conv.say('Show');
    const action = { view: 'tickets', rev: 1, node: 'lista', event: 'row_press', name: 'abrir', values: {}, item: { id: 'T-1' } };
    await conv.act({ ...action, texts: ['T-1'] });
    const second = llamadas[1].slice(-3);
    expect(second[0].content.startsWith(screenHeader('tickets', 1) + '\nroot Stack direction=vertical gap=medium > titulo,lista\n')).toBe(true);
    expect(second[1].content).toBe('T-1\n\n[Acción en la pantalla] {"view": "tickets", "node": "lista", "event": "row_press", '
      + '"name": "abrir", "values": {}, "item": {"id": "T-1"}}');
    expect(second[2].content).toBe(LANGUAGE_REMINDER);
    expect(conv.screens.rev('tickets')).toBe(2);

    await conv.act(action);                       // rev 1 cuando ya va por la 2
    const third = llamadas[2].slice(-3);
    expect(third[0].content.startsWith('Current screen (view=tickets, rev 2): the one above')).toBe(true);
    expect(third[1].content).toContain('Ojo: el usuario tenía delante la revisión 1 de la pantalla y ya va por la 2');

    await conv.say('Thanks');                     // la rev 2 ya está en el historial
    expect(llamadas[3].slice(-2).map((m) => m.content)).toEqual(['Thanks', LANGUAGE_REMINDER]);
  });

  it('se corta con signal: emite aborted, rechaza y no guarda la respuesta', async () => {
    const control = new AbortController();
    const model: ModelFunction = (_m, { signal }) => (async function* chunks() {
      yield 'Hola ';
      control.abort();
      expect(signal).toBe(control.signal);
      yield 'mundo';
    })();
    const conv = new PacaiConversation({ catalog: cat, model });
    const events: ConversationEvent[] = [];
    await expect(conv.say('x', { signal: control.signal, onEvent: (e) => events.push(e) })).rejects.toThrow();
    expect(events.map((e) => e.type)).toEqual(['text', 'aborted']);
    expect(conv.messages.map((m) => m.role)).toEqual(['user', 'user']);
  });

  it('sin retry, un bloque rechazado se avisa y no se pide nada más', async () => {
    const { model, calls: llamadas } = fakeModel(['```pacai-ui-lang view=mala\nroot Banana\n```']);
    const conv = new PacaiConversation({ catalog: cat, model, retry: false });
    const events: ConversationEvent[] = [];
    const r = await conv.say('x', { onEvent: (e) => events.push(e) });
    expect(llamadas).toHaveLength(1);
    expect(r.retry).toBeUndefined();
    expect(events.find((e) => e.type === 'rejected')).toEqual({ type: 'rejected', view: 'mala',
      errors: ['línea 1 (root): Banana no está en el catálogo.', '(root): Falta root.'] });
    expect(conv.retryRequest).toBeNull();
  });

  it('con retry, un alta con una línea mala pide sólo esa línea, una vez, y aplica la corrección', async () => {
    const creation = '```pacai-ui-lang view=panel\nroot Stack\n  a Text "A"\n  b Banana "B"\n```';
    const { model, calls: llamadas } = fakeModel([creation, '```pacai-ui-lang view=panel\nroot Stack\n  a Text "A"\n  b Text "B"\n```']);
    const conv = new PacaiConversation({ catalog: cat, model, compat: '1.0', retry: true });
    const events: ConversationEvent[] = [];
    const r = await conv.say('x', { onEvent: (e) => events.push(e) });
    expect(llamadas).toHaveLength(2);
    expect(r.applied[0].data?.rev).toBe(1);
    expect(r.applied[0].errors.length).toBeGreaterThan(0);
    expect(r.retry?.request).toMatch(/^Reescribe el bloque entero de PACAI UI Lang/);
    expect(r.retry?.request).toContain('Banana');
    expect(llamadas[1].at(-1)).toEqual({ role: 'user', content: r.retry?.request });
    expect(r.retry?.applied[0].data).toMatchObject({ view: 'panel', op: 'replace', rev: 2 });
    expect(r.retry?.applied[0].errors).toEqual([]);
    expect(Object.keys(conv.screens.get('panel')!.nodes)).toEqual(['root', 'a', 'b']);
    expect(events.map((e) => e.type).filter((t) => t !== 'text')).toContain('retry');
    expect(conv.messages.map((m) => m.role)).toEqual(['user', 'user', 'assistant', 'user', 'assistant']);
  });

  it('con retry, un cambio rechazado se pide entero y la respuesta se aplica como otra cualquiera', async () => {
    const { model, calls: llamadas } = fakeModel([SCREEN, '```pacai-ui-lang view=tickets\ntitulo Banana "x"\n```',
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
    const { model } = fakeModel([SCREEN]);
    const conv = new PacaiConversation({ catalog: cat, model });
    await conv.say('Show');
    const saved = JSON.parse(JSON.stringify(conv));
    expect(saved.version).toBe(1);
    const { model: other, calls: llamadas } = fakeModel(['Ok']);
    const recovered = PacaiConversation.fromJSON(saved, { catalog: cat, model: other });
    expect(recovered.messages).toEqual(conv.messages);
    expect(recovered.screens.toJSON()).toEqual(conv.screens.toJSON());
    expect(recovered.screens.lines('tickets')).toBe(conv.screens.lines('tickets'));
    await recovered.say('Next');
    // El modelo no ha visto la pantalla todavía con su cabecera: va delante.
    expect(llamadas[0].slice(-3)[0].content.startsWith(screenHeader('tickets', 1))).toBe(true);
    // Y la conversación original no se tocó.
    expect(conv.messages).toHaveLength(3);
  });

  it('la prosa que sale a trozos es la del texto entero, troceado como sea', async () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'conformance', 'vectores');
    const texts: string[] = [SCREEN, 'a ``` b\n```pacai-ui-lang view=z\nroot Text "1"\n', 'x ~~~pacai-ui-lang view=q\nroot Text "q"\n~~~\ny',
      'Uno: dos ::: tres\n**negrita**\n```js\nconst a = 1;\n```\nfin'];
    for (const f of ['conversaciones.json', 'sesiones.json']) {
      const data = JSON.parse(readFileSync(join(root, f), 'utf-8'));
      for (const v of data.vectores) {
        for (const e of v.eventos ?? []) if (e.tipo === 'modelo') texts.push(e.texto);
        for (const t of v.turnos ?? []) texts.push(t);
      }
    }
    for (const text of texts) {
      for (const n of [1, 2, 5, 13]) {
        const { model } = fakeModel([text], n);
        const conv = new PacaiConversation({ catalog: cat, model });
        let prose = '';
        await conv.say('x', { onEvent: (e) => { if (e.type === 'text') prose += e.delta; } });
        expect(prose, JSON.stringify(text)).toBe(proseOf(text));
      }
    }
  });
});
