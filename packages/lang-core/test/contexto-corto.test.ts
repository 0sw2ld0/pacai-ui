import { expect, test } from 'vitest';
import { PacaiConversation, Screens, createCatalog } from '../src/index.ts';
import type { ConversationOptions } from '../src/index.ts';

const ALTA = '```pacai-ui-lang view=clinic\nroot Stack\n  title Text "Clinic"\n  save Button "Save" @press={"send":"save"}\n  note Text "One"\n  hours Text "Open from Monday to Friday, from nine to six, and on Saturday mornings."\n```';
const cambio = (linea: string) => '```pacai-ui-lang view=clinic\n' + linea + '\n```';

function nueva(options: Partial<ConversationOptions> = {}): PacaiConversation {
  const conv = new PacaiConversation({ catalog: createCatalog(), model: async () => '', ...options });
  conv.prepareUser('Show the clinic.');
  conv.receiveAssistant(ALTA);
  return conv;
}

/** Qué contexto lleva el siguiente mensaje: la pantalla entera, la línea corta o nada. */
function contexto(conv: PacaiConversation, texto = 'Change it.'): 'entero' | 'corto' | 'nada' {
  const [primero, ...resto] = conv.prepareUser(texto);
  if (resto.length === 1) return 'nada';
  return primero!.content.includes('what you sent:') ? 'entero' : 'corto';
}

test('tras tres contextos cortos vuelve la pantalla entera', () => {
  const conv = nueva();
  const vistos: string[] = [];
  for (let k = 0; k < 9; k++) {
    vistos.push(contexto(conv));
    expect(conv.receiveAssistant(cambio(`note "Note ${k}"`))[0]).toMatchObject({ errors: [], repairs: [] });
  }
  expect(vistos).toEqual(['entero', 'corto', 'corto', 'corto', 'entero', 'corto', 'corto', 'corto', 'entero']);
});

test('el contexto corto dice la revisión y cómo se cambia, sin la pantalla', () => {
  const conv = nueva();
  contexto(conv);
  conv.receiveAssistant(cambio('note "Two"'));
  const [corto] = conv.prepareUser('Again.');
  expect(corto!.content).toMatch(/^Current screen \(view=clinic, rev 2\): the one above with the changes you wrote since then/);
  expect(corto!.content).toContain('```pacai-ui-lang view=clinic');
  expect(corto!.content).not.toContain('Two');
});

test('una respuesta sin pantalla no repite el contexto', () => {
  const conv = nueva();
  contexto(conv);
  conv.receiveAssistant('It is the clinic.');
  expect(contexto(conv)).toBe('nada');
  conv.receiveAssistant(cambio('note "Two"'));
  expect(contexto(conv)).toBe('corto');
  conv.receiveAssistant('Done.');
  expect(contexto(conv)).toBe('nada');
});

test.each([
  ['una línea rechazada', cambio('note "Two"\nnothing variant=primary')],
  ['una reparación', cambio('root.note "Two"')],
  ['deshacer', 'undo'],
  ['otra vista', '```pacai-ui-lang view=other\nroot Stack\n  a Text "A"\n```'],
  ['dos bloques', cambio('note "Two"') + '\n' + cambio('title "Three"')],
])('vuelve la pantalla entera tras %s', (_, texto) => {
  const conv = nueva();
  contexto(conv);
  conv.receiveAssistant(cambio('note "First"'));
  expect(contexto(conv)).toBe('corto');
  const aplicado = conv.receiveAssistant(texto);
  if (_ === 'una reparación') expect([...aplicado[0]!.errors, ...aplicado[0]!.repairs]).not.toEqual([]);
  expect(contexto(conv)).toBe('entero');
});

test('vuelve la pantalla entera tras una corrección', () => {
  const conv = nueva();
  contexto(conv);
  conv.receiveAssistant(cambio('title "Two"\nsave after=nowhere'));
  expect(conv.prepareRetry()).not.toBeNull();
  expect(conv.receiveRetry(cambio('save after=note'))[0]!.errors).toEqual([]);
  expect(contexto(conv)).toBe('entero');
});

test('vuelve la pantalla entera si la app la cambia, la restaura o recorta el historial', () => {
  const lista = () => {
    const conv = nueva();
    contexto(conv);
    conv.receiveAssistant(cambio('note "Two"'));
    return conv;
  };
  expect(contexto(lista())).toBe('corto');

  const deshecha = lista();
  deshecha.screens.undo();
  expect(contexto(deshecha)).toBe('entero');

  const restaurada = lista();
  const options = { catalog: restaurada.catalog, model: restaurada.model };
  expect(contexto(PacaiConversation.fromJSON(JSON.parse(JSON.stringify(restaurada)), options))).toBe('entero');

  const otra = lista();
  otra.screens = Screens.fromJSON(otra.catalog, otra.screens.toJSON());
  expect(contexto(otra)).toBe('entero');

  const recortada = lista();
  recortada.messages = recortada.messages.slice(-1);
  expect(contexto(recortada)).toBe('entero');
});

test('una acción sobre otra vista manda esa vista entera', () => {
  const conv = nueva();
  contexto(conv);
  conv.receiveAssistant('```pacai-ui-lang view=other\nroot Stack\n  a Text "A"\n```');
  const [primero] = conv.prepareAction({ view: 'clinic', rev: 1, node: 'save', event: 'press', name: 'save', values: {} });
  expect(primero!.content).not.toContain('view=other');
});

test('una pantalla que ocupa menos que el contexto corto va entera', () => {
  const conv = new PacaiConversation({ catalog: createCatalog(), model: async () => '' });
  conv.receiveAssistant('```pacai-ui-lang view=clinic\nroot Stack\n  note Text "One"\n```');
  contexto(conv);
  conv.receiveAssistant(cambio('note "Two"'));
  expect(contexto(conv)).toBe('entero');
});

test('fullContext y la lectura 1.4 mandan siempre la pantalla entera', () => {
  for (const options of [{ fullContext: true }, { compat: '1.4' }] as const) {
    const conv = nueva(options);
    for (let k = 0; k < 3; k++) {
      expect(contexto(conv)).toBe('entero');
      conv.receiveAssistant(cambio(`note "Note ${k}"`));
    }
  }
});
