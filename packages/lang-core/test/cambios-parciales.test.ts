// Cambios parciales y deshacer (spec/ui-lang-1.4.md).
import { describe, expect, it } from 'vitest';
import { PacaiConversation, Screens, applyChange, createCatalog, parse, screenContext } from '../src/index.ts';
import type { ConversationEvent, ReaderOptions, UINode } from '../src/index.ts';
import metric from '../../../spec/catalogos/metric.json';

const catalog = createCatalog({ components: metric as never });
const SCREEN = `root Stack gap=medium
  title Text "Clinic" style=title
  visits Table columns=[{"key":"id","label":"Visit"},{"key":"patient","label":"Patient name"},{"key":"status","label":"Status"},{"key":"fee","label":"Fee"}] rows=[{"id":"C-11","patient":"Ana","status":"Waiting","fee":10},{"id":"C-12","patient":"Luis","status":"Waiting","fee":20},{"id":"C-13","patient":"Eva","status":"Done","fee":30}] @row_press={"send":"open_visit"}
  tasks List items=[{"id":"t1","title":"Call Ana","subtitle":"today"},{"id":"t2","title":"Order gloves"}]
  card Card "Notes" subtitle="Today"
    first Text "One"
    second Text "Two"
  empty Card "Empty"
  form Form "Save" @submit={"send":"save","with":["email","room"]}
    email Input "Email" name=email
    room Select "Room" name=room options=[{"value":"a","label":"Room A"},{"value":"b","label":"Room B"}]
  save Button "Close day" variant=secondary @press={"send":"close_day"}`;
const base = () => new Map(parse(SCREEN, catalog).nodes.map((n) => [n.id, n]));

function runChange(text: string, options?: ReaderOptions) {
  const r = applyChange(base(), text, catalog, options);
  if (!r.ok) throw new Error(r.diagnostics.map((d) => d.message).join(' | '));
  return { nodos: new Map(r.nodes.map((n) => [n.id, n])), avisos: r.notices, changed: r.updated.map((n) => n.id).sort(), borrados: r.removed };
}
const errors = (text: string) => {
  const r = applyChange(base(), text, catalog);
  return r.ok ? null : r.diagnostics.map((d) => [d.line, d.id, d.message]);
};
const children = (nodes: Map<string, UINode>, id: string) => nodes.get(id)!.children;
const rowsOf = (nodes: Map<string, UINode>) => nodes.get('visits')!.props!.rows as Array<Record<string, unknown>>;

describe('props y eventos', () => {
  it('cambia sólo lo que nombra la línea', () => {
    const { nodos: nodes, changed: cambiados } = runChange('save "Send now" variant=primary\ncard subtitle="Tomorrow"');
    expect(nodes.get('save')).toEqual({ id: 'save', component: 'Button', props: { label: 'Send now', variant: 'primary' }, events: { press: { send: 'close_day' } } });
    expect(nodes.get('card')).toMatchObject({ props: { title: 'Notes', subtitle: 'Tomorrow' }, children: ['first', 'second'] });
    expect(cambiados).toEqual(['card', 'save']);
  });
  it('quita props y acciones con null, y cambia una acción', () => {
    const { nodos: nodes } = runChange('card subtitle=null\nsave @press=null\nvisits @row_press={"send":"see"}');
    expect(nodes.get('card')!.props).toEqual({ title: 'Notes' });
    expect(nodes.get('save')!.events).toBeUndefined();
    expect(nodes.get('visits')!.events).toEqual({ row_press: { send: 'see' } });
    expect(rowsOf(nodes)).toHaveLength(3);
  });
  it('un valor que ya estaba deja un aviso y no cambia nada', () => {
    const { avisos: notices, changed: cambiados } = runChange('save variant=secondary');
    expect(cambiados).toEqual([]);
    expect(notices).toEqual(['save: variant ya estaba así.']);
  });
  it('un valor que no vale se pide otra vez si haría perder el que había', () => {
    expect(errors('save variant=purple')).toEqual([[1, 'save', expect.stringContaining('purple')]]);
    expect(runChange('title color=red').avisos).toEqual([expect.stringContaining('no tiene color')]);
  });
  it('la lista de hijos sigue siendo la lista completa', () => {
    const { nodos: nodes, borrados: removed } = runChange('card > second');
    expect(children(nodes, 'card')).toEqual(['second']);
    expect(removed).toEqual(['first']);
    expect(children(runChange('card > second,title').nodos, 'root')).not.toContain('title');
  });
  it('rechaza un id que no está, y una línea que sólo trae el id', () => {
    expect(errors('nota "Hola"')![0][2]).toContain('nota no está en la pantalla');
    expect(errors('save')![0]).toEqual([1, 'save', 'save: la línea no dice qué cambia.']);
  });
  it('une un JSON partido en varias líneas', () => {
    const { nodos: nodes } = runChange('room options=[\n  {"value":"a","label":"Uno"},\n  {"value":"c","label":"Tres"}\n]\nsave variant=primary');
    expect(nodes.get('room')!.props!.options).toEqual([{ value: 'a', label: 'Uno' }, { value: 'c', label: 'Tres' }]);
    expect(nodes.get('save')!.props!.variant).toBe('primary');
  });
});

describe('filas', () => {
  it('cambia las celdas que nombra, sin tocar las demás', () => {
    const { nodos: nodes, changed: cambiados } = runChange('visits["C-12"] status="Done"');
    expect(rowsOf(nodes)[1]).toEqual({ id: 'C-12', patient: 'Luis', status: 'Done', fee: 20 });
    expect(nodes.get('visits')!.events).toEqual({ row_press: { send: 'open_visit' } });
    expect(cambiados).toEqual(['visits']);
  });
  it.each([['visits["Luis"] status="Done"'], ['visits[C-12] status=Done'], ['visits["c-12"] Status="Done"'], ['visits.rows["C-12"] status="Done"'],
    ['visits["C-12"] {"status":"Done"}'], ["visits['C-12'] status=\"Done\""]])('encuentra la fila en %s', (line) => {
    expect(rowsOf(runChange(line).nodos)[1]).toEqual({ id: 'C-12', patient: 'Luis', status: 'Done', fee: 20 });
  });
  it('una celda conserva su tipo', () => {
    const rows = rowsOf(runChange('visits["C-11"] fee="12.5" patient=007').nodos);
    expect(rows[0]).toMatchObject({ fee: 12.5, patient: '007' });
  });
  it.each(['visits["C-12"] remove', '-visits["C-12"]', 'visits["C-12"] -', 'visits["C-12"] null', 'visits["C-12"] removed=true', 'visits["C-12"] delete'])(
    'quita la fila con %s', (line) => {
      expect(rowsOf(runChange(line).nodos).map((f) => f.id)).toEqual(['C-11', 'C-13']);
    });
  it('añade filas al final o junto a otra, en el orden en que se escriben', () => {
    const { nodos: nodes } = runChange('visits[+] patient="Leo" id="C-14" fee=5\nvisits[+] id="X1" after="C-11"\nvisits[+] id="X2" after="C-11"\nvisits[+] id="X0" before="C-11"');
    expect(rowsOf(nodes).map((f) => f.id)).toEqual(['X0', 'C-11', 'X1', 'X2', 'C-12', 'C-13', 'C-14']);
    expect(Object.keys(rowsOf(nodes)[6])).toEqual(['id', 'patient', 'fee']);
  });
  it('mueve una fila', () => {
    expect(rowsOf(runChange('visits["C-13"] before="C-11"').nodos).map((f) => f.id)).toEqual(['C-13', 'C-11', 'C-12']);
  });
  it('da id a una fila de List y value a una de Select', () => {
    const { nodos: nodes } = runChange('tasks[+] title="New"\nroom[+] label="Room C"\ntasks["t1"] "Call Eva"');
    expect(nodes.get('tasks')!.props!.items).toEqual([{ id: 't1', title: 'Call Eva', subtitle: 'today' }, { id: 't2', title: 'Order gloves' }, { id: 'n3', title: 'New' }]);
    expect((nodes.get('room')!.props!.options as unknown[])[2]).toEqual({ value: 'Room C', label: 'Room C' });
  });
  it('after y before son columnas si la tabla las tiene', () => {
    const screen = 'root Stack\n  t Table columns=[{"key":"k"},{"key":"before"},{"key":"after"}] rows=[{"k":"a","before":"1","after":"2"},{"k":"b","before":"3","after":"4"}]';
    const nodes = new Map(parse(screen, catalog).nodes.map((n) => [n.id, n]));
    const r = applyChange(nodes, 't["a"] after="9"', catalog);
    expect(r.ok && r.nodes[1].props!.rows).toEqual([{ k: 'a', before: '1', after: '9' }, { k: 'b', before: '3', after: '4' }]);
  });
  it('explica una fila que no está, una repetida, una columna que no existe y una línea vacía', () => {
    expect(errors('visits["C-99"] status="Done"')![0][2]).toBe('visits["C-99"]: no hay ninguna fila así (hay "C-11", "C-12", "C-13").');
    expect(errors('visits["Waiting"] fee=1')![0][2]).toContain('hay 2 filas así');
    expect(errors('visits["C-11"] color="red"')![0][2]).toContain('no tiene la columna color (tiene id, patient, status, fee)');
    expect(errors('visits["C-11"]')![0][2]).toContain('remove');
    expect(errors('card["x"] title="y"')![0][2]).toContain('no tiene filas');
  });
  it('no toca las filas que vienen del estado', () => {
    const nodes = new Map(parse('root Stack\n  t List items=$cosas', catalog).nodes.map((n) => [n.id, n]));
    const r = applyChange(nodes, 't["a"] title="x"', catalog);
    if (nodes.has('t')) expect(!r.ok && r.diagnostics[0].message).toContain('no están escritas en la pantalla');
  });
  it('un componente propio con una lista de objetos también tiene filas', () => {
    const r = applyChange(new Map(parse('root Stack\n  c Chart kind=line labels=["a","b"] series=[{"name":"Uno","values":[1,2]}]', catalog).nodes.map((n) => [n.id, n])),
      'c["Uno"] values=[3,4]', catalog);
    expect(r.ok && r.nodes[1].props!.series).toEqual([{ name: 'Uno', values: [3, 4] }]);
  });
});

describe('sitios', () => {
  it('pone un nodo nuevo delante, detrás o dentro', () => {
    const { nodos: nodes, changed: cambiados } = runChange('phone Input "Phone" name=phone before=email\nnote Text "Done" style=caption in=card\nsub Text "x" after=title\ndentro Text "y" in=empty');
    expect(children(nodes, 'form')).toEqual(['phone', 'email', 'room']);
    expect(children(nodes, 'card')).toEqual(['first', 'second', 'note']);
    expect(children(nodes, 'empty')).toEqual(['dentro']);
    expect(children(nodes, 'root')!.slice(0, 3)).toEqual(['title', 'sub', 'visits']);
    expect(cambiados).toEqual(['card', 'dentro', 'empty', 'form', 'note', 'phone', 'root', 'sub']);
  });
  it('varias líneas detrás del mismo nodo quedan como se escribieron', () => {
    expect(children(runChange('a Text "a" after=first\nb Text "b" after=first\nc Text "c" after=first').nodos, 'card')).toEqual(['first', 'a', 'b', 'c', 'second']);
  });
  it('mueve nodos, también a otro padre', () => {
    const { nodos: nodes } = runChange('first after=second\ntitle in=empty\nsave before=visits');
    expect(children(nodes, 'card')).toEqual(['second', 'first']);
    expect(children(nodes, 'empty')).toEqual(['title']);
    expect(children(nodes, 'root')).toEqual(['save', 'visits', 'tasks', 'card', 'empty', 'form']);
  });
  it('la referencia puede venir más abajo, y puede ser un nodo que se borra', () => {
    const { nodos: nodes, borrados: removed } = runChange('b Text "b" after=a\na Text "a" after=title\n-card\nnuevo Text "n" after=card');
    expect(children(nodes, 'root')!.slice(0, 3)).toEqual(['title', 'a', 'b']);
    expect(children(nodes, 'root')).toContain('nuevo');
    expect(removed.sort()).toEqual(['card', 'first', 'second']);
  });
  it('salva lo que se saca de un nodo que se borra', () => {
    const { nodos: nodes, borrados: removed } = runChange('-card\nfirst after=title');
    expect(children(nodes, 'root')!.slice(0, 2)).toEqual(['title', 'first']);
    expect(removed.sort()).toEqual(['card', 'second']);
  });
  it('un nodo nuevo con sangría cuelga del de arriba', () => {
    const { nodos: nodes } = runChange('extra Card "Extra" after=card\n  e1 Text "uno"\n  e2 Stack\n    e3 Text "tres"');
    expect(children(nodes, 'extra')).toEqual(['e1', 'e2']);
    expect(children(nodes, 'e2')).toEqual(['e3']);
  });
  it('corrige in= sobre un componente sin hijos y los sitios de root', () => {
    const { nodos: nodes, avisos: notices } = runChange('n Text "n" in=title\nfin Text "f" after=root\nini Text "i" before=root');
    expect(children(nodes, 'root')!.slice(0, 3)).toEqual(['ini', 'title', 'n']);
    expect(children(nodes, 'root')!.slice(-1)).toEqual(['fin']);
    expect(notices).toHaveLength(3);
  });
  it('intercambiar dos nodos con dos líneas no es un error aunque la segunda sobre', () => {
    const { nodos: nodes, avisos: notices } = runChange('second before=first\nfirst after=second');
    expect(children(nodes, 'card')).toEqual(['second', 'first']);
    expect(notices).toEqual(['first: ya está detrás de second.']);
  });
  it('rechaza los sitios imposibles', () => {
    expect(errors('second after=first')![0][2]).toContain('mueve la otra pieza');
    expect(errors('card in=first')![0][2]).toContain('está dentro de card');
    expect(errors('card in=card')![0][2]).toContain('junto a sí mismo');
    expect(errors('first after=nada')![0][2]).toBe('nada no está en la pantalla.');
    expect(errors('suelto Text "x"\nsave variant=primary')).toEqual([[1, 'suelto', expect.stringContaining('no tiene sitio')]]);
    expect(errors('a Text "a" after=b\nb Text "b" after=a')).toHaveLength(2);
    expect(errors('-root\nsave variant=primary')![0][2]).toBe('root no se borra.');
  });
  it('las líneas enteras y las parciales se mezclan', () => {
    const { nodos: nodes, borrados: removed } = runChange('card Card "Other" > second,x\nx Text "x"\nsave variant=primary\n-title, -empty');
    expect(nodes.get('card')).toMatchObject({ props: { title: 'Other' }, children: ['second', 'x'] });
    expect(nodes.get('card')!.props!.subtitle).toBeUndefined();
    expect(removed.sort()).toEqual(['empty', 'first', 'title']);
  });
  it('un bloque sin líneas parciales se lee como en la 1.3', () => {
    for (const text of ['card Card "Other"', '-card', 'root Stack > title,n\nn Text "n"', 'n Text "n"', 'title Text "a" > n\nn Text "n"']) {
      const [now, before] = [undefined, '1.3' as const].map((compat) => applyChange(base(), text, catalog, { compat }));
      if (before.ok) expect(now).toEqual(before);
      else expect(now.ok).toBe(false);
    }
  });
  it('con compat 1.3 no hay líneas parciales', () => {
    expect(applyChange(base(), 'save variant=primary', catalog, { compat: '1.3' }).ok).toBe(false);
  });
});

const block = (text: string, attrs = ' view=panel') => '```pacai-ui-lang' + attrs + '\n' + text + '\n```';
function session(...replies: string[]) {
  const conv = new PacaiConversation({ catalog, model: async () => replies.shift() ?? 'nada más' });
  conv.prepareUser('Show the clinic.');
  conv.receiveAssistant(block(SCREEN));
  return conv;
}
const screen = (conv: PacaiConversation, view = 'panel') => conv.screens.get(view)!.nodes;

describe('deshacer', () => {
  it('vuelve paso a paso y sube la revisión', () => {
    const conv = session();
    const before = screen(conv);
    conv.receiveAssistant(block('save variant=primary'));
    conv.receiveAssistant(block('-card\nn Text "n" after=title'));
    expect(conv.receiveAssistant(block('undo'))[0].data).toMatchObject({ op: 'patch', rev: 4, remove: ['n'] });
    expect(screen(conv)).toEqual({ ...before, save: { ...before.save, props: { label: 'Close day', variant: 'primary' } } });
    conv.receiveAssistant(block('undo'));
    expect(screen(conv)).toEqual(before);
    const [empty] = conv.receiveAssistant(block('undo'));
    expect(empty).toMatchObject({ data: null, errors: ['No hay ningún cambio que deshacer en panel.'] });
    expect(conv.retryRequest).toBeNull();
    expect(screen(conv)).toEqual(before);
  });
  it('deshace y cambia en el mismo bloque', () => {
    const conv = session();
    conv.receiveAssistant(block('save variant=primary'));
    conv.receiveAssistant(block('undo\ntitle "Other"'));
    expect(screen(conv)).toMatchObject({ save: { props: { variant: 'secondary' } }, title: { props: { text: 'Other' } } });
    conv.receiveAssistant(block('undo'));
    expect(screen(conv).title.props!.text).toBe('Clinic');
    expect(conv.screens.canUndo()).toBe(false);
  });
  it('un bloque detrás de undo en la misma respuesta es otro cambio', () => {
    const conv = session();
    conv.receiveAssistant(block('title "a"'));
    conv.receiveAssistant(block('undo') + '\n' + block('title "b"'));
    conv.receiveAssistant(block('undo'));
    expect(screen(conv).title.props!.text).toBe('Clinic');
  });
  it('varias líneas undo deshacen varios cambios', () => {
    const conv = session();
    for (const t of ['a', 'b', 'c']) conv.receiveAssistant(block(`title "${t}"`));
    conv.receiveAssistant(block('undo\nundo'));
    expect(screen(conv).title.props!.text).toBe('a');
  });
  it('los bloques de una respuesta y su corrección son un solo cambio', () => {
    const conv = session();
    conv.receiveAssistant(block('title "a"') + '\n' + block('save "b"') + '\n' + block('visits["C-99"] status="x"'));
    conv.receiveRetry(block('visits["C-11"] status="x"'));
    expect(rowsOf(new Map(Object.entries(screen(conv))))[0].status).toBe('x');
    conv.receiveAssistant(block('undo'));
    expect(screen(conv)).toEqual(screen(session()));
  });
  it('una pantalla creada y cambiada en la misma respuesta no tiene nada que deshacer', () => {
    const conv = new PacaiConversation({ catalog, model: async () => '' });
    conv.receiveAssistant(block(SCREEN) + '\n' + block('title "a"'));
    expect(screen(conv).title.props!.text).toBe('a');
    expect(conv.screens.canUndo()).toBe(false);
  });
  it('deshace una pantalla rehecha entera', () => {
    const conv = session();
    conv.receiveAssistant(block('root Stack\n  otro Text "Otra"'));
    expect(Object.keys(screen(conv))).toEqual(['root', 'otro']);
    conv.receiveAssistant(block('undo'));
    expect(screen(conv)).toEqual(screen(session()));
  });
  it('la app también deshace, y el historial se guarda', () => {
    const conv = session();
    for (const t of ['a', 'b']) conv.receiveAssistant(block(`title "${t}"`));
    conv.receiveAssistant(block('-card'));
    const json = JSON.parse(JSON.stringify(conv.toJSON()));
    expect(json.screens.views[0].history.map((h: { nodes: UINode[] }) => h.nodes.map((n) => n.id))).toEqual([['title'], ['title'], ['root', 'card', 'first', 'second']]);
    const other = PacaiConversation.fromJSON(json, { catalog, model: async () => '' });
    expect(other.screens.undo()).toMatchObject({ view: 'panel', rev: 5 });
    expect(other.screens.undo('panel')).not.toBeNull();
    expect(screen(other).title.props!.text).toBe('a');
    expect(other.screens.undo()).not.toBeNull();
    expect(screen(other)).toEqual(screen(session()));
    expect(other.screens.undo()).toBeNull();
    expect(other.screens.undo('nada')).toBeNull();
  });
  it('recuerda 20 cambios', () => {
    const conv = session();
    for (let k = 0; k < 30; k++) conv.receiveAssistant(block(`title "t${k}"`));
    let n = 0;
    while (conv.screens.undo()) n++;
    expect(n).toBe(20);
    expect(screen(conv).title.props!.text).toBe('t9');
  });
  it('con compat 1.3 no hay historial', () => {
    const screens = new Screens(catalog, { compat: '1.3' });
    screens.apply({ lang: true, view: 'p' }, SCREEN.split('\n'));
    screens.apply({ lang: true, view: 'p' }, ['-card']);
    expect(screens.canUndo()).toBe(false);
    expect(screens.toJSON().views[0]).not.toHaveProperty('history');
  });
});

describe('corrección', () => {
  it('pide sólo las líneas que fallan y aplica todo junto', async () => {
    const conv = session();
    conv.receiveAssistant(block('save variant=primary\nvisits["C-99"] status="Done"\nn Text "n" in=card'));
    expect(conv.screens.rev('panel')).toBe(1);
    expect(conv.retryRequest).toContain('- visits["C-99"] status="Done"\n  visits["C-99"]: no hay ninguna fila así');
    expect(conv.retryRequest).not.toContain('variant=primary');
    const [r] = conv.receiveRetry(block('visits["C-12"] status="Done"'));
    expect(r).toMatchObject({ errors: [], data: { rev: 2, op: 'patch' } });
    expect(screen(conv)).toMatchObject({ save: { props: { variant: 'primary' } }, card: { children: ['first', 'second', 'n'] } });
  });
  it('a un nodo sin sitio le basta con que llegue el sitio', () => {
    const conv = session();
    conv.receiveAssistant(block('n Text "n"\nsave variant=primary'));
    conv.receiveRetry(block('n after=first'));
    expect(screen(conv).card.children).toEqual(['first', 'n', 'second']);
  });
  it('corrige con líneas parciales un bloque de líneas enteras', () => {
    const conv = session();
    conv.receiveAssistant(block('n Text "n"'));
    expect(conv.retryRequest).toContain('after=, before= o in=');
    conv.receiveRetry(block('n Text "n" in=card'));
    expect(screen(conv).card.children).toEqual(['first', 'second', 'n']);
  });
  it('no repite las líneas buenas si la corrección las trae otra vez', () => {
    const conv = session();
    conv.receiveAssistant(block('tasks[+] title="New"\nvisits["C-99"] remove'));
    conv.receiveRetry(block('tasks[+] title="New"\nvisits["C-13"] remove'));
    expect(screen(conv).tasks.props!.items).toHaveLength(3);
    expect(screen(conv).visits.props!.rows).toHaveLength(2);
  });
  it('en la corrección, un nodo que ya está en su sitio deja un aviso', () => {
    const conv = session();
    conv.receiveAssistant(block('second after=first'));
    expect(conv.receiveRetry(block('second after=first'))[0]).toMatchObject({ errors: [], repairs: ['second: ya está detrás de first.'] });
  });
  it('una corrección que no arregla nada deja la pantalla como estaba', () => {
    for (const text of ['No puedo.', block('visits["C-98"] remove'), block('visits["C-11"] remove')]) {
      const conv = session();
      conv.receiveAssistant(block('save variant=primary\nvisits["C-99"] remove\nvisits["C-97"] remove'));
      expect(conv.receiveRetry(text)[0].data).toBeNull();
      expect(screen(conv)).toEqual(screen(session()));
    }
  });
});

describe('pantalla rehecha entera', () => {
  it('vale si el lector arregla lo que no se leía', () => {
    const conv = session();
    const [r] = conv.receiveAssistant(block('root Stack\n  nuevo "Sin componente"\n  save Button "S"'));
    expect(r).toMatchObject({ data: { op: 'replace', rev: 2 }, errors: [], repairs: [expect.stringContaining('sin componente')] });
    conv.receiveAssistant(block('undo'));
    expect(screen(conv)).toEqual(screen(session()));
  });
});

describe('vista y valla', () => {
  it('sin view= usa los ids, y undo la última vista que cambió', () => {
    const conv = session();
    conv.receiveAssistant(block('root Stack\n  otra Text "Otra"', ' view=second'));
    expect(conv.receiveAssistant(block('visits["C-11"] status="x"', ''))[0].data).toMatchObject({ view: 'panel' });
    expect(conv.receiveAssistant(block('otra "y"', ''))[0].data).toMatchObject({ view: 'second' });
    expect(conv.receiveAssistant(block('undo', ''))[0].data).toMatchObject({ view: 'second' });
    expect(conv.receiveAssistant(block('root gap=large', ''))[0].data).toMatchObject({ view: 'second' });
  });
  it('lee un cambio sin valla, sin enseñarlo como texto', async () => {
    for (const text of ['visits["C-12"] status="Done"', '-card', 'save "x"\nn Text "n" in=card', 'undo']) {
      const conv = session(text);
      conv.receiveAssistant(block('title "Antes"'));
      const events: ConversationEvent[] = [];
      const model = new PacaiConversation({ catalog, model: async function* () { for (const c of text) yield c; } });
      model.screens = conv.screens;
      const r = await model.say('Change it.', { onEvent: (e) => events.push(e) });
      expect(r.applied[0].data, text).toMatchObject({ view: 'panel', rev: 3 });
      expect(r.applied[0].repairs[0]).toContain('sin valla');
      expect(events.filter((e) => e.type === 'text')).toEqual([]);
    }
  });
  it.each(['title is the main heading.', '- card\n- save', 'save "x"\nDone!', 'The card is gone.', 'card', 'undoing that is easy', 'undo\nListo.'])(
    'deja como texto %j', async (text) => {
      const conv = session(text);
      let keyword = '';
      const model = new PacaiConversation({ catalog, model: async function* () { for (const c of text) yield c; } });
      model.screens = conv.screens;
      const r = await model.say('Hi', { onEvent: (e) => { if (e.type === 'text') keyword += e.delta; } });
      expect(r.applied).toEqual([]);
      expect(keyword).toBe(text);
      expect(conv.screens.rev('panel')).toBe(1);
    });
});

describe('instrucciones', () => {
  const contexts = (conv: PacaiConversation) => conv.messages.filter((m) => m.content.startsWith('Current screen'));
  it('van enteras una vez y después basta un recordatorio', () => {
    const conv = session();
    conv.prepareUser('Change it.');
    conv.receiveAssistant(block('save variant=primary'));
    conv.prepareUser('Again.');
    conv.receiveAssistant(block('undo'));
    conv.prepareUser('And again.');
    const [one, dos, three] = contexts(conv).map((m) => m.content);
    expect(one).toContain('- Undo the last change');
    for (const other of [dos, three]) {
      expect(other).toContain('as explained before');
      expect(other).not.toContain('- Undo the last change');
    }
    conv.messages = conv.messages.filter((m) => m.content !== one);
    conv.receiveAssistant(block('title "x"'));
    conv.prepareUser('More.');
    expect(contexts(conv).pop()!.content).toContain('- Undo the last change');
  });
  it('un usuario que cita la explicación no la sustituye', () => {
    const conv = session();
    conv.prepareUser('How to change it: the same ```pacai-ui-lang view=panel');
    expect(contexts(conv)[0].content).toContain('- Undo the last change');
  });
  it('screenContext da la explicación entera salvo que se pida la corta', () => {
    expect(screenContext('p', 1, 'root Stack')).toContain('- Move: id after=id');
    expect(screenContext('p', 1, 'root Stack', '1.1')).toContain('```pacai-ui-lang-1.1 view=p block');
    expect(screenContext('p', 1, 'root Stack', '1.0', '1.4', { brief: true }).length).toBeLessThan(500);
    expect(screenContext('p', 1, 'root Stack', '1.0', '1.3')).toContain('How to write a change to it');
  });
});
