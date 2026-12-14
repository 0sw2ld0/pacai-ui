// Pantallas y cambios al azar, con semilla fija: se rompen una o varias líneas, el modelo responde con las originales y
// la pantalla final tiene que ser la que habría salido bien a la primera.
import { describe, expect, it } from 'vitest';
import { PacaiConversation, StreamParser, createCatalog, parse, toLang } from '../src/index.ts';
import type { UINode } from '../src/index.ts';

const catalog = createCatalog();
const CASOS = 2500;
const bloque = (lineas: string[]) => '```pacai-ui-lang view=v\n' + lineas.join('\n') + '\n```';

function azar(semilla: number) {
  let a = semilla >>> 0;
  const r = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const n = (max: number) => Math.floor(r() * max);
  return { r, n, uno: <T>(xs: T[]): T => xs[n(xs.length)], mezcla: <T>(xs: T[]): T[] => xs.map((x) => [r(), x] as const).sort((x, y) => x[0] - y[0]).map(([, x]) => x) };
}
type Azar = ReturnType<typeof azar>;

interface N { id: string; linea: string; hijos: N[] | null }

function arbol(z: Azar): N {
  let k = 0;
  const nodo = (nivel: number): N => {
    const id = `n${++k}`;
    if (nivel < 3 && k < 12 && z.r() < 0.35) {
      const linea = z.r() < 0.5 ? `${id} Card "Tarjeta ${k}"` : `${id} Stack direction=vertical`;
      return { id, linea, hijos: Array.from({ length: 1 + z.n(3) }, () => nodo(nivel + 1)) };
    }
    return { id, hijos: null, linea: z.uno([`${id} Text "Texto ${k}"`, `${id} Button "Ir ${k}" @press={"send":"ir_${k}"}`,
      `${id} Input "Campo ${k}" name=campo_${k}`, `${id} Table columns=[{"key":"a","label":"A"}] rows=[{"a":"${k}"}]`]) };
  };
  return { id: 'root', linea: 'root Stack gap=medium', hijos: Array.from({ length: 1 + z.n(4) }, () => nodo(1)) };
}

const aplanar = (n: N): N[] => [n, ...(n.hijos ?? []).flatMap(aplanar)];
const plana = (n: N) => n.linea + (n.hijos?.length ? ' > ' + n.hijos.map((h) => h.id).join(',') : '');
const conSangria = (n: N, nivel = 0): string[] => ['  '.repeat(nivel) + n.linea, ...(n.hijos ?? []).flatMap((h) => conSangria(h, nivel + 1))];

/** Una línea con un error que el motor no puede reparar solo. */
function romper(linea: string, z: Azar): string {
  const blancos = /^\s*/.exec(linea)![0];
  const m = /^(\S+) (\S+)(.*?)( > .*)?$/.exec(linea.trim())!;
  const [, id, comp, resto, hijos = ''] = m;
  return blancos + z.uno([
    () => `${id} ${comp}${resto} foo=${hijos}`,                       // sin valor
    () => `${id} ${comp}${resto} nope=$x${hijos}`,                    // prop que no existe, con un enlace
    () => `${id} Widget${resto}${hijos}`,                             // componente que no existe
    () => `${id} ${comp.toLowerCase()}${resto}${hijos}`,              // en minúscula
    () => `${id} ${comp}${resto} suelto${hijos}`,                     // palabra suelta
    () => `${id} ${comp}${resto} x={"a":${hijos}`,                    // JSON sin cerrar
  ])();
}

/** Lo que podría contestar el modelo: las líneas pedidas, con o sin sangría, en otro orden, o el bloque entero. */
function respuesta(rotas: Set<string>, originales: string[], z: Azar): string[] {
  const pedidas = originales.filter((l) => rotas.has(l.trim().split(' ')[0]));
  return z.uno([() => pedidas, () => pedidas.map((l) => l.trim()), () => z.mezcla(pedidas.map((l) => l.trim())),
    () => ['Here are the corrected lines.', ...pedidas.map((l) => l.trim())], () => originales])();
}

const pantalla = (conv: PacaiConversation) => Object.fromEntries(Object.entries(conv.screens.get('v')?.nodes ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)));
const porId = (nodos: UINode[]) => Object.fromEntries(nodos.map((n) => [n.id, n] as const).sort(([a], [b]) => (a < b ? -1 : 1)));
const idDe = (linea: string) => linea.trim().split(' ')[0].replace(/^-/, '');

function estropear(lineas: string[], z: Azar): { rotas: Set<string>; texto: string[] } {
  const candidatas = lineas.map((l, i) => [l, i] as const).filter(([l]) => !l.startsWith('-')).map(([, i]) => i);
  const cuales = new Set(z.mezcla(candidatas).slice(0, 1 + z.n(Math.min(3, candidatas.length))));
  return { rotas: new Set([...cuales].map((i) => idDe(lineas[i]))), texto: lineas.map((l, i) => (cuales.has(i) ? romper(l, z) : l)) };
}

function comprobar(conv: PacaiConversation, texto: string[], rotas: Set<string>, originales: string[], esperado: UINode[], z: Azar) {
  const [antes] = conv.receiveAssistant(bloque(texto));
  expect(antes.errors.length).toBeGreaterThan(0);
  for (const id of rotas) expect(conv.retryRequest).toContain(`${id} (parent`);
  const contesta = respuesta(rotas, originales, z);
  const [despues] = conv.receiveRetry(z.r() < 0.2 ? contesta.join('\n') : bloque(contesta));
  expect(despues.errors).toEqual([]);
  expect(pantalla(conv)).toEqual(porId(esperado));
  for (const nodo of Object.values(conv.screens.get('v')!.nodes)) expect(catalog.nodeErrors(nodo)).toEqual([]);
  // Quien mezcla los parches llega a la misma pantalla.
  return [antes, despues];
}

const conFallo = (semilla: number, detalle: () => unknown, prueba: () => void) => {
  try {
    prueba();
  } catch (error) {
    throw new Error(`semilla ${semilla}\n${JSON.stringify(detalle(), null, 1)}\n${(error as Error).message}`);
  }
};

describe('reintento por parche al azar', () => {
  it.each([['con sangría', true], ['plana', false]] as const)(`un alta %s recupera la pantalla (${CASOS} casos)`, (_, sangria) => {
    for (let semilla = 1; semilla <= CASOS; semilla++) {
      const z = azar(semilla);
      const raiz = arbol(z);
      const originales = sangria ? conSangria(raiz) : [aplanar(raiz)[0], ...z.mezcla(aplanar(raiz).slice(1))].map(plana);
      const { nodes, diagnostics } = parse(originales.join('\n'), catalog);
      expect(diagnostics).toEqual([]);
      const { rotas, texto } = estropear(originales, z);
      conFallo(semilla, () => ({ originales, texto }), () => {
        const conv = new PacaiConversation({ catalog, model: async () => '' });
        const bloques = comprobar(conv, texto, rotas, originales, nodes, z);
        const cliente = new Map<string, UINode>();
        for (const { data } of bloques) {
          if (data?.op === 'replace') cliente.clear();
          for (const n of data?.nodes ?? []) cliente.set(n.id, n);
          for (const id of data?.remove ?? []) cliente.delete(id);
        }
        expect(porId([...cliente.values()])).toEqual(porId(nodes));
      });
    }
  });

  it(`un cambio plano recupera la pantalla (${CASOS} casos)`, () => {
    let hechos = 0;
    for (let semilla = 1; semilla <= CASOS; semilla++) {
      const z = azar(semilla + 100_000);
      const raiz = arbol(z);
      const base = conSangria(raiz);
      const nuevo: N = structuredClone(raiz);
      let extra = 0;
      for (let k = 1 + z.n(3); k > 0; k--) {
        const todos = aplanar(nuevo);
        const padre = z.uno(todos.filter((n) => n.hijos));
        const op = z.n(4);
        if (op === 0) {
          const id = `x${++extra}`;
          padre.hijos!.splice(z.n(padre.hijos!.length + 1), 0, { id, linea: `${id} Text "Nuevo ${extra}"`, hijos: null });
        } else if (op === 1 && padre.hijos!.length > 1) padre.hijos!.splice(z.n(padre.hijos!.length), 1);
        else if (op === 2) padre.hijos = z.mezcla(padre.hijos!);
        else {
          const hoja = z.uno(todos.filter((n) => n !== nuevo));
          hoja.linea = hoja.hijos ? `${hoja.id} Card "Cambiada"` : `${hoja.id} Text "Cambiado"`;
        }
      }
      const antes = new Map(aplanar(raiz).map((n) => [n.id, plana(n)]));
      const originales = z.mezcla(aplanar(nuevo).filter((n) => antes.get(n.id) !== plana(n)).map(plana));
      if (!originales.length) continue;
      hechos++;
      const { rotas, texto } = estropear(originales, z);
      conFallo(semilla, () => ({ base, originales, texto }), () => {
        const bien = new PacaiConversation({ catalog, model: async () => '' });
        bien.receiveAssistant(bloque(base));
        expect(bien.receiveAssistant(bloque(originales))[0].errors).toEqual([]);
        const conv = new PacaiConversation({ catalog, model: async () => '' });
        conv.receiveAssistant(bloque(base));
        const esperado = Object.values(bien.screens.get('v')!.nodes);
        const [antes] = comprobar(conv, texto, rotas, originales, esperado, azar(semilla));
        expect(antes.data).toBeNull();           // un cambio es atómico: nada se aplica hasta que la corrección vale
      });
    }
    expect(hechos).toBeGreaterThan(2000);
  });

  it('todo lo que recuperaba compat 1.0 lo recupera la 1.2, con la respuesta que pide cada una', () => {
    for (let semilla = 1; semilla <= 800; semilla++) {
      const z = azar(semilla + 200_000);
      const raiz = arbol(z);
      const sangria = z.r() < 0.5;
      const originales = sangria ? conSangria(raiz) : aplanar(raiz).map(plana);
      const { rotas, texto } = estropear(originales, z);
      const pedidas = originales.filter((l) => rotas.has(idDe(l)));
      const turno = (compat: '1.0' | '1.2', contesta: string[]) => {
        const conv = new PacaiConversation({ catalog, compat, retry: true, model: async () => '' });
        conv.receiveAssistant(bloque(texto));
        const [r] = conv.retryRequest === null ? [{ errors: ['sin petición'] }] : conv.receiveRetry(bloque(contesta));
        return { errores: r.errors, texto: toLang(Object.values(conv.screens.get('v')?.nodes ?? {}), catalog).split('\n').sort() };
      };
      conFallo(semilla, () => ({ originales, texto }), () => {
        const antigua = turno('1.0', sangria ? originales : pedidas);
        const nueva = turno('1.2', pedidas);
        if (!antigua.errores.length) expect(nueva).toEqual(antigua);
        expect(nueva.errores).toEqual([]);
      });
    }
  });

  it('una línea partida se lee entera, al margen o con sangría, y no arrastra a las siguientes', () => {
    let rotas = 0;
    for (let semilla = 1; semilla <= 1200; semilla++) {
      const z = azar(semilla + 300_000);
      const raiz = arbol(z);
      for (const n of aplanar(raiz)) n.linea = n.linea.replace(/"(Tarjeta|Texto|Campo) /, `"$1 ${z.uno(['del mes', 'de Banco Andino', 'con \\"comillas\\" dentro', '[uno] {dos}'])} `);
      const sangria = z.r() < 0.5;
      const originales = sangria ? conSangria(raiz) : aplanar(raiz).map(plana);
      const { nodes, diagnostics } = parse(originales.join('\n'), catalog);
      expect(diagnostics).toEqual([]);
      const ids = new Set<string>();
      const texto = originales.map((linea) => {
        // Los huecos después del componente: dentro de un texto o entre props.
        const huecos = [...linea.matchAll(/ /g)].map((m) => m.index!).filter((i) => i > linea.search(/[A-Z]/));
        if (!huecos.length || z.r() < 0.6) return linea;
        const id = idDe(linea);
        ids.add(id);
        const cortes = z.mezcla(huecos).slice(0, 1 + z.n(2)).sort((a, b) => a - b);
        const trozos = cortes.map((c, i) => linea.slice(i ? cortes[i - 1] + 1 : 0, c)).concat(linea.slice(cortes[cortes.length - 1] + 1));
        return trozos.map((t, i) => (i ? ' '.repeat(z.uno([0, 0, 2, 4, 8])) : '') + t).join('\n');
      });
      if (!ids.size) continue;
      conFallo(semilla, () => ({ originales, texto }), () => {
        const lector = new StreamParser(catalog);
        const entero = texto.join('\n');
        const vistos = new Map<string, UINode>();
        for (let i = 0; i < entero.length; i += 5) for (const p of lector.push(entero.slice(i, i + 5))) for (const n of p) vistos.set(n.id, n);
        const final = lector.close();
        expect(final.diagnostics).toEqual([]);
        expect(porId(final.nodes)).toEqual(porId(nodes));
        expect(lector.repairs.filter((r) => r.includes('iba partida'))).toHaveLength(ids.size);
        // El mismo corte, con una prop que no existe en la línea partida: se pide sólo esa y lo demás se conserva.
        const id = z.uno([...ids]);
        const mala = texto.map((l) => (idDe(l) === id && id !== 'root' ? l.replace(/^(\s*\S+ \S+)/, '$1 nope=$$x') : l));
        if (id === 'root' || /nope=\$x\s+["$]/.test(mala.join('\n'))) return;
        rotas++;
        const conv = new PacaiConversation({ catalog, model: async () => '' });
        conv.receiveAssistant(bloque(mala));
        expect(conv.retryRequest!.match(/^- /gm)).toHaveLength(1);
        const [r] = conv.receiveRetry(bloque([originales.find((l) => idDe(l) === id)!]));
        expect(r.errors).toEqual([]);
        expect(pantalla(conv)).toEqual(porId(nodes));
      });
    }
    expect(rotas).toBeGreaterThan(200);
  });

  it('un contenedor con sangría de más detrás de una hoja conserva a sus hijos', () => {
    let movidos = 0;
    for (let semilla = 1; semilla <= CASOS; semilla++) {
      const z = azar(semilla + 400_000);
      const raiz = arbol(z);
      const originales = conSangria(raiz);
      const { nodes } = parse(originales.join('\n'), catalog);
      const cajas = aplanar(raiz).flatMap((n) => (n.hijos ?? []).filter((h, i) => h.hijos && i > 0 && !n.hijos![i - 1].hijos).map((h) => h.id));
      if (!cajas.length) continue;
      movidos++;
      const texto = originales.map((l) => (cajas.includes(idDe(l)) && z.r() < 0.8 ? ' '.repeat(3 + z.n(6)) + l : l));
      conFallo(semilla, () => ({ originales, texto }), () => {
        const lector = new StreamParser(catalog);
        const entero = texto.join('\n');
        for (let i = 0; i < entero.length; i += 5) lector.push(entero.slice(i, i + 5));
        const final = lector.close();
        expect(final.diagnostics).toEqual([]);
        expect(porId(final.nodes)).toEqual(porId(nodes));
      });
    }
    expect(movidos).toBeGreaterThan(500);
  });

  it('una prop que sobra o un id repetido no pierden nada ni llaman al modelo', () => {
    let repetidos = 0;
    for (let semilla = 1; semilla <= CASOS; semilla++) {
      const z = azar(semilla + 500_000);
      const raiz = arbol(z);
      const { nodes } = parse(conSangria(raiz).join('\n'), catalog);
      const todos = aplanar(raiz).slice(1);
      const copia = new Map<string, string>();   // id nuevo → el que escribió el modelo
      if (todos.length > 1 && z.r() < 0.7) {
        const k = 1 + z.n(todos.length - 1);
        const otro = todos[z.n(k)];
        const sinId = (n: N) => n.linea.slice(n.id.length);
        // Dos contenedores iguales en todo menos en sus hijos son la misma línea: sus hijos se juntan.
        if (sinId(otro) !== sinId(todos[k])) {
          copia.set(todos[k].id, otro.id);
          repetidos++;
        }
      }
      const texto = conSangria(raiz).map((l) => {
        const escrito = copia.get(idDe(l));
        const linea = escrito ? l.replace(/\S+/, escrito) : l;
        return z.r() < 0.4 ? linea + z.uno([' nope=1', ' color=azul', ' subtitulo="Más"', ' talla=[1,2]']) : linea;
      });
      conFallo(semilla, () => ({ texto }), () => {
        const conv = new PacaiConversation({ catalog, model: async () => '' });
        const [r] = conv.receiveAssistant(bloque(texto));
        expect(r.errors).toEqual([]);
        expect(conv.retryRequest).toBeNull();
        const nombre = (id: string) => (copia.has(id) ? `${copia.get(id)}_2` : id);
        const esperado = nodes.map((n) => ({ ...n, id: nombre(n.id), ...(n.children && { children: n.children.map(nombre) }) }));
        expect(pantalla(conv)).toEqual(porId(esperado));
      });
    }
    expect(repetidos).toBeGreaterThan(1000);
  });

  it('un cambio que olvida las listas de hijos no borra nada', () => {
    for (let semilla = 1; semilla <= CASOS; semilla++) {
      const z = azar(semilla + 600_000);
      const raiz = arbol(z);
      const todos = aplanar(raiz);
      const elegidos = z.mezcla(todos).slice(0, 1 + z.n(3));
      const texto = elegidos.map((n) => {
        n.linea = n === raiz ? 'root Stack gap=small' : n.hijos ? `${n.id} Card "Cambiada"` : `${n.id} Text "Cambiado"`;
        return z.r() < 0.7 ? n.linea : plana(n);
      });
      const base = arbol(azar(semilla + 600_000));
      conFallo(semilla, () => ({ base: conSangria(base), texto }), () => {
        const conv = new PacaiConversation({ catalog, model: async () => '' });
        conv.receiveAssistant(bloque(conSangria(base)));
        expect(conv.receiveAssistant(bloque(texto))[0].errors).toEqual([]);
        expect(pantalla(conv)).toEqual(porId(parse(conSangria(raiz).join('\n'), catalog).nodes));
      });
    }
  });

  it('el texto de una prop que sobra se ve, en pantallas nuevas y en cambios, y entero o a trozos da lo mismo', () => {
    let dentro = 0;
    for (let semilla = 1; semilla <= CASOS; semilla++) {
      const z = azar(semilla + 700_000);
      const raiz = arbol(z);
      const textos: string[] = [];
      const de = (linea: string) => {
        const texto = `Suelto ${textos.length}`;
        textos.push(texto);
        return `${linea} ${z.uno(['value', 'caption', 'mant_note', 'body'])}="${texto}"`;
      };
      const lineas = conSangria(raiz).map((l) => (/^\s*\w+ (?:Card|Stack)/.test(l) && z.r() < 0.5 ? de(l) : l));
      conFallo(semilla, () => ({ lineas }), () => {
        const conv = new PacaiConversation({ catalog, model: async () => '' });
        const [r] = conv.receiveAssistant(bloque(lineas));
        expect(r.errors).toEqual([]);
        const propio = aplanar(raiz).find((n) => n.hijos && n !== raiz);
        if (propio) expect(conv.receiveAssistant(bloque([de(propio.linea)]))[0].errors).toEqual([]);
        const visto = JSON.stringify(pantalla(conv));
        const ultimo = textos.at(-1);
        for (const n of aplanar(raiz)) expect(visto).toContain(`"${n.id}"`);
        for (const texto of textos) if (texto === ultimo || !propio) expect(visto).toContain(`"${texto}"`);
        if (visto.includes('_value"')) dentro++;
        const lector = new StreamParser(catalog);
        const entero = lineas.join('\n') + '\n';
        for (let i = 0; i < entero.length;) {
          const k = 1 + z.n(12);
          lector.push(entero.slice(i, i + k));
          i += k;
        }
        const final = lector.close().nodes;
        expect(final).toEqual(parse(entero, catalog).nodes);
        for (const texto of textos.slice(0, propio ? -1 : undefined)) expect(JSON.stringify(final)).toContain(`"${texto}"`);
      });
    }
    expect(dentro).toBeGreaterThan(100);
  });
});
