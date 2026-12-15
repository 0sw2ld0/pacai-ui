// El lector sólo recorre lo que cambia. Tiene que publicar lo mismo que si recorriera la pantalla entera cada vez.
import { describe, expect, it } from 'vitest';
import { createCatalog, parse } from '../src/index.ts';
import { Flujo } from '../src/lang/ui-lang.ts';

const catalog = createCatalog({ components: {
  Metric: { positional: 'label', props: { type: 'object', properties: { label: { type: 'string' }, value: { type: 'string' } }, additionalProperties: false } },
  Caja: { positional: 'titulo', children: true, props: { type: 'object', properties: { titulo: { type: 'string' } } } },
} });

function azar(semilla: number) {
  let s = semilla;
  const num = (n: number) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * n); };
  return { num, de: <T>(xs: readonly T[]): T => xs[num(xs.length)] };
}

function pantalla({ num, de }: ReturnType<typeof azar>): string {
  const ids = Array.from({ length: 14 }, (_, i) => `n${i}`);
  const lineas = [de(['root Stack', 'root Stack', 'root Stack > n1,n2,n3', 'root Text "r"', 'n0 Card "sin root"'])];
  for (let i = num(16); i >= 0; i--) {
    const pieza = de(['Text "t"', 'Text "t"', 'Card "c"', 'Stack', 'Metric "m" value="1"', 'Caja "c"', 'Table "T" columns=[{"key":"k"}] rows=[{"k":"1"}]',
      'Button "b"', 'Card "c" value="86"', 'Nada "x"', 'Text', `Stack > ${de(ids)},${de(ids)}`, `Card "c" > ${de(ids)}`, 'Text "partida\nen dos"', 'Table columns=[{"key":"k"}]\nrows=[{"k":"1"}]']);
    lineas.push('  '.repeat(num(5)) + (num(9) ? `${de(ids)} ` : '') + pieza);
    if (!num(12)) lineas.push(de(['', 'This is the next section.', '- n1', '  ]}', 'root Stack']));
  }
  return lineas.join('\n') + '\n';
}

describe('lectura progresiva', () => {
  it('publica lo mismo que recorriendo la pantalla entera en cada trozo', () => {
    let atajos = 0;
    for (let semilla = 1; semilla <= 1200; semilla++) {
      const r = azar(semilla * 7919);
      const texto = pantalla(r);
      const compat = r.de(['1.5', '1.5', '1.4', '1.3', '1.2'] as const);
      const rapido = new Flujo(catalog, compat);
      const entero = new Flujo(catalog, compat);
      const paso = r.de([1, 3, 11, 40, texto.length]);
      for (let i = 0; i < texto.length; i += paso) {
        const trozo = texto.slice(i, i + paso);
        if ((rapido as unknown as { arbol: unknown }).arbol) atajos++;
        (entero as unknown as { arbol: unknown }).arbol = null;
        expect(rapido.alimentar(trozo), texto).toEqual(entero.alimentar(trozo));
      }
      expect(rapido.cerrar(), texto).toEqual(entero.cerrar());
      expect(rapido.reparaciones).toEqual(entero.reparaciones);
    }
    expect(atajos).toBeGreaterThan(5000);
  });

  it('una línea partida que se completa deja el estado como si hubiera llegado entera', () => {
    const entera = 'root Stack\n  a Card "A"\n    t Table columns=[{"key":"k"}] rows=[{"k":"1"}]\n  b Text "B"\n';
    const partida = entera.replace('] rows', ']\nrows');
    const lee = (texto: string) => { const f = new Flujo(catalog); for (const c of texto) f.alimentar(c); return f.cerrar(); };
    expect(lee(partida)).toEqual(lee(entera));
  });

  it('una pantalla del tamaño máximo, plana, anidada o con listas, se lee entera', () => {
    const n = 299;
    const ids = Array.from({ length: n }, (_, i) => `t${i}`);
    for (const texto of ['root Stack\n' + ids.map((i) => `  ${i} Text "x"`).join('\n'), `root Stack > ${ids.join(',')}\n` + ids.map((i) => `${i} Text "x"`).join('\n'),
      'root Stack\n' + ids.map((i, k) => (k % 10 ? `    ${i} Text "x"` : `  ${i} Card "c"`)).join('\n')]) {
      expect(parse(texto, catalog)).toMatchObject({ diagnostics: [], repairs: [] });
      expect(parse(texto, catalog).nodes).toHaveLength(n + 1);
    }
  });
});

describe('si en un componente propio', () => {
  const lee = (linea: string, propiedades: Record<string, unknown> = {}, compat?: '1.3') => parse(
    'root Stack\n  mes Select "Mes" name=mes options=[{"value":"ene","label":"Enero"},{"value":"feb","label":"Febrero"}]\n  ' + linea + '\n',
    createCatalog({ components: { Barra: { positional: 'label',
      props: { type: 'object', properties: { label: { type: 'string' }, ...propiedades }, additionalProperties: false } } } }), { compat });
  const buena = 'b Barra "Viaje" si={"$":"mes","es":"feb"}';

  it('no hace falta declararla en un esquema estricto', () => {
    expect(lee(buena)).toMatchObject({ diagnostics: [], repairs: [] });
    expect(lee(buena).nodes[2].props).toEqual({ label: 'Viaje', si: { $: 'mes', es: 'feb' } });
  });

  it('mal escrita se pide con su motivo, y las demás props siguen siendo estrictas', () => {
    expect(lee('b Barra "Viaje" si=feb').diagnostics[0].message).toBe("'feb' is not of type 'object'");
    expect(lee(buena + ' color=red')).toMatchObject({ diagnostics: [], repairs: ['b: Barra no tiene color; se quita color="red".'] });
  });

  it('si el esquema la declara, manda él', () => {
    expect(lee(buena, { si: { type: 'string' } }).diagnostics).toHaveLength(1);
    expect(lee(buena, { si: { type: 'object' } }).diagnostics).toEqual([]);
  });

  it("compat: '1.3' la sigue rechazando", () => {
    expect(lee(buena, {}, '1.3').diagnostics[0].message).toContain("'si' was unexpected");
  });
});
