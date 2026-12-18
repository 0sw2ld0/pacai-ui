import { expect, test } from 'vitest';
import { PacaiConversation, Screens, createCatalog, screenLines } from '../src/index.ts';
import type { ConversationOptions } from '../src/index.ts';

const CREATION = '```pacai-ui-lang view=clinic\nroot Stack\n  title Text "Clinic"\n  save Button "Save" @press={"send":"save"}\n  note Text "One"\n  hours Text "Open from Monday to Friday, from nine to six, and on Saturday mornings."\n```';
const change = (line: string) => '```pacai-ui-lang view=clinic\n' + line + '\n```';

function fresh(options: Partial<ConversationOptions> = {}): PacaiConversation {
  const conv = new PacaiConversation({ catalog: createCatalog(), model: async () => '', ...options });
  conv.prepareUser('Show the clinic.');
  conv.receiveAssistant(CREATION);
  return conv;
}

/** Which context the next message carries: the whole screen, the short line or nothing. */
function context(conv: PacaiConversation, text = 'Change it.'): 'entero' | 'corto' | 'nada' {
  const [first, ...rest] = conv.prepareUser(text);
  if (rest.length === 1) return 'nada';
  return first!.content.includes('what you sent:') ? 'entero' : 'corto';
}

test('after three short contexts the whole screen comes back', () => {
  const conv = fresh();
  const seenIds: string[] = [];
  for (let k = 0; k < 9; k++) {
    seenIds.push(context(conv));
    expect(conv.receiveAssistant(change(`note "Note ${k}"`))[0]).toMatchObject({ errors: [], repairs: [] });
  }
  expect(seenIds).toEqual(['entero', 'corto', 'corto', 'corto', 'entero', 'corto', 'corto', 'corto', 'entero']);
});

test('the short context gives the revision and how to change it, without the screen', () => {
  const conv = fresh();
  context(conv);
  conv.receiveAssistant(change('note "Two"'));
  const [shortContext] = conv.prepareUser('Again.');
  expect(shortContext!.content).toMatch(/^Current screen \(view=clinic, rev 2\): the one above with the changes you wrote since then/);
  expect(shortContext!.content).toContain('```pacai-ui-lang view=clinic');
  expect(shortContext!.content).not.toContain('Two');
});

test('a reply without a screen does not repeat the context', () => {
  const conv = fresh();
  context(conv);
  conv.receiveAssistant('It is the clinic.');
  expect(context(conv)).toBe('nada');
  conv.receiveAssistant(change('note "Two"'));
  expect(context(conv)).toBe('corto');
  conv.receiveAssistant('Done.');
  expect(context(conv)).toBe('nada');
});

test.each([
  ['una línea rechazada', change('note "Two"\nnothing variant=primary')],
  ['una reparación', change('root.note "Two"')],
  ['deshacer', 'undo'],
  ['otra vista', '```pacai-ui-lang view=other\nroot Stack\n  a Text "A"\n```'],
  ['dos bloques', change('note "Two"') + '\n' + change('title "Three"')],
])('the whole screen comes back after %s', (_, text) => {
  const conv = fresh();
  context(conv);
  conv.receiveAssistant(change('note "First"'));
  expect(context(conv)).toBe('corto');
  const applied = conv.receiveAssistant(text);
  if (_ === 'una reparación') expect([...applied[0]!.errors, ...applied[0]!.repairs]).not.toEqual([]);
  expect(context(conv)).toBe('entero');
});

test('the whole screen comes back after a fix', () => {
  const conv = fresh();
  context(conv);
  conv.receiveAssistant(change('title "Two"\nsave after=nowhere'));
  expect(conv.prepareRetry()).not.toBeNull();
  expect(conv.receiveRetry(change('save after=note'))[0]!.errors).toEqual([]);
  expect(context(conv)).toBe('entero');
});

test('the whole screen comes back if the app changes it, restores it or trims the history', () => {
  const list = () => {
    const conv = fresh();
    context(conv);
    conv.receiveAssistant(change('note "Two"'));
    return conv;
  };
  expect(context(list())).toBe('corto');

  const undone = list();
  undone.screens.undo();
  expect(context(undone)).toBe('entero');

  const restored = list();
  const options = { catalog: restored.catalog, model: restored.model };
  expect(context(PacaiConversation.fromJSON(JSON.parse(JSON.stringify(restored)), options))).toBe('entero');

  const other = list();
  other.screens = Screens.fromJSON(other.catalog, other.screens.toJSON());
  expect(context(other)).toBe('entero');

  const trimmed = list();
  trimmed.messages = trimmed.messages.slice(-1);
  expect(context(trimmed)).toBe('entero');
});

test('an action on another view sends that whole view', () => {
  const conv = fresh();
  context(conv);
  conv.receiveAssistant('```pacai-ui-lang view=other\nroot Stack\n  a Text "A"\n```');
  const [first] = conv.prepareAction({ view: 'clinic', rev: 1, node: 'save', event: 'press', name: 'save', values: {} });
  expect(first!.content).not.toContain('view=other');
});

test('a screen shorter than the short context is sent whole', () => {
  const conv = new PacaiConversation({ catalog: createCatalog(), model: async () => '' });
  conv.receiveAssistant('```pacai-ui-lang view=clinic\nroot Stack\n  note Text "One"\n```');
  context(conv);
  conv.receiveAssistant(change('note "Two"'));
  expect(context(conv)).toBe('entero');
});

test('fullContext and the 1.4 reader always send the whole screen', () => {
  for (const options of [{ fullContext: true }, { compat: '1.4' }] as const) {
    const conv = fresh(options);
    for (let k = 0; k < 3; k++) {
      expect(context(conv)).toBe('entero');
      conv.receiveAssistant(change(`note "Note ${k}"`));
    }
  }
});

// The order: a moved piece changes which one is last, and the model does not have that written anywhere.
const shortContext = (conv: PacaiConversation): string => conv.prepareUser('Again.')[0]!.content;

test('the short context gives the order of what changed slot, and only of that', () => {
  const conv = fresh();
  context(conv);
  conv.receiveAssistant(change('title "Our clinic"'));
  expect(shortContext(conv)).not.toContain('The order now');
  conv.receiveAssistant(change('hours after=title'));
  expect(shortContext(conv)).toContain('all applied.\nThe order now:\nroot > title,hours,save,note\n\nTo change it');
});

test('the order is still given in the following short contexts, even if it goes back to the previous one', () => {
  const conv = fresh();
  context(conv);
  conv.receiveAssistant(change('hours after=title'));
  expect(shortContext(conv)).toContain('root > title,hours,save,note\n');
  conv.receiveAssistant(change('note "Two"'));
  expect(shortContext(conv)).toContain('root > title,hours,save,note\n');
  conv.receiveAssistant(change('hours after=note'));
  expect(shortContext(conv)).toContain('root > title,save,note,hours\n');
});

test('the order includes the new containers and forgets the removed ones', () => {
  const conv = fresh();
  context(conv);
  conv.receiveAssistant(change('extra Card "Extra" in=root\nnote in=extra'));
  expect(shortContext(conv)).toContain('The order now:\nroot > title,save,hours,extra\nextra > note\n');
  conv.receiveAssistant(change('-extra'));
  const after = shortContext(conv);
  expect(after).toContain('The order now:\nroot > title,save,hours\n\n');
  expect(after).not.toContain('extra');
});

test('the whole screen becomes the starting point of the order again', () => {
  const conv = fresh();
  context(conv);
  conv.receiveAssistant(change('hours after=title'));
  for (const text of ['A', 'B', 'C']) {
    expect(context(conv)).toBe('corto');
    conv.receiveAssistant(change(`note "${text}"`));
  }
  expect(context(conv)).toBe('entero');
  conv.receiveAssistant(change('note "D"'));
  expect(shortContext(conv)).not.toContain('The order now');
});

test('in=root puts a piece at the end of the screen', () => {
  const conv = fresh();
  conv.receiveAssistant(change('hours after=title'));
  expect(conv.receiveAssistant(change('end Text "End" in=root'))[0]!.errors).toEqual([]);
  expect(conv.receiveAssistant(change('title in=root'))[0]!.errors).toEqual([]);
  expect(conv.screens.get('clinic')!.nodes.root!.children).toEqual(['hours', 'save', 'note', 'end', 'title']);
});

const lines = (conv: ReturnType<typeof fresh>): string[] => conv.screens.lines('clinic').split('\n').map((l) => l.split(' ')[0]!);

test('1.5: the screen lines follow the order in which it is shown, not the order they were created in', () => {
  const conv = fresh();
  expect(lines(conv)).toEqual(['root', 'title', 'save', 'note', 'hours']);
  conv.receiveAssistant(change('hours after=title\nnew Text "New" after=title'));
  expect(lines(conv)).toEqual(['root', 'title', 'hours', 'new', 'save', 'note']);
  conv.receiveAssistant(change('extra Card "Extra" before=save\nnote in=extra'));
  expect(lines(conv)).toEqual(['root', 'title', 'hours', 'new', 'extra', 'note', 'save']);
  conv.receiveAssistant(change('undo'));
  expect(lines(conv)).toEqual(['root', 'title', 'hours', 'new', 'save', 'note']);
});

test('the lines keep all the pieces, also without root, stray or in a cycle', () => {
  const text = (id: string, children?: string[]) => ({ id, component: children ? 'Card' : 'Text', props: {}, ...(children && { children }) });
  const ids = (nodes: ReturnType<typeof text>[]) => screenLines(nodes, createCatalog()).split('\n').map((l) => l.split(' ')[0]);
  expect(ids([text('b'), text('a', ['c', 'b']), text('c'), text('d')])).toEqual(['a', 'c', 'b', 'd']);
  expect(ids([text('suelta'), text('x'), { ...text('root', ['x', 'falta']), component: 'Stack' }])).toEqual(['root', 'x', 'suelta']);
  expect(ids([text('a', ['b']), text('b', ['a'])])).toEqual(['a', 'b']);
});

test('with the 1.4 reader the lines stay in the order they were created in', () => {
  const nodes = [{ id: 'root', component: 'Stack', children: ['b', 'a'] }, { id: 'a', component: 'Text', props: { text: 'A' } }, { id: 'b', component: 'Text', props: { text: 'B' } }];
  expect(screenLines(nodes, createCatalog(), '1.4')).toBe('root Stack > b,a\na Text "A"\nb Text "B"');
  expect(screenLines(nodes, createCatalog())).toBe('root Stack > b,a\nb Text "B"\na Text "A"');
});
