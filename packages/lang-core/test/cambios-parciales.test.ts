// Cambios parciales y deshacer (spec/ui-lang-1.4.md).
import { describe, expect, it } from 'vitest';
import { PacaiConversation, Screens, applyChange, createCatalog, parse, screenContext } from '../src/index.ts';
import type { ConversationEvent, ReaderOptions, UINode } from '../src/index.ts';
import metric from '../../../spec/catalogos/metric.json';

const catalog = createCatalog({ components: metric as never });
const PANTALLA = `root Stack gap=medium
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
const base = () => new Map(parse(PANTALLA, catalog).nodes.map((n) => [n.id, n]));

function cambia(texto: string, options?: ReaderOptions) {
  const r = applyChange(base(), texto, catalog, options);
  if (!r.ok) throw new Error(r.diagnostics.map((d) => d.message).join(' | '));
  return { nodos: new Map(r.nodes.map((n) => [n.id, n])), avisos: r.notices, cambiados: r.updated.map((n) => n.id).sort(), borrados: r.removed };
}
const errores = (texto: string) => {
  const r = applyChange(base(), texto, catalog);
  return r.ok ? null : r.diagnostics.map((d) => [d.line, d.id, d.message]);
};
const hijos = (nodos: Map<string, UINode>, id: string) => nodos.get(id)!.children;
const filas = (nodos: Map<string, UINode>) => nodos.get('visits')!.props!.rows as Array<Record<string, unknown>>;

describe('props y eventos', () => {
  it('cambia sólo lo que nombra la línea', () => {
    const { nodos, cambiados } = cambia('save "Send now" variant=primary\ncard subtitle="Tomorrow"');
    expect(nodos.get('save')).toEqual({ id: 'save', component: 'Button', props: { label: 'Send now', variant: 'primary' }, events: { press: { send: 'close_day' } } });
    expect(nodos.get('card')).toMatchObject({ props: { title: 'Notes', subtitle: 'Tomorrow' }, children: ['first', 'second'] });
    expect(cambiados).toEqual(['card', 'save']);
  });
  it('quita props y acciones con null, y cambia una acción', () => {
    const { nodos } = cambia('card subtitle=null\nsave @press=null\nvisits @row_press={"send":"see"}');
    expect(nodos.get('card')!.props).toEqual({ title: 'Notes' });
    expect(nodos.get('save')!.events).toBeUndefined();
    expect(nodos.get('visits')!.events).toEqual({ row_press: { send: 'see' } });
    expect(filas(nodos)).toHaveLength(3);
  });
  it('un valor que ya estaba deja un aviso y no cambia nada', () => {
    const { avisos, cambiados } = cambia('save variant=secondary');
    expect(cambiados).toEqual([]);
    expect(avisos).toEqual(['save: variant ya estaba así.']);
  });
  it('un valor que no vale se pide otra vez si haría perder el que había', () => {
    expect(errores('save variant=purple')).toEqual([[1, 'save', expect.stringContaining('purple')]]);
    expect(cambia('title color=red').avisos).toEqual([expect.stringContaining('no tiene color')]);
  });
  it('la lista de hijos sigue siendo la lista completa', () => {
    const { nodos, borrados } = cambia('card > second');
    expect(hijos(nodos, 'card')).toEqual(['second']);
    expect(borrados).toEqual(['first']);
    expect(hijos(cambia('card > second,title').nodos, 'root')).not.toContain('title');
  });
  it('rechaza un id que no está, y una línea que sólo trae el id', () => {
    expect(errores('nota "Hola"')![0][2]).toContain('nota no está en la pantalla');
    expect(errores('save')![0]).toEqual([1, 'save', 'save: la línea no dice qué cambia.']);
  });
  it('une un JSON partido en varias líneas', () => {
    const { nodos } = cambia('room options=[\n  {"value":"a","label":"Uno"},\n  {"value":"c","label":"Tres"}\n]\nsave variant=primary');
    expect(nodos.get('room')!.props!.options).toEqual([{ value: 'a', label: 'Uno' }, { value: 'c', label: 'Tres' }]);
    expect(nodos.get('save')!.props!.variant).toBe('primary');
  });
});

describe('filas', () => {
  it('cambia las celdas que nombra, sin tocar las demás', () => {
    const { nodos, cambiados } = cambia('visits["C-12"] status="Done"');
    expect(filas(nodos)[1]).toEqual({ id: 'C-12', patient: 'Luis', status: 'Done', fee: 20 });
    expect(nodos.get('visits')!.events).toEqual({ row_press: { send: 'open_visit' } });
    expect(cambiados).toEqual(['visits']);
  });
  it.each([['visits["Luis"] status="Done"'], ['visits[C-12] status=Done'], ['visits["c-12"] Status="Done"'], ['visits.rows["C-12"] status="Done"'],
    ['visits["C-12"] {"status":"Done"}'], ["visits['C-12'] status=\"Done\""]])('encuentra la fila en %s', (linea) => {
    expect(filas(cambia(linea).nodos)[1]).toEqual({ id: 'C-12', patient: 'Luis', status: 'Done', fee: 20 });
  });
  it('una celda conserva su tipo', () => {
    const rows = filas(cambia('visits["C-11"] fee="12.5" patient=007').nodos);
    expect(rows[0]).toMatchObject({ fee: 12.5, patient: '007' });
  });
  it.each(['visits["C-12"] remove', '-visits["C-12"]', 'visits["C-12"] -', 'visits["C-12"] null', 'visits["C-12"] removed=true', 'visits["C-12"] delete'])(
    'quita la fila con %s', (linea) => {
      expect(filas(cambia(linea).nodos).map((f) => f.id)).toEqual(['C-11', 'C-13']);
    });
  it('añade filas al final o junto a otra, en el orden en que se escriben', () => {
    const { nodos } = cambia('visits[+] patient="Leo" id="C-14" fee=5\nvisits[+] id="X1" after="C-11"\nvisits[+] id="X2" after="C-11"\nvisits[+] id="X0" before="C-11"');
    expect(filas(nodos).map((f) => f.id)).toEqual(['X0', 'C-11', 'X1', 'X2', 'C-12', 'C-13', 'C-14']);
    expect(Object.keys(filas(nodos)[6])).toEqual(['id', 'patient', 'fee']);
  });
  it('mueve una fila', () => {
    expect(filas(cambia('visits["C-13"] before="C-11"').nodos).map((f) => f.id)).toEqual(['C-13', 'C-11', 'C-12']);
  });
  it('da id a una fila de List y value a una de Select', () => {
    const { nodos } = cambia('tasks[+] title="New"\nroom[+] label="Room C"\ntasks["t1"] "Call Eva"');
    expect(nodos.get('tasks')!.props!.items).toEqual([{ id: 't1', title: 'Call Eva', subtitle: 'today' }, { id: 't2', title: 'Order gloves' }, { id: 'n3', title: 'New' }]);
    expect((nodos.get('room')!.props!.options as unknown[])[2]).toEqual({ value: 'Room C', label: 'Room C' });
  });
  it('after y before son columnas si la tabla las tiene', () => {
    const pantalla = 'root Stack\n  t Table columns=[{"key":"k"},{"key":"before"},{"key":"after"}] rows=[{"k":"a","before":"1","after":"2"},{"k":"b","before":"3","after":"4"}]';
    const nodos = new Map(parse(pantalla, catalog).nodes.map((n) => [n.id, n]));
    const r = applyChange(nodos, 't["a"] after="9"', catalog);
    expect(r.ok && r.nodes[1].props!.rows).toEqual([{ k: 'a', before: '1', after: '9' }, { k: 'b', before: '3', after: '4' }]);
  });
  it('explica una fila que no está, una repetida, una columna que no existe y una línea vacía', () => {
    expect(errores('visits["C-99"] status="Done"')![0][2]).toBe('visits["C-99"]: no hay ninguna fila así (hay "C-11", "C-12", "C-13").');
    expect(errores('visits["Waiting"] fee=1')![0][2]).toContain('hay 2 filas así');
    expect(errores('visits["C-11"] color="red"')![0][2]).toContain('no tiene la columna color (tiene id, patient, status, fee)');
    expect(errores('visits["C-11"]')![0][2]).toContain('remove');
    expect(errores('card["x"] title="y"')![0][2]).toContain('no tiene filas');
  });
  it('no toca las filas que vienen del estado', () => {
    const nodos = new Map(parse('root Stack\n  t List items=$cosas', catalog).nodes.map((n) => [n.id, n]));
    const r = applyChange(nodos, 't["a"] title="x"', catalog);
    if (nodos.has('t')) expect(!r.ok && r.diagnostics[0].message).toContain('no están escritas en la pantalla');
  });
  it('un componente propio con una lista de objetos también tiene filas', () => {
    const r = applyChange(new Map(parse('root Stack\n  c Chart kind=line labels=["a","b"] series=[{"name":"Uno","values":[1,2]}]', catalog).nodes.map((n) => [n.id, n])),
      'c["Uno"] values=[3,4]', catalog);
    expect(r.ok && r.nodes[1].props!.series).toEqual([{ name: 'Uno', values: [3, 4] }]);
  });
});

describe('sitios', () => {
  it('pone un nodo nuevo delante, detrás o dentro', () => {
    const { nodos, cambiados } = cambia('phone Input "Phone" name=phone before=email\nnote Text "Done" style=caption in=card\nsub Text "x" after=title\ndentro Text "y" in=empty');
    expect(hijos(nodos, 'form')).toEqual(['phone', 'email', 'room']);
    expect(hijos(nodos, 'card')).toEqual(['first', 'second', 'note']);
    expect(hijos(nodos, 'empty')).toEqual(['dentro']);
    expect(hijos(nodos, 'root')!.slice(0, 3)).toEqual(['title', 'sub', 'visits']);
    expect(cambiados).toEqual(['card', 'dentro', 'empty', 'form', 'note', 'phone', 'root', 'sub']);
  });
  it('varias líneas detrás del mismo nodo quedan como se escribieron', () => {
    expect(hijos(cambia('a Text "a" after=first\nb Text "b" after=first\nc Text "c" after=first').nodos, 'card')).toEqual(['first', 'a', 'b', 'c', 'second']);
  });
  it('mueve nodos, también a otro padre', () => {
    const { nodos } = cambia('first after=second\ntitle in=empty\nsave before=visits');
    expect(hijos(nodos, 'card')).toEqual(['second', 'first']);
    expect(hijos(nodos, 'empty')).toEqual(['title']);
    expect(hijos(nodos, 'root')).toEqual(['save', 'visits', 'tasks', 'card', 'empty', 'form']);
  });
  it('la referencia puede venir más abajo, y puede ser un nodo que se borra', () => {
    const { nodos, borrados } = cambia('b Text "b" after=a\na Text "a" after=title\n-card\nnuevo Text "n" after=card');
    expect(hijos(nodos, 'root')!.slice(0, 3)).toEqual(['title', 'a', 'b']);
    expect(hijos(nodos, 'root')).toContain('nuevo');
    expect(borrados.sort()).toEqual(['card', 'first', 'second']);
  });
  it('salva lo que se saca de un nodo que se borra', () => {
    const { nodos, borrados } = cambia('-card\nfirst after=title');
    expect(hijos(nodos, 'root')!.slice(0, 2)).toEqual(['title', 'first']);
    expect(borrados.sort()).toEqual(['card', 'second']);
  });
  it('un nodo nuevo con sangría cuelga del de arriba', () => {
    const { nodos } = cambia('extra Card "Extra" after=card\n  e1 Text "uno"\n  e2 Stack\n    e3 Text "tres"');
    expect(hijos(nodos, 'extra')).toEqual(['e1', 'e2']);
    expect(hijos(nodos, 'e2')).toEqual(['e3']);
  });
  it('corrige in= sobre un componente sin hijos y los sitios de root', () => {
    const { nodos, avisos } = cambia('n Text "n" in=title\nfin Text "f" after=root\nini Text "i" before=root');
    expect(hijos(nodos, 'root')!.slice(0, 3)).toEqual(['ini', 'title', 'n']);
    expect(hijos(nodos, 'root')!.slice(-1)).toEqual(['fin']);
    expect(avisos).toHaveLength(3);
  });
  it('intercambiar dos nodos con dos líneas no es un error aunque la segunda sobre', () => {
    const { nodos, avisos } = cambia('second before=first\nfirst after=second');
    expect(hijos(nodos, 'card')).toEqual(['second', 'first']);
    expect(avisos).toEqual(['first: ya está detrás de second.']);
  });
  it('rechaza los sitios imposibles', () => {
    expect(errores('second after=first')![0][2]).toContain('mueve la otra pieza');
    expect(errores('card in=first')![0][2]).toContain('está dentro de card');
    expect(errores('card in=card')![0][2]).toContain('junto a sí mismo');
    expect(errores('first after=nada')![0][2]).toBe('nada no está en la pantalla.');
    expect(errores('suelto Text "x"\nsave variant=primary')).toEqual([[1, 'suelto', expect.stringContaining('no tiene sitio')]]);
    expect(errores('a Text "a" after=b\nb Text "b" after=a')).toHaveLength(2);
    expect(errores('-root\nsave variant=primary')![0][2]).toBe('root no se borra.');
  });
  it('las líneas enteras y las parciales se mezclan', () => {
    const { nodos, borrados } = cambia('card Card "Other" > second,x\nx Text "x"\nsave variant=primary\n-title, -empty');
    expect(nodos.get('card')).toMatchObject({ props: { title: 'Other' }, children: ['second', 'x'] });
    expect(nodos.get('card')!.props!.subtitle).toBeUndefined();
    expect(borrados.sort()).toEqual(['empty', 'first', 'title']);
  });
  it('un bloque sin líneas parciales se lee como en la 1.3', () => {
    for (const texto of ['card Card "Other"', '-card', 'root Stack > title,n\nn Text "n"', 'n Text "n"', 'title Text "a" > n\nn Text "n"']) {
      const [ahora, antes] = [undefined, '1.3' as const].map((compat) => applyChange(base(), texto, catalog, { compat }));
      if (antes.ok) expect(ahora).toEqual(antes);
      else expect(ahora.ok).toBe(false);
    }
  });
  it('con compat 1.3 no hay líneas parciales', () => {
    expect(applyChange(base(), 'save variant=primary', catalog, { compat: '1.3' }).ok).toBe(false);
  });
});

const bloque = (texto: string, attrs = ' view=panel') => '```pacai-ui-lang' + attrs + '\n' + texto + '\n```';
function sesion(...respuestas: string[]) {
  const conv = new PacaiConversation({ catalog, model: async () => respuestas.shift() ?? 'nada más' });
  conv.prepareUser('Show the clinic.');
  conv.receiveAssistant(bloque(PANTALLA));
  return conv;
}
const pantalla = (conv: PacaiConversation, vista = 'panel') => conv.screens.get(vista)!.nodes;

describe('deshacer', () => {
  it('vuelve paso a paso y sube la revisión', () => {
    const conv = sesion();
    const antes = pantalla(conv);
    conv.receiveAssistant(bloque('save variant=primary'));
    conv.receiveAssistant(bloque('-card\nn Text "n" after=title'));
    expect(conv.receiveAssistant(bloque('undo'))[0].data).toMatchObject({ op: 'patch', rev: 4, remove: ['n'] });
    expect(pantalla(conv)).toEqual({ ...antes, save: { ...antes.save, props: { label: 'Close day', variant: 'primary' } } });
    conv.receiveAssistant(bloque('undo'));
    expect(pantalla(conv)).toEqual(antes);
    const [vacio] = conv.receiveAssistant(bloque('undo'));
    expect(vacio).toMatchObject({ data: null, errors: ['No hay ningún cambio que deshacer en panel.'] });
    expect(conv.retryRequest).toBeNull();
    expect(pantalla(conv)).toEqual(antes);
  });
  it('deshace y cambia en el mismo bloque', () => {
    const conv = sesion();
    conv.receiveAssistant(bloque('save variant=primary'));
    conv.receiveAssistant(bloque('undo\ntitle "Other"'));
    expect(pantalla(conv)).toMatchObject({ save: { props: { variant: 'secondary' } }, title: { props: { text: 'Other' } } });
    conv.receiveAssistant(bloque('undo'));
    expect(pantalla(conv).title.props!.text).toBe('Clinic');
    expect(conv.screens.canUndo()).toBe(false);
  });
  it('un bloque detrás de undo en la misma respuesta es otro cambio', () => {
    const conv = sesion();
    conv.receiveAssistant(bloque('title "a"'));
    conv.receiveAssistant(bloque('undo') + '\n' + bloque('title "b"'));
    conv.receiveAssistant(bloque('undo'));
    expect(pantalla(conv).title.props!.text).toBe('Clinic');
  });
  it('varias líneas undo deshacen varios cambios', () => {
    const conv = sesion();
    for (const t of ['a', 'b', 'c']) conv.receiveAssistant(bloque(`title "${t}"`));
    conv.receiveAssistant(bloque('undo\nundo'));
    expect(pantalla(conv).title.props!.text).toBe('a');
  });
  it('los bloques de una respuesta y su corrección son un solo cambio', () => {
    const conv = sesion();
    conv.receiveAssistant(bloque('title "a"') + '\n' + bloque('save "b"') + '\n' + bloque('visits["C-99"] status="x"'));
    conv.receiveRetry(bloque('visits["C-11"] status="x"'));
    expect(filas(new Map(Object.entries(pantalla(conv))))[0].status).toBe('x');
    conv.receiveAssistant(bloque('undo'));
    expect(pantalla(conv)).toEqual(pantalla(sesion()));
  });
  it('una pantalla creada y cambiada en la misma respuesta no tiene nada que deshacer', () => {
    const conv = new PacaiConversation({ catalog, model: async () => '' });
    conv.receiveAssistant(bloque(PANTALLA) + '\n' + bloque('title "a"'));
    expect(pantalla(conv).title.props!.text).toBe('a');
    expect(conv.screens.canUndo()).toBe(false);
  });
  it('deshace una pantalla rehecha entera', () => {
    const conv = sesion();
    conv.receiveAssistant(bloque('root Stack\n  otro Text "Otra"'));
    expect(Object.keys(pantalla(conv))).toEqual(['root', 'otro']);
    conv.receiveAssistant(bloque('undo'));
    expect(pantalla(conv)).toEqual(pantalla(sesion()));
  });
  it('la app también deshace, y el historial se guarda', () => {
    const conv = sesion();
    for (const t of ['a', 'b']) conv.receiveAssistant(bloque(`title "${t}"`));
    conv.receiveAssistant(bloque('-card'));
    const json = JSON.parse(JSON.stringify(conv.toJSON()));
    expect(json.screens.views[0].history.map((h: { nodes: UINode[] }) => h.nodes.map((n) => n.id))).toEqual([['title'], ['title'], ['root', 'card', 'first', 'second']]);
    const otra = PacaiConversation.fromJSON(json, { catalog, model: async () => '' });
    expect(otra.screens.undo()).toMatchObject({ view: 'panel', rev: 5 });
    expect(otra.screens.undo('panel')).not.toBeNull();
    expect(pantalla(otra).title.props!.text).toBe('a');
    expect(otra.screens.undo()).not.toBeNull();
    expect(pantalla(otra)).toEqual(pantalla(sesion()));
    expect(otra.screens.undo()).toBeNull();
    expect(otra.screens.undo('nada')).toBeNull();
  });
  it('recuerda 20 cambios', () => {
    const conv = sesion();
    for (let k = 0; k < 30; k++) conv.receiveAssistant(bloque(`title "t${k}"`));
    let n = 0;
    while (conv.screens.undo()) n++;
    expect(n).toBe(20);
    expect(pantalla(conv).title.props!.text).toBe('t9');
  });
  it('con compat 1.3 no hay historial', () => {
    const screens = new Screens(catalog, { compat: '1.3' });
    screens.apply({ lang: true, view: 'p' }, PANTALLA.split('\n'));
    screens.apply({ lang: true, view: 'p' }, ['-card']);
    expect(screens.canUndo()).toBe(false);
    expect(screens.toJSON().views[0]).not.toHaveProperty('history');
  });
});

describe('corrección', () => {
  it('pide sólo las líneas que fallan y aplica todo junto', async () => {
    const conv = sesion();
    conv.receiveAssistant(bloque('save variant=primary\nvisits["C-99"] status="Done"\nn Text "n" in=card'));
    expect(conv.screens.rev('panel')).toBe(1);
    expect(conv.retryRequest).toContain('- visits["C-99"] status="Done"\n  visits["C-99"]: no hay ninguna fila así');
    expect(conv.retryRequest).not.toContain('variant=primary');
    const [r] = conv.receiveRetry(bloque('visits["C-12"] status="Done"'));
    expect(r).toMatchObject({ errors: [], data: { rev: 2, op: 'patch' } });
    expect(pantalla(conv)).toMatchObject({ save: { props: { variant: 'primary' } }, card: { children: ['first', 'second', 'n'] } });
  });
  it('a un nodo sin sitio le basta con que llegue el sitio', () => {
    const conv = sesion();
    conv.receiveAssistant(bloque('n Text "n"\nsave variant=primary'));
    conv.receiveRetry(bloque('n after=first'));
    expect(pantalla(conv).card.children).toEqual(['first', 'n', 'second']);
  });
  it('corrige con líneas parciales un bloque de líneas enteras', () => {
    const conv = sesion();
    conv.receiveAssistant(bloque('n Text "n"'));
    expect(conv.retryRequest).toContain('after=, before= o in=');
    conv.receiveRetry(bloque('n Text "n" in=card'));
    expect(pantalla(conv).card.children).toEqual(['first', 'second', 'n']);
  });
  it('no repite las líneas buenas si la corrección las trae otra vez', () => {
    const conv = sesion();
    conv.receiveAssistant(bloque('tasks[+] title="New"\nvisits["C-99"] remove'));
    conv.receiveRetry(bloque('tasks[+] title="New"\nvisits["C-13"] remove'));
    expect(pantalla(conv).tasks.props!.items).toHaveLength(3);
    expect(pantalla(conv).visits.props!.rows).toHaveLength(2);
  });
  it('en la corrección, un nodo que ya está en su sitio deja un aviso', () => {
    const conv = sesion();
    conv.receiveAssistant(bloque('second after=first'));
    expect(conv.receiveRetry(bloque('second after=first'))[0]).toMatchObject({ errors: [], repairs: ['second: ya está detrás de first.'] });
  });
  it('una corrección que no arregla nada deja la pantalla como estaba', () => {
    for (const texto of ['No puedo.', bloque('visits["C-98"] remove'), bloque('visits["C-11"] remove')]) {
      const conv = sesion();
      conv.receiveAssistant(bloque('save variant=primary\nvisits["C-99"] remove\nvisits["C-97"] remove'));
      expect(conv.receiveRetry(texto)[0].data).toBeNull();
      expect(pantalla(conv)).toEqual(pantalla(sesion()));
    }
  });
});

describe('pantalla rehecha entera', () => {
  it('vale si el lector arregla lo que no se leía', () => {
    const conv = sesion();
    const [r] = conv.receiveAssistant(bloque('root Stack\n  nuevo "Sin componente"\n  save Button "S"'));
    expect(r).toMatchObject({ data: { op: 'replace', rev: 2 }, errors: [], repairs: [expect.stringContaining('sin componente')] });
    conv.receiveAssistant(bloque('undo'));
    expect(pantalla(conv)).toEqual(pantalla(sesion()));
  });
});

describe('vista y valla', () => {
  it('sin view= usa los ids, y undo la última vista que cambió', () => {
    const conv = sesion();
    conv.receiveAssistant(bloque('root Stack\n  otra Text "Otra"', ' view=second'));
    expect(conv.receiveAssistant(bloque('visits["C-11"] status="x"', ''))[0].data).toMatchObject({ view: 'panel' });
    expect(conv.receiveAssistant(bloque('otra "y"', ''))[0].data).toMatchObject({ view: 'second' });
    expect(conv.receiveAssistant(bloque('undo', ''))[0].data).toMatchObject({ view: 'second' });
    expect(conv.receiveAssistant(bloque('root gap=large', ''))[0].data).toMatchObject({ view: 'second' });
  });
  it('lee un cambio sin valla, sin enseñarlo como texto', async () => {
    for (const texto of ['visits["C-12"] status="Done"', '-card', 'save "x"\nn Text "n" in=card', 'undo']) {
      const conv = sesion(texto);
      conv.receiveAssistant(bloque('title "Antes"'));
      const eventos: ConversationEvent[] = [];
      const modelo = new PacaiConversation({ catalog, model: async function* () { for (const c of texto) yield c; } });
      modelo.screens = conv.screens;
      const r = await modelo.say('Change it.', { onEvent: (e) => eventos.push(e) });
      expect(r.applied[0].data, texto).toMatchObject({ view: 'panel', rev: 3 });
      expect(r.applied[0].repairs[0]).toContain('sin valla');
      expect(eventos.filter((e) => e.type === 'text')).toEqual([]);
    }
  });
  it.each(['title is the main heading.', '- card\n- save', 'save "x"\nDone!', 'The card is gone.', 'card', 'undoing that is easy', 'undo\nListo.'])(
    'deja como texto %j', async (texto) => {
      const conv = sesion(texto);
      let dicho = '';
      const modelo = new PacaiConversation({ catalog, model: async function* () { for (const c of texto) yield c; } });
      modelo.screens = conv.screens;
      const r = await modelo.say('Hi', { onEvent: (e) => { if (e.type === 'text') dicho += e.delta; } });
      expect(r.applied).toEqual([]);
      expect(dicho).toBe(texto);
      expect(conv.screens.rev('panel')).toBe(1);
    });
});

describe('instrucciones', () => {
  const contextos = (conv: PacaiConversation) => conv.messages.filter((m) => m.content.startsWith('Current screen'));
  it('van enteras una vez y después basta un recordatorio', () => {
    const conv = sesion();
    conv.prepareUser('Change it.');
    conv.receiveAssistant(bloque('save variant=primary'));
    conv.prepareUser('Again.');
    conv.receiveAssistant(bloque('undo'));
    conv.prepareUser('And again.');
    const [uno, dos, tres] = contextos(conv).map((m) => m.content);
    expect(uno).toContain('- Undo the last change');
    for (const otro of [dos, tres]) {
      expect(otro).toContain('as explained before');
      expect(otro).not.toContain('- Undo the last change');
    }
    conv.messages = conv.messages.filter((m) => m.content !== uno);
    conv.receiveAssistant(bloque('title "x"'));
    conv.prepareUser('More.');
    expect(contextos(conv).pop()!.content).toContain('- Undo the last change');
  });
  it('un usuario que cita la explicación no la sustituye', () => {
    const conv = sesion();
    conv.prepareUser('How to change it: the same ```pacai-ui-lang view=panel');
    expect(contextos(conv)[0].content).toContain('- Undo the last change');
  });
  it('screenContext da la explicación entera salvo que se pida la corta', () => {
    expect(screenContext('p', 1, 'root Stack')).toContain('- Move: id after=id');
    expect(screenContext('p', 1, 'root Stack', '1.1')).toContain('```pacai-ui-lang-1.1 view=p block');
    expect(screenContext('p', 1, 'root Stack', '1.0', '1.4', { brief: true }).length).toBeLessThan(500);
    expect(screenContext('p', 1, 'root Stack', '1.0', '1.3')).toContain('How to write a change to it');
  });
});
