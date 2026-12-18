/** The port's own tests: the validator, the Python semantics it replicates and the public API. */
import { describe, expect, it } from 'vitest';
import { Screens, StreamParser, applyChange, createCatalog, parse, splitMessage, systemPrompt, toLang } from '../src/index';
import { Validator } from '../src/lang/schema';
import { dumps, floatRepr, pyEq, rawDecode, splitlines, strip } from '../src/lang/py';

const cat = createCatalog({ components: { Metric: { positional: 'label', props: { type: 'object',
  properties: { label: { type: 'string' }, value: { type: 'string' } }, required: ['label', 'value'], additionalProperties: false } } } });

describe('JSON Schema validator', () => {
  // The messages and their order, taken from Python (jsonschema 4.24) with `Catalogo.errores_del_nodo`.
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
  ])('%j', (node, errors) => {
    expect(cat.nodeErrors(node)).toEqual(errors);
  });

  it('validates the props of a custom component', () => {
    expect(cat.nodeErrors({ id: 'm', component: 'Metric', props: { label: 'A', value: 7, x: 1 } }))
      .toEqual(['7 is not of type \'string\'', "Additional properties are not allowed ('x' was unexpected)"]);
  });

  it('covers the standalone keywords', () => {
    const v = new Validator({ type: 'array', minItems: 2, uniqueItems: true, items: { type: 'integer', minimum: 1 },
      contains: { const: 3 }, minContains: 1 });
    expect(v.errors([1, 1])).toEqual(['[1, 1] has non-unique elements', '[1, 1] does not contain items matching the given schema']);
    expect(v.errors([0.5])).toEqual(['[0.5] is too short', '0.5 is not of type \'integer\'', '0.5 is less than the minimum of 1',
      '[0.5] does not contain items matching the given schema']);
    expect(new Validator({ enum: [1, 'a'] }).errors(true)).toEqual(["True is not one of [1, 'a']"]);
    expect(new Validator({ pattern: '^[a-z]+$' }).errors('abc\n')).toEqual([]);   // Python's `$`
    expect(new Validator({ minLength: 2 }).errors('😀')).toEqual(["'😀' is too short"]);
    expect(new Validator({ oneOf: [{ type: 'string' }, { minLength: 1 }] }).errors('x'))
      .toEqual(["'x' is valid under each of {'minLength': 1}, {'type': 'string'}"]);
  });
});

describe('Python semantics', () => {
  it('splitlines cuts like Python', () => {
    expect(splitlines('a\r\nb\rc\x0bd e\n')).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(splitlines('a\n\nb', true)).toEqual(['a\n', '\n', 'b']);
  });

  it('strip uses Python whitespace', () => {
    expect(strip('\x1c x 　')).toBe('x');
    expect(strip('﻿x')).toBe('﻿x');
  });

  it('json.dumps and repr(float)', () => {
    expect(dumps('ñ"\n')).toBe('"\\u00f1\\"\\n"');
    expect(dumps({ a: [1, 2.5] })).toBe('{"a": [1, 2.5]}');
    expect([floatRepr(7), floatRepr(1e16), floatRepr(1.5e-5), floatRepr(0.0001), floatRepr(-2.5)])
      .toEqual(['7.0', '1e+16', '1.5e-05', '0.0001', '-2.5']);
  });

  it('raw_decode reads like the CPython scanner', () => {
    expect(rawDecode('7.0 x', 0)).toEqual({ value: 7, end: 3, isFloat: true });
    expect(rawDecode('[1, {"a": "\\ud83d\\ude00"}]', 0).value).toEqual([1, { a: '😀' }]);
    expect(rawDecode('-Infinity', 0).value).toBe(-Infinity);
    expect(() => rawDecode('"a\tb"', 0)).toThrow();
  });

  it('Python ==: True == 1 and dicts without order', () => {
    expect(pyEq({ a: true, b: [1] }, { b: [1.0], a: 1 })).toBe(true);
    expect(pyEq('1', 1)).toBe(false);
  });
});

describe('prompt options', () => {
  it('keeps the manual if the options are empty or no example is valid', () => {
    expect(systemPrompt(cat, {})).toBe(systemPrompt(cat));
    expect(systemPrompt(cat, {
      preamble: '  ', rules: ['', '  '], examples: ['', 'root Desconocido "Inválido"'],
    })).toBe(systemPrompt(cat));
  });

  it('includes the preamble, the rules and only examples valid against that catalog', () => {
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
  it('a number where text is expected is written as Python would write it', () => {
    const r = parse('root Stack\n  m Metric "Ventas" value=7.0', cat);
    expect(r.nodes[1].props).toEqual({ label: 'Ventas', value: '7.0' });
    expect(r.repairs).toEqual(['m: value=7.0 se lee como texto.']);
  });

  it('toLang and parse round-trip', () => {
    const text = 'root Stack direction=vertical\n  titulo Text "Hola" style=title\n  f Form "Mandar"\n'
      + '    nombre Input "Nombre" name=nombre required=true\n  b Button "Ir" @press={"send":"ir","with":["nombre"]}';
    const { nodes, diagnostics } = parse(text, cat);
    expect(diagnostics).toEqual([]);
    expect(toLang(nodes, cat)).toBe(text);
    expect(parse(toLang(nodes, cat), cat).nodes).toEqual(nodes);
  });

  it('streaming only publishes growing trees', () => {
    const p = new StreamParser(cat);
    // As in Python: root is published when it arrives whole and again when it gains the child still arriving.
    expect(p.push('root Stack\n  a Text "H')).toEqual([[{ id: 'root', component: 'Stack' }],
      [{ id: 'root', component: 'Stack', children: ['a'] }, { id: 'a', component: 'Text', props: { text: 'H' } }]]);
    expect(p.push('ola"\n')).toEqual([[{ id: 'a', component: 'Text', props: { text: 'Hola' } }]]);
    expect(p.close().diagnostics).toEqual([]);
    expect(() => p.retry('x')).not.toThrow();
    expect(() => p.retry('x')).toThrow('Sólo se pide una vez.');
  });

  it('applyChange does not touch the screen it receives', () => {
    const { nodes } = parse('root Stack\n  a Text "A"\n  b Text "B"', cat);
    const screen = Object.fromEntries(nodes.map((n) => [n.id, n]));
    const copy = JSON.parse(JSON.stringify(screen));
    const r = applyChange(screen, '-b', cat);
    expect(r.ok && r.removed).toEqual(['b']);
    expect(screen).toEqual(copy);
  });

  it('Screens keeps the revision and the initial state', () => {
    const screens = new Screens(cat);
    const [block] = splitMessage('```pacai-ui-lang view=v\nroot Stack\n  s Select name=m options=[{"value":"a"}]\n'
      + '  p Text "P" si={"$":"m","es":"a"}\n```');
    if (block.type !== 'ui') throw new Error('sin bloque');
    const r = screens.apply(block.attrs, block.lines);
    expect(r.data?.op).toBe('replace');
    expect(r.data?.state).toEqual({ m: 'a' });
    expect(screens.get('v')?.rev).toBe(1);
    expect(screens.apply({ view: 'v', lang: true }, ['p Text "Q"']).data?.rev).toBe(2);
  });
});
