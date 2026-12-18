// `if` con is, not, gt, lt, gte y lte; en el nodo, `si` con es, no, mayor, menor, desde y hasta (spec/ui-lang-1.5.md, «Condiciones»).
import { describe, expect, it } from 'vitest';
import { PacaiConversation, Screens, applyChange, createCatalog, initialState, isVisible, parse, screenLines, systemPrompt, toLang } from '../src/index.ts';
import type { Json, ReaderCompatibility, UINode } from '../src/index.ts';
import schema from '../src/lang/pacai-ui-1.schema.json' with { type: 'json' };
import { Validator } from '../src/lang/schema.ts';
import { Flow } from '../src/lang/ui-lang.ts';

const catalog = createCatalog({ components: {
  Barra: { positional: 'label', props: { type: 'object', properties: { label: { type: 'string' } }, additionalProperties: false } },
  Suelta: { positional: 'label', props: { type: 'object', properties: { label: { type: 'string' } }, additionalProperties: true } },
  Suya: { positional: 'label', props: { type: 'object', properties: { label: { type: 'string' }, si: { type: 'object' } }, additionalProperties: false } },
} });
const CAMPOS = `root Stack
  mes Select "Mes" name=mes options=[{"value":"ene","label":"Enero"},{"value":"feb","label":"Febrero"}]
  plazo Select "Plazo" name=plazo options=[{"value":"","label":"Todos"},{"value":"12","label":"12 meses"},{"value":"24","label":"24 meses"}]
  monto Input "Monto" name=monto kind=number
  dia Input "Día" name=dia kind=date
  nota Input "Nota" name=nota
`;
const lee = (line: string, compat?: ReaderCompatibility) => parse(`${CAMPOS}  ${line}\n`, catalog, { compat });
const withIf = (si: unknown, piece = 'p Text "x"') => lee(`${piece} si=${JSON.stringify(si)}`);
const published = new Validator({ ...schema, $ref: '#/$defs/si' });
const siDe = (nodes: Iterable<UINode>, id = 'p') => [...nodes].find((n) => n.id === id)?.props?.si;
const ve = (si: Json, value?: Json) => isVisible({ id: 'p', component: 'Text', props: { si } }, value === undefined ? {} : { k: value });

describe('isVisible', () => {
  it.each<[Json, Json[], Json[]]>([
    [{ $: 'k', es: 'feb' }, ['feb'], ['ene', '', null, 3]],
    [{ $: 'k', no: 'feb' }, ['ene', '', null, 3, ['feb']], ['feb']],
    [{ $: 'k', es: 12 }, [12, '12', ' 12.0 '], [13, '', null, 'doce', [12]]],
    [{ $: 'k', no: 12 }, [13, '6', '', null, 'doce'], [12, '12', '12.0']],
    [{ $: 'k', no: '2026-01-01' }, ['2026-01-02', '', null], ['2026-01-01']],
    [{ $: 'k', mayor: 10 }, [10.01, '11', ' 11 ', 1e3], [10, '10', 9, '', '  ', null, 'x', true, [11], '0x20', 'Infinity', '1,234']],
    [{ $: 'k', menor: 10 }, [9.99, '-3', 0, '0'], [10, 11, '', ' ', null, 'x', false, []]],
    [{ $: 'k', desde: 500, hasta: 1000 }, [500, '500.0', 750.5, 1000], [499.99, 1000.01, '']],
    [{ $: 'k', mayor: -2.5, menor: 0 }, [-2.4, '-.5'], [-2.5, -3, 0, '']],
    [{ $: 'k', hasta: 0 }, [0, -1], ['', null, 0.1]],
    [{ $: 'k', desde: '2026-02-28', menor: '2026-03-02' }, ['2026-02-28', '2026-03-01'], ['2026-02-27', '2026-03-02', '2026-02-30', '01/03/2026', 20260301, '', null]],
    [{ $: 'k', mayor: '2025-12-31' }, ['2026-01-01'], ['2025-12-31', 2026]],
  ])('%j', (si, shown, no) => {
    for (const value of shown) expect(ve(si, value), JSON.stringify(value)).toBe(true);
    for (const value of no) expect(ve(si, value), JSON.stringify(value)).toBe(false);
    expect(ve(si)).toBe('no' in (si as object));
  });

  it('un Input no tiene valor de partida; un Select, sí, también con los operadores nuevos', () => {
    const { nodes } = lee('a Text "a" si={"$":"monto","mayor":5}\n  b Text "b" si={"$":"plazo","desde":12}\n  c Text "c" si={"$":"mes","no":"ene"}');
    expect(initialState(nodes)).toEqual({ mes: 'ene', plazo: '' });
    expect(initialState(nodes, { monto: 7, mes: 'feb' })).toEqual({ plazo: '' });
  });
});

describe('lectura', () => {
  it.each([
    { $: 'mes', es: 'feb' }, { $: 'mes', no: 'feb' }, { $: 'monto', mayor: 1.5 }, { $: 'monto', menor: -3 },
    { $: 'monto', desde: 0, hasta: 10 }, { $: 'monto', mayor: 1, menor: 9, desde: 2, hasta: 8 },
    { $: 'dia', desde: '2024-02-29' }, { $: 'plazo', mayor: 12 },
    { $: 'monto', es: 12 }, { $: 'monto', no: 12.5 }, { $: 'dia', es: '2024-02-29' }, { $: 'dia', no: '2026-01-01' },
  ])('vale %j, también en un componente propio estricto', (si) => {
    for (const piece of ['p Text "x"', 'p Barra "x"', 'p Suelta "x"', 'p Suya "x"']) {
      const parsed = withIf(si, piece);
      expect(parsed).toMatchObject({ diagnostics: [], repairs: [] });
      expect(siDe(parsed.nodes)).toEqual(si);
    }
    expect(published.isValid(si)).toBe(true);
  });

  it.each<[unknown, string]>([
    [{ $: 'mes' }, 'if lleva is, not, gt'],
    [{ mayor: 3 }, "'$' is a required property"],
    [{ $: 'mes', es: 'ene', no: 'feb' }, 'is y not van solos'],
    [{ $: 'monto', es: '3', mayor: 3 }, 'is y not van solos'],
    [{ $: 'monto', no: '3', hasta: 3 }, 'is y not van solos'],
    [{ $: 'mes', no: true }, "True is not of type 'string', 'number'"],
    [{ $: 'monto', mayor: '1000' }, "'1000' does not match"],
    [{ $: 'monto', mayor: true }, "True is not of type 'number', 'string'"],
    [{ $: 'monto', mayor: null }, "None is not of type 'number', 'string'"],
    [{ $: 'monto', desde: 1, hasta: '2026-01-01' }, 'todos números o todos fechas'],
    [{ $: 'dia', desde: '2026-02-30' }, '2026-02-30 no es una fecha'],
    [{ $: 'dia', desde: '2026-2-3' }, 'does not match'],
    [{ $: 'monto', igual: 3 }, "'igual' was unexpected"],
    [{ $: 'monto', mayor: 3, otra: 1 }, "'otra' was unexpected"],
  ])('%j se pide al modelo', (si, reason) => {
    for (const piece of ['p Text "x"', 'p Barra "x"', 'p Suelta "x"']) {
      const parsed = withIf(si, piece);
      expect(parsed.diagnostics.map((d) => [d.id, d.message])).toEqual([['p', expect.stringContaining(reason)]]);
      expect(siDe(parsed.nodes)).toBeUndefined();
    }
    expect(published.isValid(si)).toBe(reason.endsWith('no es una fecha'));   // qué días existen no lo dice el esquema
  });

  it.each<[unknown, string]>([
    [{ $: 'nada', mayor: 3 }, 'ningún campo guarda nada'],
    [{ $: 'nada', no: 'x' }, 'ningún Select guarda nada'],
    [{ $: 'mes', no: 3 }, '"3" no es una opción de mes'],
    [{ $: 'nota', no: 'x' }, 'ningún Select guarda nota'],
    [{ $: 'monto', es: 'doce' }, '"doce" no es un número, que es lo que guarda monto'],
    [{ $: 'monto', no: '' }, '"" no es un número, que es lo que guarda monto'],
    [{ $: 'dia', no: '2026-02-30' }, '"2026-02-30" no es una fecha, que es lo que guarda dia'],
    [{ $: 'dia', es: 3 }, '3 no es una fecha, que es lo que guarda dia'],
    [{ $: 'mes', no: 'mar' }, '"mar" no es una opción de mes'],
    [{ $: 'nota', mayor: 3 }, 'nota no guarda un número'],
    [{ $: 'mes', mayor: 3 }, 'mes no guarda un número'],
    [{ $: 'dia', mayor: 3 }, 'dia no guarda un número'],
    [{ $: 'monto', mayor: '2026-01-01' }, 'monto no guarda una fecha'],
    [{ $: 'plazo', mayor: '2026-01-01' }, 'plazo no guarda una fecha'],
  ])('%j deja la pieza siempre visible, con una nota', (si, reason) => {
    const parsed = withIf(si);
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.repairs).toEqual([`p: if ignorado, ${reason}; se ve siempre.`]);
    expect(siDe(parsed.nodes)).toBeUndefined();
  });

  it('no se casa con la etiqueta de la opción, como es', () => {
    const parsed = withIf({ $: 'mes', no: 'Febrero' });
    expect(siDe(parsed.nodes)).toEqual({ $: 'mes', no: 'feb' });
    expect(parsed.repairs).toEqual(['p: if not="Febrero" se escribe como la opción, "feb".']);
  });

  it.each<[unknown, unknown, string]>([
    [{ $: 'monto', no: '12' }, { $: 'monto', no: 12 }, 'p: if not="12" se lee como el número 12.'],
    [{ $: 'monto', es: ' 4.50' }, { $: 'monto', es: 4.5 }, 'p: if is=" 4.50" se lee como el número 4.5.'],
    [{ $: 'dia', no: ' 2026-01-01' }, { $: 'dia', no: '2026-01-01' }, 'p: if not=" 2026-01-01" se lee como la fecha 2026-01-01.'],
    [{ $: 'plazo', no: 12 }, { $: 'plazo', no: '12' }, 'p: if not="12" se escribe como la opción, "12".'],
  ])('%j se lee según lo que guarda el campo', (si, read, note) => {
    const parsed = withIf(si);
    expect(parsed.diagnostics).toEqual([]);
    expect(siDe(parsed.nodes)).toEqual(read);
    expect(parsed.repairs).toEqual([note]);
  });

  it('un número infinito no vale', () => {
    expect(lee('p Text "x" si={"$":"monto","no":1e999}').diagnostics).toHaveLength(1);
  });

  it('el título que va encima de una tabla lleva la condición de su tabla', () => {
    const { nodes, diagnostics } = withIf({ $: 'monto', mayor: 3 }, 'p Table "Pagos" columns=[{"key":"a"}] rows=[{"a":"1"}]');
    expect(diagnostics).toEqual([]);
    expect(siDe(nodes, 'p_titulo')).toEqual({ $: 'monto', mayor: 3 });
  });

  it('sigue a su Select si el filtro de una tabla le cambia el nombre', () => {
    const { nodes, repairs } = parse(`root Stack
  f Form "Enviar"
    prio Input "Prioridad" name=prio
  filtro Select "Ver" name=prio options=[{"value":"","label":"Todas"},{"value":"alta","label":"Alta"}]
  t Table columns=[{"key":"prio"}] rows=[{"prio":"alta"}] filter={"$":"prio","key":"prio"}
  p Text "x" si={"$":"prio","no":"alta"}
`, catalog);
    expect(siDe(nodes)).toEqual({ $: 'prio_filtro', no: 'alta' });
    expect(repairs).toHaveLength(1);
  });

  it('la condición vuelve si el reintento trae el campo que le faltaba', () => {
    const stream = new Flow(catalog);
    stream.feed('root Stack\n  monto Input "Monto" name=monto kind=numero\n  p Text "x" si={"$":"monto","mayor":3}\n');
    const [before] = stream.cerrar();
    expect(siDe(before)).toBeUndefined();
    const [nodes, diagnostics] = stream.retry('monto Input "Monto" name=monto kind=number');
    expect(diagnostics).toEqual([]);
    expect(siDe(nodes)).toEqual({ $: 'monto', mayor: 3 });
  });
});

describe('letra a letra', () => {
  it('da lo mismo que el texto entero y nunca enseña una condición a medias que no valga', () => {
    const text = `${CAMPOS}  a Stack si={"$":"monto","desde":-10.5,"hasta":1000}
    a1 Text "dentro"
  b Barra "b" si={"$":"dia","mayor":"2026-01-31"}
  c Card "c" value="86" si={"$":"mes","no":"Febrero"}
  d Text "d" si={"$":"nada","menor":4}
  e Text "e"
    si={"$":"plazo","desde":12}
  f Text "f" si={"$":"monto","mayor":"3"}
`;
    const whole = parse(text, catalog);
    const stream = new Flow(catalog);
    for (const ch of text) {
      for (const node of stream.feed(ch).flat()) expect(catalog.nodeErrors(node), JSON.stringify(node)).toEqual([]);
    }
    const [nodes, diagnostics] = stream.cerrar();
    expect({ nodes: nodes, diagnostics: diagnostics, repairs: stream.reparaciones }).toEqual(whole);
    expect(diagnostics.map((d) => d.id)).toEqual(['f']);
    expect(nodes.filter((n) => n.props?.si).map((n) => n.id)).toEqual(['a', 'b', 'c', 'e']);
  });
});

describe('cambios', () => {
  const base = () => Object.fromEntries(withIf({ $: 'monto', mayor: 100 }).nodes.map((n) => [n.id, n]));
  const runChange = (text: string, compat?: ReaderCompatibility) => {
    const change = applyChange(base(), text, catalog, { compat });
    if (!change.ok) throw new Error(JSON.stringify(change.diagnostics));
    return change;
  };

  it('una línea cambia sólo la condición, o la quita', () => {
    expect(siDe(runChange('p si={"$":"monto","desde":5,"hasta":9}').nodes)).toEqual({ $: 'monto', desde: 5, hasta: 9 });
    expect(siDe(runChange('p si={"$":"mes","no":"Enero"}').updated)).toEqual({ $: 'mes', no: 'ene' });
    expect(siDe(runChange('p si=null').nodes)).toBeUndefined();
    expect(applyChange(base(), 'p si={"$":"monto","mayor":"5"}', catalog)).toMatchObject({ ok: false, diagnostics: [{ line: 1, id: 'p' }] });
  });

  it.each([
    ['-monto', 'ningún campo guarda monto'],
    ['monto kind=text', 'monto no guarda un número'],
    ['monto kind=date', 'monto no guarda un número'],
  ])('%s deja la condición sin su campo: la pieza se ve siempre', (line, reason) => {
    const change = runChange(line);
    expect(siDe(change.nodes)).toBeUndefined();
    expect(change.updated.map((n) => n.id)).toContain('p');
    expect(change.notices).toContain(`p: if ignorado, ${reason}; se ve siempre.`);
  });

  it('si el campo cambia de nombre y se llamaba como su id, la condición lo sigue', () => {
    const change = runChange('monto name=total');
    expect(siDe(change.updated)).toMatchObject({ $: 'total' });
    expect(change.notices).toEqual(['p: monto es el id de un campo; se usa su nombre, total.']);
  });

  it('el campo y su condición pueden cambiar de nombre juntos', () => {
    const change = runChange('p si={"$":"total","mayor":100}\nmonto name=total');
    expect(siDe(change.nodes)).toEqual({ $: 'total', mayor: 100 });
    expect(change.notices).toEqual([]);
  });

  it('deshacer devuelve el campo y la condición', () => {
    const screens = new Screens(catalog);
    screens.apply({ lang: true, view: 'v' }, `${CAMPOS}  p Text "x" si={"$":"monto","mayor":100}`.split('\n'));
    expect(screens.apply({ lang: true, view: 'v' }, ['-monto']).data).toMatchObject({ remove: ['monto'], nodes: [{ id: 'root' }, { id: 'p' }] });
    screens.undo('v');
    expect(screens.get('v')!.nodes.p.props!.si).toEqual({ $: 'monto', mayor: 100 });
  });

  it('un Select del que pasa a depender una condición recibe su valor de partida', () => {
    const screens = new Screens(catalog);
    screens.apply({ lang: true, view: 'v' }, `${CAMPOS}  p Text "x"`.split('\n'));
    expect(screens.apply({ lang: true, view: 'v' }, ['p si={"$":"mes","no":"ene"}']).data?.state).toEqual({ mes: 'ene' });
    expect(screens.apply({ lang: true, view: 'v' }, ['p si={"$":"monto","mayor":1}']).data?.state).toBeUndefined();
  });
});

describe("compat: '1.4'", () => {
  it('sólo lee es, con los diagnósticos de antes', () => {
    const message = (si: string, compat: ReaderCompatibility, piece = 'p Text "x"') => lee(`${piece} si=${si}`, compat).diagnostics[0]?.message;
    for (const compat of ['1.0', '1.2', '1.3', '1.4'] as const) {
      expect(message('{"$":"mes","es":"feb"}', compat)).toBeUndefined();
      expect(message('{"$":"mes","es":3}', compat)).toBe("3 is not of type 'string'");
      expect(message('{"$":"mes"}', compat)).toBe("'es' is a required property");
      expect(message('{"$":"mes","no":"feb"}', compat)).toBe("'es' is a required property; Additional properties are not allowed ('no' was unexpected)");
    }
    expect(message('{"$":"monto","mayor":3}', '1.4', 'p Barra "x"')).toBe("'es' is a required property; Additional properties are not allowed ('mayor' was unexpected)");
    expect(lee('p Suelta "x" si={"$":"monto","mayor":3}', '1.4')).toMatchObject({ diagnostics: [],
      repairs: ['p: si ignorado, se escribe si={"$":"clave","es":"valor"}.'] });
  });

  it('un cambio que borra el campo no toca la condición', () => {
    const parsed = lee('p Text "x" si={"$":"mes","es":"feb"}', '1.4');
    const change = applyChange(Object.fromEntries(parsed.nodes.map((n) => [n.id, n])), '-mes', catalog, { compat: '1.4' });
    expect(change).toMatchObject({ ok: true, notices: [] });
    expect(change.ok && siDe(change.nodes)).toEqual({ $: 'mes', es: 'feb' });
  });

  it('una pantalla de la sesión usa la lectura de la sesión, sin cambiar el catálogo de la app', () => {
    const lines = `${CAMPOS}  p Text "x" si={"$":"monto","mayor":3}`.split('\n');
    expect(new Screens(catalog, { compat: '1.4' }).apply({ lang: true, view: 'v' }, lines).errors).toHaveLength(1);
    expect(new Screens(catalog).apply({ lang: true, view: 'v' }, lines).errors).toEqual([]);
  });

  it('el manual sólo explica los operadores en la 1.5, en menos de 220 caracteres', () => {
    const before = systemPrompt(catalog, { compat: '1.4' });
    const now = systemPrompt(catalog);
    expect(before).toContain('si={"$":"key","es":"value"}');
    expect(before).not.toMatch(/\bif=|\bgte\b/);
    expect(now).toContain('if={"$":"key","is":"value"}');
    expect(now).toContain('use is, not, gt, lt, gte, lte');
    expect(now).not.toMatch(/\bsi\b|"es"|mayor|desde/);
    expect(now.length - before.length).toBeLessThanOrEqual(220);
  });

  it('un ejemplo de la app con condiciones nuevas sale en el manual de la 1.5', () => {
    const examples = [`${CAMPOS}  p Text "EJEMPLO" si={"$":"monto","mayor":3}`];
    expect(systemPrompt(catalog, { examples })).toContain('EJEMPLO');
    expect(systemPrompt(catalog, { examples, compat: '1.4' })).not.toContain('EJEMPLO');
  });
});

// Desde la 1.5 se escriben en inglés. El nodo las guarda como en la 1.0 y el español se sigue leyendo.
describe('en inglés', () => {
  const PARES: Array<[string, Json]> = [
    ['{"$":"mes","is":"feb"}', { $: 'mes', es: 'feb' }], ['{"$":"mes","not":"feb"}', { $: 'mes', no: 'feb' }],
    ['{"$":"monto","is":12}', { $: 'monto', es: 12 }], ['{"$":"monto","gt":1.5}', { $: 'monto', mayor: 1.5 }],
    ['{"$":"monto","lt":-3}', { $: 'monto', menor: -3 }], ['{"$":"dia","gte":"2026-01-01","lte":"2026-03-31"}', { $: 'dia', desde: '2026-01-01', hasta: '2026-03-31' }],
  ];

  it.each(PARES)('if=%s', (writtenKey, saved) => {
    for (const piece of ['p Text "x"', 'p Barra "x"', 'p Suelta "x"', 'p Suya "x"']) for (const prop of ['if', 'si']) {
      const parsed = lee(`${piece} ${prop}=${writtenKey}`);
      expect(parsed).toMatchObject({ diagnostics: [], repairs: [] });
      expect(parsed.nodes.find((n) => n.id === 'p')!.props).toMatchObject({ si: saved });
      expect(parsed.nodes.find((n) => n.id === 'p')!.props).not.toHaveProperty('if');
      const text = screenLines(parsed.nodes, catalog);
      expect(text.split('\n').find((l) => l.startsWith('p '))).toBe(`${piece} if=${writtenKey}`);
      expect(toLang(parsed.nodes, catalog)).toContain(`  ${piece} if=${writtenKey}`);
      expect(parse(toLang(parsed.nodes, catalog), catalog).nodes).toEqual(parsed.nodes);
    }
    expect(lee(`p Text "x" if=${writtenKey}`, '1.4').diagnostics).toHaveLength(1);
  });

  it('la pantalla se escribe en español para una lectura anterior', () => {
    const { nodes } = lee('p Text "x" if={"$":"mes","is":"feb"}');
    for (const text of [screenLines(nodes, catalog, '1.4'), toLang(nodes, catalog, '1.4')]) expect(text).toContain('p Text "x" si={"$":"mes","es":"feb"}');
    const screens = new Screens(catalog, { compat: '1.4' });
    screens.apply({ lang: true, view: 'v' }, `${CAMPOS}  p Text "x" si={"$":"mes","es":"feb"}`.split('\n'));
    expect(screens.lines('v')).toContain('si={"$":"mes","es":"feb"}');
  });

  it('un cambio la pone, la cambia y la quita', () => {
    const base = Object.fromEntries(lee('p Text "x"').nodes.map((n) => [n.id, n]));
    const withKeys = (nodes: typeof base, line: string) => {
      const change = applyChange(nodes, line, catalog);
      if (!change.ok) throw new Error(JSON.stringify(change.diagnostics));
      return change;
    };
    const added = withKeys(base, 'p if={"$":"monto","gt":5}');
    expect(siDe(added.nodes)).toEqual({ $: 'monto', mayor: 5 });
    const nodes = Object.fromEntries(added.nodes.map((n) => [n.id, n]));
    expect(siDe(withKeys(nodes, 'p Text "y" if={"$":"mes","not":"ene"}').nodes)).toEqual({ $: 'mes', no: 'ene' });
    expect(withKeys(nodes, 'p if={"$":"monto","gt":5}').notices).toEqual(['p: if ya estaba así.']);
    for (const removal of ['p if=null', 'p si=null']) expect(siDe(withKeys(nodes, removal).nodes)).toBeUndefined();
    const mala = applyChange(nodes, 'p if={"$":"monto"}', catalog);
    expect(mala).toMatchObject({ ok: false, diagnostics: [{ line: 1, id: 'p', message: 'if lleva is, not, gt, lt, gte o lte.' }] });
    const surplus = applyChange(nodes, 'p if={"$":"monto","same":3}', catalog);
    expect(!surplus.ok && surplus.diagnostics[0]!.message).toContain("'same' was unexpected");
  });

  it('el título que va encima de una tabla lleva la condición de su tabla', () => {
    const { nodes } = lee('p Table "Pagos" columns=[{"key":"a"}] rows=[{"a":"1"}] if={"$":"monto","gt":3}');
    expect(siDe(nodes, 'p_titulo')).toEqual({ $: 'monto', mayor: 3 });
  });

  it('las dos a la vez se piden', () => {
    expect(lee('p Text "x" if={"$":"mes","is":"ene"} si={"$":"mes","es":"feb"}').diagnostics.map((d) => d.id)).toEqual(['p']);
  });

  it('un componente con una prop if suya la conserva, y su condición es si', () => {
    const owner = createCatalog({ components: { Regla: { positional: 'label', props: { type: 'object', additionalProperties: false,
      properties: { label: { type: 'string' }, if: { type: 'string' } } } } } });
    const parsed = parse(`${CAMPOS}  p Regla "x" if="llueve" si={"$":"mes","is":"feb"}`, owner);
    expect(parsed).toMatchObject({ diagnostics: [], repairs: [] });
    expect(parsed.nodes.find((n) => n.id === 'p')!.props).toEqual({ label: 'x', if: 'llueve', si: { $: 'mes', es: 'feb' } });
    expect(screenLines(parsed.nodes, owner)).toContain('p Regla "x" if=llueve si={"$":"mes","is":"feb"}');
  });

  it('letra a letra da lo mismo', () => {
    const text = `${CAMPOS}  a Stack if={"$":"monto","gte":-10.5,"lte":1000}\n    a1 Text "dentro"\n  b Barra "b" if={"$":"mes","not":"Febrero"}\n`;
    const stream = new Flow(catalog);
    for (const ch of text) stream.feed(ch);
    const [nodes, diagnostics] = stream.cerrar();
    expect({ nodes, diagnostics, repairs: stream.reparaciones }).toEqual(parse(text, catalog));
    expect(siDe(nodes, 'b')).toEqual({ $: 'mes', no: 'feb' });
  });

  it('la conversación enseña la pantalla en inglés, también si el modelo la escribió en español', () => {
    const conv = new PacaiConversation({ catalog, model: async () => '' });
    conv.prepareUser('Hola');
    conv.receiveAssistant('```pacai-ui-lang view=v\n' + CAMPOS + '  p Text "x" si={"$":"monto","desde":5}\n```');
    const [context] = conv.prepareUser('Cambia algo.');
    expect(context!.content).toContain('p Text "x" if={"$":"monto","gte":5}');
    expect(context!.content).not.toContain('si={');
  });

  it('un componente que declara si en su esquema lo enseña como if', () => {
    const si = { type: 'object', properties: { $: { type: 'string' }, es: { type: 'string' } } };
    const owner = createCatalog({ components: { Panel: { props: { type: 'object', properties: { tone: { type: 'string' }, si } } } } });
    expect(systemPrompt(owner)).toContain('Panel tone=… if={"$":…,"is":…}');
    expect(systemPrompt(owner, { compat: '1.4' })).toContain('Panel tone=… si={"$":…,"es":…}');
  });

  it('un ejemplo de la app en español sale en inglés en el manual', () => {
    const examples = [`${CAMPOS}  p Text "EJEMPLO" si={"$":"mes","es":"feb"}`];
    expect(systemPrompt(catalog, { examples })).toContain('p Text "EJEMPLO" if={"$":"mes","is":"feb"}');
    expect(systemPrompt(catalog, { examples, compat: '1.4' })).toContain('p Text "EJEMPLO" si={"$":"mes","es":"feb"}');
  });
});
