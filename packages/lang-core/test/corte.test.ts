import { describe, expect, it } from 'vitest';
import { PacaiConversation, PacaiStream, Screens, StreamParser, createCatalog, parseMessage } from '../src/index.ts';
import type { ConversationEvent } from '../src/index.ts';

const CORTADO = 'La respuesta se cortó antes de cerrar el bloque: puede faltar parte de la pantalla.';
const catalog = createCatalog({ components: { Field: { description: 'Un campo.', props: { type: 'object', additionalProperties: false,
  required: ['label'], properties: { label: { type: 'string' }, format: { type: 'string', enum: ['email', 'phone'] },
    limit: { type: 'number', maximum: 10 }, tone: { type: 'string', enum: ['info', 'danger'] } } } } } });
const V = '```pacai-ui-lang view=v\n';
const CUERPO = 'root Stack\n  caja Card "Caja"\n    saldo Text "Saldo: 120"\n    nota Text "Al día"\n  ver Button "Ver" variant=primary @press={"send":"ver"}';
const ENTERA = V + CUERPO + '\n```';

async function turno(respuestas: string[], antes?: string, opciones: object = {}) {
  let n = 0;
  const pedido: string[] = [];
  const eventos: ConversationEvent[] = [];
  const conv = new PacaiConversation({ catalog, ...opciones, model: async (mensajes) => {
    pedido.push(mensajes[mensajes.length - 1].content);
    return respuestas[n++];
  } });
  if (antes) conv.receiveAssistant(antes);
  const r = await conv.say('Hola', { onEvent: (e) => eventos.push(e) });
  return { conv, r, eventos, peticion: pedido[1], llamadas: n, nodos: conv.screens.get('v')?.nodes };
}
const esperada = () => {
  const s = new PacaiConversation({ catalog, model: async () => '' });
  s.receiveAssistant(ENTERA);
  return s.screens.get('v')!.nodes;
};

describe('una respuesta que llega cortada', () => {
  it('entre dos líneas: avisa, pide lo que falta y completa la pantalla', async () => {
    const corte = ENTERA.slice(0, ENTERA.indexOf('    nota'));
    const { r, nodos, peticion, eventos, llamadas } = await turno([corte, V + CUERPO.slice(CUERPO.indexOf('    saldo')) + '\n```']);
    expect(llamadas).toBe(2);
    expect(r.applied[0]).toMatchObject({ view: 'v', errors: [CORTADO] });
    expect(r.retry!.applied[0]).toMatchObject({ view: 'v', errors: [] });
    expect(nodos).toEqual(esperada());
    expect(peticion).toContain('Use ```pacai-ui-lang view=v\nYour last answer was cut off');
    expect(peticion.endsWith('The last line was:\n    saldo Text "Saldo: 120"')).toBe(true);
    expect(eventos.filter((e) => e.type !== 'text' && !(e.type === 'screen' && e.partial)).map((e) => e.type)).toEqual(['screen', 'retry', 'screen', 'done']);
  });

  it('en cualquier punto se completa igual, siga donde siga o vuelva a escribirla entera', async () => {
    for (let k = CUERPO.indexOf('caja') + 4; k < CUERPO.length; k++) {
      const trozo = CUERPO.slice(0, k);
      const linea = (trozo.endsWith('\n') ? trozo.slice(0, -1) : trozo).lastIndexOf('\n') + 1;
      for (const resto of [CUERPO.slice(linea), CUERPO]) {
        const { nodos, llamadas } = await turno([V + trozo, V + resto + '\n```']);
        expect([k, llamadas, nodos]).toEqual([k, 2, esperada()]);
      }
    }
  });

  it('lo que sigue al margen se vuelve a meter donde estaba la última línea', async () => {
    const corte = V + 'root Stack\n  caja Card "Caja"\n    saldo Text "Sal';
    const { nodos } = await turno([corte, V + 'saldo Text "Saldo: 120"\nnota Text "Al día"\n```']);
    expect(nodos!.caja.children).toEqual(['saldo', 'nota']);
  });

  it('una pantalla completa a la que sólo le falta la valla queda igual y sin errores', async () => {
    const { r, nodos, eventos } = await turno([V + CUERPO, V + CUERPO.slice(CUERPO.indexOf('  ver')) + '\n```']);
    expect(nodos).toEqual(esperada());
    expect(r.retry!.applied[0]).toMatchObject({ errors: [], data: { op: 'patch', nodes: [] } });
    expect(eventos.some((e) => e.type === 'rejected')).toBe(false);
  });

  it('si la corrección no sirve o también se corta, queda lo que ya se veía y el aviso', async () => {
    const corte = ENTERA.slice(0, ENTERA.indexOf('    nota'));
    for (const mala of ['No puedo.', V + '```', V + 'root Stack\n  otra Text "X"\n```']) {
      const { r, nodos } = await turno([corte, mala]);
      expect(Object.keys(nodos!)).toEqual(['root', 'caja', 'saldo']);
      expect([...r.applied[0].errors, ...r.retry!.applied[0].errors]).toContain(CORTADO);
    }
    const { r, nodos } = await turno([corte, V + '    saldo Text "Saldo: 120"\n    nota Text "Al día"\n  ver Butt']);
    expect(Object.keys(nodos!)).toEqual(['root', 'caja', 'saldo', 'nota']);
    expect(r.retry!.applied[0].errors).toContain(CORTADO);
  });

  it('con una línea anterior que no vale pide el bloque entero', async () => {
    const { peticion, nodos } = await turno([V + 'root Stack\n  a Nada "x"\n  caja Card "Caja"\n    saldo Te', ENTERA]);
    expect(peticion).toContain('Write the whole block again');
    expect(peticion).toContain('Nada no está en el catálogo');
    expect(nodos).toEqual(esperada());
  });

  it('un cambio a medias no se aplica hasta tenerlo entero', async () => {
    // La lista de root se cortó: aplicarla borraría `ver`.
    const { r, nodos, conv } = await turno([V + 'saldo "Saldo: 90"\nroot Stack > caja', V + 'root Stack > caja,ver,fin\nfin Text "Fin"\n```'], ENTERA);
    expect(r.applied[0]).toMatchObject({ data: null, errors: [CORTADO] });
    expect(nodos!.root.children).toEqual(['caja', 'ver', 'fin']);
    expect(nodos!.saldo.props).toEqual({ text: 'Saldo: 90' });
    conv.screens.undo('v');
    expect(conv.screens.get('v')!.nodes).toEqual(esperada());
  });

  it('un cambio cortado cuya corrección falla deja la pantalla como estaba', async () => {
    const { nodos } = await turno([V + 'root Stack > caja', 'Perdón.'], ENTERA);
    expect(nodos!.root.children).toContain('ver');
  });

  it('una pantalla entera sobre otra no la sustituye mientras esté cortada', async () => {
    const otra = V + 'root Stack\n  x Text "X"\n  y Te';
    expect((await turno([otra, 'Perdón.'], ENTERA)).nodos).toEqual(esperada());
    expect(Object.keys((await turno([otra, V + '  y Text "Y"\n```'], ENTERA)).nodos!)).toEqual(['root', 'x', 'y']);
  });

  it('no es un corte: texto detrás de la pantalla, o una valla mal escrita', async () => {
    for (const fin of ['\nListo, aquí tienes la pantalla.', '\n-```']) {
      const { r } = await turno([V + CUERPO + fin]);
      expect(JSON.stringify(r)).not.toContain(CORTADO);
    }
  });

  it('retry: false avisa sin pedir nada; compat 1.4 sigue igual', async () => {
    const corte = ENTERA.slice(0, ENTERA.indexOf('    nota'));
    const sin = await turno([corte], undefined, { retry: false });
    expect([sin.llamadas, sin.r.applied[0].errors]).toEqual([1, [CORTADO]]);
    const vieja = await turno([corte], undefined, { compat: '1.4' });
    expect([vieja.llamadas, vieja.r.applied[0].errors]).toEqual([1, []]);
  });

  it('PacaiStream, StreamParser y parseMessage también avisan', () => {
    const corte = ENTERA.slice(0, ENTERA.indexOf('    nota'));
    const s = new PacaiStream(catalog, { fenced: true });
    for (const c of corte) s.push(c);
    expect(s.close().diagnostics).toEqual([{ line: null, id: null, message: CORTADO }]);
    expect(s.retryRequest()).toContain('cut off');
    s.retry(CUERPO.slice(CUERPO.indexOf('    saldo')));
    expect(s.snapshot.nodeMap).toEqual(esperada());
    const entero = new PacaiStream(catalog, { fenced: true });
    entero.push(ENTERA);
    expect(entero.close().diagnostics).toEqual([]);
    const p = new StreamParser(catalog);
    p.push(CUERPO.slice(0, 40));
    expect(p.close().diagnostics.some((d) => d.message === CORTADO)).toBe(false);
    expect(parseMessage(corte, new Screens(catalog))[0]).toMatchObject({ type: 'ui', errors: [CORTADO] });
    expect(parseMessage(ENTERA, new Screens(catalog))[0]).toMatchObject({ type: 'ui', errors: [] });
  });
});

describe('piezas fuera de su sitio', () => {
  const plana = (lineas: string) => V + lineas + '\n```';

  it('quitar de la lista un hijo que no existe arregla la pantalla, sin rechazo', async () => {
    const { r, nodos, eventos } = await turno([plana('root Stack > a,falta\na Text "A"'), plana('root Stack > a')]);
    expect(r.retry!.applied[0]).toMatchObject({ errors: [], data: { op: 'patch', nodes: [] } });
    expect(eventos.some((e) => e.type === 'rejected')).toBe(false);
    expect(nodos!.root.children).toEqual(['a']);
  });

  it('cambiarlo por otro nuevo también vale', async () => {
    const { r, nodos } = await turno([plana('root Stack > falta,a\na Text "A"'), plana('root Stack > b,a\nb Text "B"')]);
    expect(r.retry!.applied[0].errors).toEqual([]);
    expect(nodos!.root.children).toEqual(['b', 'a']);
  });

  it('una pieza suelta se pide y se coloca', async () => {
    const { nodos, peticion, r } = await turno([plana('root Stack > a\na Text "A"\nz Card "Z" > y\ny Text "Y"'), plana('root Stack > a,z')]);
    expect(peticion).toContain('- z is not in any > list');
    expect(peticion).not.toContain('- y ');
    expect(r.retry!.applied[0].errors).toEqual([]);
    expect(Object.keys(nodos!)).toEqual(['root', 'a', 'z', 'y']);
  });

  it('una pieza en dos sitios: se pide la lista que sobra', async () => {
    const { nodos, peticion, r } = await turno([plana('root Stack > a\na Card "A" > b\nb Card "B" > a'), plana('b Card "B"')]);
    expect(peticion).toContain('write the line of b without a');
    expect(r.retry!.applied[0].errors).toEqual([]);
    expect(nodos!.b.children ?? []).toEqual([]);
  });

  it('la corrección no puede soltar piezas que ya se ven ni cambiar otras props', async () => {
    const { nodos } = await turno([plana('root Stack gap=small > a,c,falta\na Text "A"\nc Text "C"'), plana('root Stack gap=large > a')]);
    expect(nodos!.root).toMatchObject({ props: { gap: 'small' }, children: ['a', 'c'] });
  });
});

describe('un valor que no vale en un componente propio', () => {
  const pantalla = (props: string) => V + `root Stack\n  correo Field "Correo" ${props}\n` + '```';
  const propio = (props: string) => pantalla(props).replace('"Correo"', 'label="Correo"');

  it('se dibuja sin él y se pide', async () => {
    const { r, nodos, peticion, llamadas } = await turno([propio('format=correo'), propio('format=email').replace('root Stack\n  ', '')]);
    expect(llamadas).toBe(2);
    expect(r.applied[0]).toMatchObject({ errors: [] });
    expect(peticion).toContain("- Line 2, correo: format=\"correo\": 'correo' is not one of ['email', 'phone']");
    expect(nodos!.correo.props).toEqual({ label: 'Correo', format: 'email' });
  });

  it('si la corrección no sirve o falla la red, la pieza se queda', async () => {
    for (const mala of ['No.', propio('format=otro'), V + 'correo Text "X"\n```']) {
      const { nodos, r } = await turno([propio('format=correo'), mala]);
      expect(nodos!.correo).toMatchObject({ component: 'Field', props: { label: 'Correo' } });
      expect(r.applied[0].repairs.join()).toContain('se quita');
    }
  });

  it('lo que es sólo aspecto, o una prop que no existe, no gasta otra llamada', async () => {
    expect((await turno([propio('tone=rojo')])).llamadas).toBe(1);
    expect((await turno([propio('color=azul')])).llamadas).toBe(1);
    expect((await turno([V + 'root Stack\n  a Button "A" variant=enorme\n```'])).llamadas).toBe(1);
  });
});
