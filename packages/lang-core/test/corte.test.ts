import { describe, expect, it } from 'vitest';
import { PacaiConversation, PacaiStream, Screens, StreamParser, createCatalog, parseMessage } from '../src/index.ts';
import type { ConversationEvent } from '../src/index.ts';

const CUT = 'La respuesta se cortó antes de cerrar el bloque: puede faltar parte de la pantalla.';
const catalog = createCatalog({ components: { Field: { description: 'Un campo.', props: { type: 'object', additionalProperties: false,
  required: ['label'], properties: { label: { type: 'string' }, format: { type: 'string', enum: ['email', 'phone'] },
    limit: { type: 'number', maximum: 10 }, tone: { type: 'string', enum: ['info', 'danger'] } } } } } });
const V = '```pacai-ui-lang view=v\n';
const BODY = 'root Stack\n  caja Card "Caja"\n    saldo Text "Saldo: 120"\n    nota Text "Al día"\n  ver Button "Ver" variant=primary @press={"send":"ver"}';
const WHOLE = V + BODY + '\n```';

async function turn(replies: string[], before?: string, options: object = {}) {
  let n = 0;
  const requested: string[] = [];
  const events: ConversationEvent[] = [];
  const conv = new PacaiConversation({ catalog, ...options, model: async (messages) => {
    requested.push(messages[messages.length - 1].content);
    return replies[n++];
  } });
  if (before) conv.receiveAssistant(before);
  const r = await conv.say('Hola', { onEvent: (e) => events.push(e) });
  return { conv, r, eventos: events, peticion: requested[1], calls: n, nodos: conv.screens.get('v')?.nodes };
}
const expected = () => {
  const s = new PacaiConversation({ catalog, model: async () => '' });
  s.receiveAssistant(WHOLE);
  return s.screens.get('v')!.nodes;
};

describe('una respuesta que llega cortada', () => {
  it('entre dos líneas: avisa, pide lo que falta y completa la pantalla', async () => {
    const cut = WHOLE.slice(0, WHOLE.indexOf('    nota'));
    const { r, nodos: nodes, peticion: request, eventos: events, calls: llamadas } = await turn([cut, V + BODY.slice(BODY.indexOf('    saldo')) + '\n```']);
    expect(llamadas).toBe(2);
    expect(r.applied[0]).toMatchObject({ view: 'v', errors: [CUT] });
    expect(r.retry!.applied[0]).toMatchObject({ view: 'v', errors: [] });
    expect(nodes).toEqual(expected());
    expect(request).toContain('Use ```pacai-ui-lang view=v\nYour last answer was cut off');
    expect(request.endsWith('The last line was:\n    saldo Text "Saldo: 120"')).toBe(true);
    expect(events.filter((e) => e.type !== 'text' && !(e.type === 'screen' && e.partial)).map((e) => e.type)).toEqual(['screen', 'retry', 'screen', 'done']);
  });

  it('en cualquier punto se completa igual, siga donde siga o vuelva a escribirla entera', async () => {
    for (let k = BODY.indexOf('caja') + 4; k < BODY.length; k++) {
      const chunk = BODY.slice(0, k);
      const line = (chunk.endsWith('\n') ? chunk.slice(0, -1) : chunk).lastIndexOf('\n') + 1;
      for (const rest of [BODY.slice(line), BODY]) {
        const { nodos: nodes, calls: llamadas } = await turn([V + chunk, V + rest + '\n```']);
        expect([k, llamadas, nodes]).toEqual([k, 2, expected()]);
      }
    }
  });

  it('lo que sigue al margen se vuelve a meter donde estaba la última línea', async () => {
    const cut = V + 'root Stack\n  caja Card "Caja"\n    saldo Text "Sal';
    const { nodos: nodes } = await turn([cut, V + 'saldo Text "Saldo: 120"\nnota Text "Al día"\n```']);
    expect(nodes!.caja.children).toEqual(['saldo', 'nota']);
  });

  it('una pantalla completa a la que sólo le falta la valla queda igual y sin errores', async () => {
    const { r, nodos: nodes, eventos: events } = await turn([V + BODY, V + BODY.slice(BODY.indexOf('  ver')) + '\n```']);
    expect(nodes).toEqual(expected());
    expect(r.retry!.applied[0]).toMatchObject({ errors: [], data: { op: 'patch', nodes: [] } });
    expect(events.some((e) => e.type === 'rejected')).toBe(false);
  });

  it('si la corrección no sirve o también se corta, queda lo que ya se veía y el aviso', async () => {
    const cut = WHOLE.slice(0, WHOLE.indexOf('    nota'));
    for (const mala of ['No puedo.', V + '```', V + 'root Stack\n  otra Text "X"\n```']) {
      const { r, nodos: nodes } = await turn([cut, mala]);
      expect(Object.keys(nodes!)).toEqual(['root', 'caja', 'saldo']);
      expect([...r.applied[0].errors, ...r.retry!.applied[0].errors]).toContain(CUT);
    }
    const { r, nodos: nodes } = await turn([cut, V + '    saldo Text "Saldo: 120"\n    nota Text "Al día"\n  ver Butt']);
    expect(Object.keys(nodes!)).toEqual(['root', 'caja', 'saldo', 'nota']);
    expect(r.retry!.applied[0].errors).toContain(CUT);
  });

  it('con una línea anterior que no vale pide el bloque entero', async () => {
    const { peticion: request, nodos: nodes } = await turn([V + 'root Stack\n  a Nada "x"\n  caja Card "Caja"\n    saldo Te', WHOLE]);
    expect(request).toContain('Write the whole block again');
    expect(request).toContain('Nada no está en el catálogo');
    expect(nodes).toEqual(expected());
  });

  it('un cambio a medias no se aplica hasta tenerlo entero', async () => {
    // La lista de root se cortó: aplicarla borraría `ver`.
    const { r, nodos: nodes, conv } = await turn([V + 'saldo "Saldo: 90"\nroot Stack > caja', V + 'root Stack > caja,ver,fin\nfin Text "Fin"\n```'], WHOLE);
    expect(r.applied[0]).toMatchObject({ data: null, errors: [CUT] });
    expect(nodes!.root.children).toEqual(['caja', 'ver', 'fin']);
    expect(nodes!.saldo.props).toEqual({ text: 'Saldo: 90' });
    conv.screens.undo('v');
    expect(conv.screens.get('v')!.nodes).toEqual(expected());
  });

  it('un cambio cortado cuya corrección falla deja la pantalla como estaba', async () => {
    const { nodos: nodes } = await turn([V + 'root Stack > caja', 'Perdón.'], WHOLE);
    expect(nodes!.root.children).toContain('ver');
  });

  it('una pantalla entera sobre otra no la sustituye mientras esté cortada', async () => {
    const other = V + 'root Stack\n  x Text "X"\n  y Te';
    expect((await turn([other, 'Perdón.'], WHOLE)).nodos).toEqual(expected());
    expect(Object.keys((await turn([other, V + '  y Text "Y"\n```'], WHOLE)).nodos!)).toEqual(['root', 'x', 'y']);
  });

  it('no es un corte: texto detrás de la pantalla, o una valla mal escrita', async () => {
    for (const end of ['\nListo, aquí tienes la pantalla.', '\n-```']) {
      const { r } = await turn([V + BODY + end]);
      expect(JSON.stringify(r)).not.toContain(CUT);
    }
  });

  it('retry: false avisa sin pedir nada; compat 1.4 sigue igual', async () => {
    const cut = WHOLE.slice(0, WHOLE.indexOf('    nota'));
    const without = await turn([cut], undefined, { retry: false });
    expect([without.calls, without.r.applied[0].errors]).toEqual([1, [CUT]]);
    const old = await turn([cut], undefined, { compat: '1.4' });
    expect([old.calls, old.r.applied[0].errors]).toEqual([1, []]);
  });

  it('PacaiStream, StreamParser y parseMessage también avisan', () => {
    const cut = WHOLE.slice(0, WHOLE.indexOf('    nota'));
    const s = new PacaiStream(catalog, { fenced: true });
    for (const c of cut) s.push(c);
    expect(s.close().diagnostics).toEqual([{ line: null, id: null, message: CUT }]);
    expect(s.retryRequest()).toContain('cut off');
    s.retry(BODY.slice(BODY.indexOf('    saldo')));
    expect(s.snapshot.nodeMap).toEqual(expected());
    const whole = new PacaiStream(catalog, { fenced: true });
    whole.push(WHOLE);
    expect(whole.close().diagnostics).toEqual([]);
    const p = new StreamParser(catalog);
    p.push(BODY.slice(0, 40));
    expect(p.close().diagnostics.some((d) => d.message === CUT)).toBe(false);
    expect(parseMessage(cut, new Screens(catalog))[0]).toMatchObject({ type: 'ui', errors: [CUT] });
    expect(parseMessage(WHOLE, new Screens(catalog))[0]).toMatchObject({ type: 'ui', errors: [] });
  });
});

describe('piezas fuera de su sitio', () => {
  const flat = (lines: string) => V + lines + '\n```';

  it('quitar de la lista un hijo que no existe arregla la pantalla, sin rechazo', async () => {
    const { r, nodos: nodes, eventos: events } = await turn([flat('root Stack > a,falta\na Text "A"'), flat('root Stack > a')]);
    expect(r.retry!.applied[0]).toMatchObject({ errors: [], data: { op: 'patch', nodes: [] } });
    expect(events.some((e) => e.type === 'rejected')).toBe(false);
    expect(nodes!.root.children).toEqual(['a']);
  });

  it('cambiarlo por otro nuevo también vale', async () => {
    const { r, nodos: nodes } = await turn([flat('root Stack > falta,a\na Text "A"'), flat('root Stack > b,a\nb Text "B"')]);
    expect(r.retry!.applied[0].errors).toEqual([]);
    expect(nodes!.root.children).toEqual(['b', 'a']);
  });

  it('una pieza suelta se pide y se coloca', async () => {
    const { nodos: nodes, peticion: request, r } = await turn([flat('root Stack > a\na Text "A"\nz Card "Z" > y\ny Text "Y"'), flat('root Stack > a,z')]);
    expect(request).toContain('- z is not in any > list');
    expect(request).not.toContain('- y ');
    expect(r.retry!.applied[0].errors).toEqual([]);
    expect(Object.keys(nodes!)).toEqual(['root', 'a', 'z', 'y']);
  });

  it('una pieza en dos sitios: se pide la lista que sobra', async () => {
    const { nodos: nodes, peticion: request, r } = await turn([flat('root Stack > a\na Card "A" > b\nb Card "B" > a'), flat('b Card "B"')]);
    expect(request).toContain('write the line of b without a');
    expect(r.retry!.applied[0].errors).toEqual([]);
    expect(nodes!.b.children ?? []).toEqual([]);
  });

  it('la corrección no puede soltar piezas que ya se ven ni cambiar otras props', async () => {
    const { nodos: nodes } = await turn([flat('root Stack gap=small > a,c,falta\na Text "A"\nc Text "C"'), flat('root Stack gap=large > a')]);
    expect(nodes!.root).toMatchObject({ props: { gap: 'small' }, children: ['a', 'c'] });
  });
});

describe('un valor que no vale en un componente propio', () => {
  const screen = (props: string) => V + `root Stack\n  correo Field "Correo" ${props}\n` + '```';
  const custom = (props: string) => screen(props).replace('"Correo"', 'label="Correo"');

  it('se dibuja sin él y se pide', async () => {
    const { r, nodos: nodes, peticion: request, calls: llamadas } = await turn([custom('format=correo'), custom('format=email').replace('root Stack\n  ', '')]);
    expect(llamadas).toBe(2);
    expect(r.applied[0]).toMatchObject({ errors: [] });
    expect(request).toContain("- Line 2, correo: format=\"correo\": 'correo' is not one of ['email', 'phone']");
    expect(nodes!.correo.props).toEqual({ label: 'Correo', format: 'email' });
  });

  it('si la corrección no sirve o falla la red, la pieza se queda', async () => {
    for (const mala of ['No.', custom('format=otro'), V + 'correo Text "X"\n```']) {
      const { nodos: nodes, r } = await turn([custom('format=correo'), mala]);
      expect(nodes!.correo).toMatchObject({ component: 'Field', props: { label: 'Correo' } });
      expect(r.applied[0].repairs.join()).toContain('se quita');
    }
  });

  it('lo que es sólo aspecto, o una prop que no existe, no gasta otra llamada', async () => {
    expect((await turn([custom('tone=rojo')])).calls).toBe(1);
    expect((await turn([custom('color=azul')])).calls).toBe(1);
    expect((await turn([V + 'root Stack\n  a Button "A" variant=enorme\n```'])).calls).toBe(1);
  });
});
