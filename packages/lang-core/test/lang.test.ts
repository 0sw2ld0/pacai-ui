/** Pruebas propias del port: el validador, la semántica de Python que se replica y la API pública. */
import { describe, expect, it } from 'vitest';
import { Screens, StreamParser, applyChange, createCatalog, parse, splitMessage, systemPrompt, toLang } from '../src/index';
import { Validador } from '../src/lang/schema';
import { dumps, floatRepr, pyEq, rawDecode, splitlines, strip } from '../src/lang/py';

const cat = createCatalog({ components: { Metric: { positional: 'label', props: { type: 'object',
  properties: { label: { type: 'string' }, value: { type: 'string' } }, required: ['label', 'value'], additionalProperties: false } } } });

describe('validador de JSON Schema', () => {
  // Los mensajes y su orden, sacados de Python (jsonschema 4.24) con `Catalogo.errores_del_nodo`.
  it.each([
    [{ id: 'a', component: 'Text', props: { text: 7 } }, ['7 is not valid under any of the given schemas']],
    [{ id: 'a', component: 'Input', props: { kind: 'x' } },
      ["'x' is not one of ['text', 'number', 'multiline', 'email', 'date']", "'name' is a required property"]],
    [{ id: 'a', component: 'Button', props: { label: 'x' }, events: { press: { sendd: 1 } } },
      ["{'sendd': 1} is not valid under any of the given schemas"]],
    [{ id: 'a', component: 'Text' }, ["'props' is a required property"]],
    [{ id: 'a', component: 'Text', props: { text: 'x' }, children: [] },
      ["{'id': 'a', 'component': 'Text', 'props': {'text': 'x'}, 'children': []} should not be valid under {'required': ['children']}"]],
    [{ id: 'a', component: 'Select', props: { name: 'x', options: [] } }, ['[] is not valid under any of the given schemas']],
    [{ id: 'a', component: 'Text', props: { text: 'x', color: 'red' } }, ["Additional properties are not allowed ('color' was unexpected)"]],
  ])('%j', (nodo, errores) => {
    expect(cat.nodeErrors(nodo)).toEqual(errores);
  });

  it('valida las props de un componente propio', () => {
    expect(cat.nodeErrors({ id: 'm', component: 'Metric', props: { label: 'A', value: 7, x: 1 } }))
      .toEqual(['7 is not of type \'string\'', "Additional properties are not allowed ('x' was unexpected)"]);
  });

  it('cubre las palabras clave sueltas', () => {
    const v = new Validador({ type: 'array', minItems: 2, uniqueItems: true, items: { type: 'integer', minimum: 1 },
      contains: { const: 3 }, minContains: 1 });
    expect(v.errores([1, 1])).toEqual(['[1, 1] has non-unique elements', '[1, 1] does not contain items matching the given schema']);
    expect(v.errores([0.5])).toEqual(['[0.5] is too short', '0.5 is not of type \'integer\'', '0.5 is less than the minimum of 1',
      '[0.5] does not contain items matching the given schema']);
    expect(new Validador({ enum: [1, 'a'] }).errores(true)).toEqual(["True is not one of [1, 'a']"]);
    expect(new Validador({ pattern: '^[a-z]+$' }).errores('abc\n')).toEqual([]);   // `$` de Python
    expect(new Validador({ minLength: 2 }).errores('😀')).toEqual(["'😀' is too short"]);
    expect(new Validador({ oneOf: [{ type: 'string' }, { minLength: 1 }] }).errores('x'))
      .toEqual(["'x' is valid under each of {'minLength': 1}, {'type': 'string'}"]);
  });
});

describe('semántica de Python', () => {
  it('splitlines corta como Python', () => {
    expect(splitlines('a\r\nb\rc\x0bd e\n')).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(splitlines('a\n\nb', true)).toEqual(['a\n', '\n', 'b']);
  });

  it('strip usa los blancos de Python', () => {
    expect(strip('\x1c x 　')).toBe('x');
    expect(strip('﻿x')).toBe('﻿x');
  });

  it('json.dumps y repr(float)', () => {
    expect(dumps('ñ"\n')).toBe('"\\u00f1\\"\\n"');
    expect(dumps({ a: [1, 2.5] })).toBe('{"a": [1, 2.5]}');
    expect([floatRepr(7), floatRepr(1e16), floatRepr(1.5e-5), floatRepr(0.0001), floatRepr(-2.5)])
      .toEqual(['7.0', '1e+16', '1.5e-05', '0.0001', '-2.5']);
  });

  it('raw_decode lee como el escáner de CPython', () => {
    expect(rawDecode('7.0 x', 0)).toEqual({ valor: 7, fin: 3, flotante: true });
    expect(rawDecode('[1, {"a": "\\ud83d\\ude00"}]', 0).valor).toEqual([1, { a: '😀' }]);
    expect(rawDecode('-Infinity', 0).valor).toBe(-Infinity);
    expect(() => rawDecode('"a\tb"', 0)).toThrow();
  });

  it('== de Python: True == 1 y los dicts sin orden', () => {
    expect(pyEq({ a: true, b: [1] }, { b: [1.0], a: 1 })).toBe(true);
    expect(pyEq('1', 1)).toBe(false);
  });
});

describe('opciones del prompt', () => {
  it('conserva el manual si las opciones están vacías o ningún ejemplo vale', () => {
    expect(systemPrompt(cat, {})).toBe(systemPrompt(cat));
    expect(systemPrompt(cat, {
      preamble: '  ', rules: ['', '  '], examples: ['', 'root Desconocido "Inválido"'],
    })).toBe(systemPrompt(cat));
  });

  it('incluye el preámbulo, las reglas y sólo ejemplos válidos contra ese catálogo', () => {
    const metric = 'root Stack\n  ventas Metric "Ingresos" value="7"';
    const text = 'root Text "Otro ejemplo"';
    const options = {
      preamble: '  Estás en el panel de ventas.  ',
      rules: ['Usa importes en soles.', 'Usa el nombre comercial.'],
      examples: [
        metric,
        'root Stack\n  parcialmente Text "Descarta el ejemplo entero"\n  mal Unknown',
        'root Stack\n  reparado Metric "Importe" value=7',
        'root Stack > faltante',
        text,
      ],
    };
    const base = systemPrompt(cat);
    expect(systemPrompt(cat, options)).toBe(
      'Estás en el panel de ventas.\n\n' + base.trimStart()
      + '\nApplication rules:\n- Usa importes en soles.\n- Usa el nombre comercial.\n'
      + '\nApplication screen examples:\n' + metric + '\n\n' + text + '\n',
    );
    expect(systemPrompt(createCatalog(), { examples: [metric] })).toBe(systemPrompt(createCatalog()));
  });
});

describe('API', () => {
  it('un número donde se pide texto se escribe como lo escribiría Python', () => {
    const r = parse('root Stack\n  m Metric "Ventas" value=7.0', cat);
    expect(r.nodes[1].props).toEqual({ label: 'Ventas', value: '7.0' });
    expect(r.repairs).toEqual(['m: value=7.0 se lee como texto.']);
  });

  it('toLang y parse van y vuelven', () => {
    const texto = 'root Stack direction=vertical\n  titulo Text "Hola" style=title\n  f Form "Mandar"\n'
      + '    nombre Input "Nombre" name=nombre required=true\n  b Button "Ir" @press={"send":"ir","with":["nombre"]}';
    const { nodes, diagnostics } = parse(texto, cat);
    expect(diagnostics).toEqual([]);
    expect(toLang(nodes, cat)).toBe(texto);
    expect(parse(toLang(nodes, cat), cat).nodes).toEqual(nodes);
  });

  it('el streaming sólo publica árboles que crecen', () => {
    const p = new StreamParser(cat);
    // Como en Python: root se publica al llegar entero y otra vez cuando gana el hijo que aún llega.
    expect(p.push('root Stack\n  a Text "H')).toEqual([[{ id: 'root', component: 'Stack' }],
      [{ id: 'root', component: 'Stack', children: ['a'] }, { id: 'a', component: 'Text', props: { text: 'H' } }]]);
    expect(p.push('ola"\n')).toEqual([[{ id: 'a', component: 'Text', props: { text: 'Hola' } }]]);
    expect(p.close().diagnostics).toEqual([]);
    expect(() => p.retry('x')).not.toThrow();
    expect(() => p.retry('x')).toThrow('Sólo se pide una vez.');
  });

  it('applyChange no toca la pantalla que recibe', () => {
    const { nodes } = parse('root Stack\n  a Text "A"\n  b Text "B"', cat);
    const pantalla = Object.fromEntries(nodes.map((n) => [n.id, n]));
    const copia = JSON.parse(JSON.stringify(pantalla));
    const r = applyChange(pantalla, '-b', cat);
    expect(r.ok && r.removed).toEqual(['b']);
    expect(pantalla).toEqual(copia);
  });

  it('Screens guarda la revisión y el estado de partida', () => {
    const pantallas = new Screens(cat);
    const [bloque] = splitMessage('```pacai-ui-lang view=v\nroot Stack\n  s Select name=m options=[{"value":"a"}]\n'
      + '  p Text "P" si={"$":"m","es":"a"}\n```');
    if (bloque.type !== 'ui') throw new Error('sin bloque');
    const r = pantallas.apply(bloque.attrs, bloque.lines);
    expect(r.data?.op).toBe('replace');
    expect(r.data?.state).toEqual({ m: 'a' });
    expect(pantallas.get('v')?.rev).toBe(1);
    expect(pantallas.apply({ view: 'v', lang: true }, ['p Text "Q"']).data?.rev).toBe(2);
  });
});
