import { expect, test } from 'vitest';
import { PacaiConversation, Screens, createCatalog, screenLines } from '../src/index.ts';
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

// El orden: una pieza movida cambia cuál es la última, y el modelo no lo tiene escrito en ningún sitio.
const corto = (conv: PacaiConversation): string => conv.prepareUser('Again.')[0]!.content;

test('el contexto corto da el orden de lo que cambió de sitio, y sólo de eso', () => {
  const conv = nueva();
  contexto(conv);
  conv.receiveAssistant(cambio('title "Our clinic"'));
  expect(corto(conv)).not.toContain('The order now');
  conv.receiveAssistant(cambio('hours after=title'));
  expect(corto(conv)).toContain('all applied.\nThe order now:\nroot > title,hours,save,note\n\nTo change it');
});

test('el orden sigue diciéndose en los contextos cortos siguientes, también si vuelve a ser el de antes', () => {
  const conv = nueva();
  contexto(conv);
  conv.receiveAssistant(cambio('hours after=title'));
  expect(corto(conv)).toContain('root > title,hours,save,note\n');
  conv.receiveAssistant(cambio('note "Two"'));
  expect(corto(conv)).toContain('root > title,hours,save,note\n');
  conv.receiveAssistant(cambio('hours after=note'));
  expect(corto(conv)).toContain('root > title,save,note,hours\n');
});

test('el orden incluye los contenedores nuevos y olvida los borrados', () => {
  const conv = nueva();
  contexto(conv);
  conv.receiveAssistant(cambio('extra Card "Extra" in=root\nnote in=extra'));
  expect(corto(conv)).toContain('The order now:\nroot > title,save,hours,extra\nextra > note\n');
  conv.receiveAssistant(cambio('-extra'));
  const despues = corto(conv);
  expect(despues).toContain('The order now:\nroot > title,save,hours\n\n');
  expect(despues).not.toContain('extra');
});

test('la pantalla entera vuelve a ser el punto de partida del orden', () => {
  const conv = nueva();
  contexto(conv);
  conv.receiveAssistant(cambio('hours after=title'));
  for (const texto of ['A', 'B', 'C']) {
    expect(contexto(conv)).toBe('corto');
    conv.receiveAssistant(cambio(`note "${texto}"`));
  }
  expect(contexto(conv)).toBe('entero');
  conv.receiveAssistant(cambio('note "D"'));
  expect(corto(conv)).not.toContain('The order now');
});

test('in=root pone una pieza al final de la pantalla', () => {
  const conv = nueva();
  conv.receiveAssistant(cambio('hours after=title'));
  expect(conv.receiveAssistant(cambio('end Text "End" in=root'))[0]!.errors).toEqual([]);
  expect(conv.receiveAssistant(cambio('title in=root'))[0]!.errors).toEqual([]);
  expect(conv.screens.get('clinic')!.nodes.root!.children).toEqual(['hours', 'save', 'note', 'end', 'title']);
});

const lineas = (conv: ReturnType<typeof nueva>): string[] => conv.screens.lines('clinic').split('\n').map((l) => l.split(' ')[0]!);

test('1.5: las líneas de la pantalla van en el orden en que se ve, no en el que se crearon', () => {
  const conv = nueva();
  expect(lineas(conv)).toEqual(['root', 'title', 'save', 'note', 'hours']);
  conv.receiveAssistant(cambio('hours after=title\nnew Text "New" after=title'));
  expect(lineas(conv)).toEqual(['root', 'title', 'hours', 'new', 'save', 'note']);
  conv.receiveAssistant(cambio('extra Card "Extra" before=save\nnote in=extra'));
  expect(lineas(conv)).toEqual(['root', 'title', 'hours', 'new', 'extra', 'note', 'save']);
  conv.receiveAssistant(cambio('undo'));
  expect(lineas(conv)).toEqual(['root', 'title', 'hours', 'new', 'save', 'note']);
});

test('las líneas conservan todas las piezas, también sin root, sueltas o en círculo', () => {
  const texto = (id: string, children?: string[]) => ({ id, component: children ? 'Card' : 'Text', props: {}, ...(children && { children }) });
  const ids = (nodos: ReturnType<typeof texto>[]) => screenLines(nodos, createCatalog()).split('\n').map((l) => l.split(' ')[0]);
  expect(ids([texto('b'), texto('a', ['c', 'b']), texto('c'), texto('d')])).toEqual(['a', 'c', 'b', 'd']);
  expect(ids([texto('suelta'), texto('x'), { ...texto('root', ['x', 'falta']), component: 'Stack' }])).toEqual(['root', 'x', 'suelta']);
  expect(ids([texto('a', ['b']), texto('b', ['a'])])).toEqual(['a', 'b']);
});

test('con la lectura 1.4 las líneas siguen en el orden en que se crearon', () => {
  const nodos = [{ id: 'root', component: 'Stack', children: ['b', 'a'] }, { id: 'a', component: 'Text', props: { text: 'A' } }, { id: 'b', component: 'Text', props: { text: 'B' } }];
  expect(screenLines(nodos, createCatalog(), '1.4')).toBe('root Stack > b,a\na Text "A"\nb Text "B"');
  expect(screenLines(nodos, createCatalog())).toBe('root Stack > b,a\nb Text "B"\na Text "A"');
});
