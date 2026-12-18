// The reader only walks what changes. It has to publish the same as if it walked the whole screen every time.
import { describe, expect, it } from 'vitest';
import { createCatalog, parse } from '../src/index.ts';
import { Flow } from '../src/lang/ui-lang.ts';

const catalog = createCatalog({ components: {
  Metric: { positional: 'label', props: { type: 'object', properties: { label: { type: 'string' }, value: { type: 'string' } }, additionalProperties: false } },
  Caja: { positional: 'titulo', children: true, props: { type: 'object', properties: { titulo: { type: 'string' } } } },
} });

function rng(seed: number) {
  let s = seed;
  const num = (n: number) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * n); };
  return { num, de: <T>(xs: readonly T[]): T => xs[num(xs.length)] };
}

function screen({ num, de }: ReturnType<typeof rng>): string {
  const ids = Array.from({ length: 14 }, (_, i) => `n${i}`);
  const lines = [de(['root Stack', 'root Stack', 'root Stack > n1,n2,n3', 'root Text "r"', 'n0 Card "sin root"'])];
  for (let i = num(16); i >= 0; i--) {
    const piece = de(['Text "t"', 'Text "t"', 'Card "c"', 'Stack', 'Metric "m" value="1"', 'Caja "c"', 'Table "T" columns=[{"key":"k"}] rows=[{"k":"1"}]',
      'Button "b"', 'Card "c" value="86"', 'Nada "x"', 'Text', `Stack > ${de(ids)},${de(ids)}`, `Card "c" > ${de(ids)}`, 'Text "partida\nen dos"', 'Table columns=[{"key":"k"}]\nrows=[{"k":"1"}]']);
    lines.push('  '.repeat(num(5)) + (num(9) ? `${de(ids)} ` : '') + piece);
    if (!num(12)) lines.push(de(['', 'This is the next section.', '- n1', '  ]}', 'root Stack']));
  }
  return lines.join('\n') + '\n';
}

describe('progressive reading', () => {
  it('publishes the same as walking the whole screen on every chunk', () => {
    let shortcuts = 0;
    for (let seed = 1; seed <= 1200; seed++) {
      const r = rng(seed * 7919);
      const text = screen(r);
      const compat = r.de(['1.5', '1.5', '1.4', '1.3', '1.2'] as const);
      const fast = new Flow(catalog, compat);
      const whole = new Flow(catalog, compat);
      const step = r.de([1, 3, 11, 40, text.length]);
      for (let i = 0; i < text.length; i += step) {
        const chunk = text.slice(i, i + step);
        if ((fast as unknown as { tree: unknown }).tree) shortcuts++;
        (whole as unknown as { tree: unknown }).tree = null;
        expect(fast.feed(chunk), text).toEqual(whole.feed(chunk));
      }
      expect(fast.close(), text).toEqual(whole.close());
      expect(fast.repairs).toEqual(whole.repairs);
    }
    expect(shortcuts).toBeGreaterThan(5000);
  });

  it('a split line that gets completed leaves the state as if it had arrived whole', () => {
    const whole = 'root Stack\n  a Card "A"\n    t Table columns=[{"key":"k"}] rows=[{"k":"1"}]\n  b Text "B"\n';
    const splitLine = whole.replace('] rows', ']\nrows');
    const read = (text: string) => { const f = new Flow(catalog); for (const c of text) f.feed(c); return f.close(); };
    expect(read(splitLine)).toEqual(read(whole));
  });

  it('a maximum-size screen, flat, nested or with lists, is read whole', () => {
    const n = 299;
    const ids = Array.from({ length: n }, (_, i) => `t${i}`);
    for (const text of ['root Stack\n' + ids.map((i) => `  ${i} Text "x"`).join('\n'), `root Stack > ${ids.join(',')}\n` + ids.map((i) => `${i} Text "x"`).join('\n'),
      'root Stack\n' + ids.map((i, k) => (k % 10 ? `    ${i} Text "x"` : `  ${i} Card "c"`)).join('\n')]) {
      expect(parse(text, catalog)).toMatchObject({ diagnostics: [], repairs: [] });
      expect(parse(text, catalog).nodes).toHaveLength(n + 1);
    }
  });
});

describe('si in a custom component', () => {
  const read = (line: string, properties: Record<string, unknown> = {}, compat?: '1.3') => parse(
    'root Stack\n  mes Select "Mes" name=mes options=[{"value":"ene","label":"Enero"},{"value":"feb","label":"Febrero"}]\n  ' + line + '\n',
    createCatalog({ components: { Barra: { positional: 'label',
      props: { type: 'object', properties: { label: { type: 'string' }, ...properties }, additionalProperties: false } } } }), { compat });
  const good = 'b Barra "Viaje" si={"$":"mes","es":"feb"}';

  it('does not need to be declared in a strict schema', () => {
    expect(read(good)).toMatchObject({ diagnostics: [], repairs: [] });
    expect(read(good).nodes[2].props).toEqual({ label: 'Viaje', si: { $: 'mes', es: 'feb' } });
  });

  it('when miswritten it is requested with its reason, and the other props stay strict', () => {
    expect(read('b Barra "Viaje" si=feb').diagnostics[0].message).toBe("'feb' is not of type 'object'");
    expect(read(good + ' color=red')).toMatchObject({ diagnostics: [], repairs: ['b: Barra no tiene color; se quita color="red".'] });
  });

  it('if the schema declares it, the schema wins', () => {
    expect(read(good, { si: { type: 'string' } }).diagnostics).toHaveLength(1);
    expect(read(good, { si: { type: 'object' } }).diagnostics).toEqual([]);
  });

  it("compat: '1.3' still rejects it", () => {
    expect(read(good, {}, '1.3').diagnostics[0].message).toContain("'si' was unexpected");
  });
});
