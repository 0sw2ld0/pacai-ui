// Pantallas y cambios al azar, con semilla fija: se rompen una o varias líneas, el modelo responde con las originales y
// la pantalla final tiene que ser la que habría salido bien a la primera.
import { describe, expect, it } from 'vitest';
import { PacaiConversation, StreamParser, createCatalog, parse, toLang } from '../src/index.ts';
import type { UINode } from '../src/index.ts';

const catalog = createCatalog();
const CASES = 2500;
const block = (lines: string[]) => '```pacai-ui-lang view=v\n' + lines.join('\n') + '\n```';

function rng(seed: number) {
  let a = seed >>> 0;
  const r = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const n = (max: number) => Math.floor(r() * max);
  return { r, n, one: <T>(xs: T[]): T => xs[n(xs.length)], shuffle: <T>(xs: T[]): T[] => xs.map((x) => [r(), x] as const).sort((x, y) => x[0] - y[0]).map(([, x]) => x) };
}
type Rng = ReturnType<typeof rng>;

interface N { id: string; line: string; children: N[] | null }

function tree(z: Rng): N {
  let k = 0;
  const node = (level: number): N => {
    const id = `n${++k}`;
    if (level < 3 && k < 12 && z.r() < 0.35) {
      const line = z.r() < 0.5 ? `${id} Card "Tarjeta ${k}"` : `${id} Stack direction=vertical`;
      return { id, line, children: Array.from({ length: 1 + z.n(3) }, () => node(level + 1)) };
    }
    return { id, children: null, line: z.one([`${id} Text "Texto ${k}"`, `${id} Button "Ir ${k}" @press={"send":"ir_${k}"}`,
      `${id} Input "Campo ${k}" name=campo_${k}`, `${id} Table columns=[{"key":"a","label":"A"}] rows=[{"a":"${k}"}]`]) };
  };
  return { id: 'root', line: 'root Stack gap=medium', children: Array.from({ length: 1 + z.n(4) }, () => node(1)) };
}

const flatten = (n: N): N[] => [n, ...(n.children ?? []).flatMap(flatten)];
const flat = (n: N) => n.line + (n.children?.length ? ' > ' + n.children.map((h) => h.id).join(',') : '');
const withIndent = (n: N, level = 0): string[] => ['  '.repeat(level) + n.line, ...(n.children ?? []).flatMap((h) => withIndent(h, level + 1))];

/** Una línea con un error que el motor no puede reparar solo. */
function romper(line: string, z: Rng): string {
  const blancos = /^\s*/.exec(line)![0];
  const m = /^(\S+) (\S+)(.*?)( > .*)?$/.exec(line.trim())!;
  const [, id, comp, rest, children = ''] = m;
  return blancos + z.one([
    () => `${id} ${comp}${rest} foo=${children}`,                       // sin valor
    () => `${id} ${comp}${rest} nope=$x${children}`,                    // prop que no existe, con un enlace
    () => `${id} Widget${rest}${children}`,                             // componente que no existe
    () => `${id} ${comp.toLowerCase()}${rest}${children}`,              // en minúscula
    () => `${id} ${comp}${rest} suelto${children}`,                     // palabra suelta
    () => `${id} ${comp}${rest} x={"a":${children}`,                    // JSON sin cerrar
  ])();
}

/** Lo que podría contestar el modelo: las líneas pedidas, con o sin sangría, en otro orden, o el bloque entero. */
function reply(rotas: Set<string>, originales: string[], z: Rng): string[] {
  const requested = originales.filter((l) => rotas.has(l.trim().split(' ')[0]));
  return z.one([() => requested, () => requested.map((l) => l.trim()), () => z.shuffle(requested.map((l) => l.trim())),
    () => ['Here are the corrected lines.', ...requested.map((l) => l.trim())], () => originales])();
}

const screen = (conv: PacaiConversation) => Object.fromEntries(Object.entries(conv.screens.get('v')?.nodes ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)));
const byId = (nodes: UINode[]) => Object.fromEntries(nodes.map((n) => [n.id, n] as const).sort(([a], [b]) => (a < b ? -1 : 1)));
const idDe = (line: string) => line.trim().split(' ')[0].replace(/^-/, '');

function corrupt(lines: string[], z: Rng): { rotas: Set<string>; texto: string[] } {
  const candidates = lines.map((l, i) => [l, i] as const).filter(([l]) => !l.startsWith('-')).map(([, i]) => i);
  const picked = new Set(z.shuffle(candidates).slice(0, 1 + z.n(Math.min(3, candidates.length))));
  return { rotas: new Set([...picked].map((i) => idDe(lines[i]))), texto: lines.map((l, i) => (picked.has(i) ? romper(l, z) : l)) };
}

function check(conv: PacaiConversation, text: string[], rotas: Set<string>, originales: string[], expected: UINode[], z: Rng) {
  const [before] = conv.receiveAssistant(block(text));
  expect(before.errors.length).toBeGreaterThan(0);
  for (const id of rotas) expect(conv.retryRequest).toContain(`${id} (parent`);
  const answer = reply(rotas, originales, z);
  const [after] = conv.receiveRetry(z.r() < 0.2 ? answer.join('\n') : block(answer));
  expect(after.errors).toEqual([]);
  expect(screen(conv)).toEqual(byId(expected));
  for (const node of Object.values(conv.screens.get('v')!.nodes)) expect(catalog.nodeErrors(node)).toEqual([]);
  // Quien mezcla los parches llega a la misma pantalla.
  return [before, after];
}

const withFailure = (seed: number, detail: () => unknown, probe: () => void) => {
  try {
    probe();
  } catch (error) {
    throw new Error(`semilla ${seed}\n${JSON.stringify(detail(), null, 1)}\n${(error as Error).message}`);
  }
};

describe('reintento por parche al azar', () => {
  it.each([['con sangría', true], ['plana', false]] as const)(`un alta %s recupera la pantalla (${CASES} casos)`, (_, indent) => {
    for (let seed = 1; seed <= CASES; seed++) {
      const z = rng(seed);
      const root = tree(z);
      const originales = indent ? withIndent(root) : [flatten(root)[0], ...z.shuffle(flatten(root).slice(1))].map(flat);
      const { nodes, diagnostics } = parse(originales.join('\n'), catalog);
      expect(diagnostics).toEqual([]);
      const { rotas, texto: text } = corrupt(originales, z);
      withFailure(seed, () => ({ originales, texto: text }), () => {
        const conv = new PacaiConversation({ catalog, model: async () => '' });
        const blocks = check(conv, text, rotas, originales, nodes, z);
        const client = new Map<string, UINode>();
        for (const { data } of blocks) {
          if (data?.op === 'replace') client.clear();
          for (const n of data?.nodes ?? []) client.set(n.id, n);
          for (const id of data?.remove ?? []) client.delete(id);
        }
        expect(byId([...client.values()])).toEqual(byId(nodes));
      });
    }
  });

  it(`un cambio plano recupera la pantalla (${CASES} casos)`, () => {
    let done = 0;
    for (let seed = 1; seed <= CASES; seed++) {
      const z = rng(seed + 100_000);
      const root = tree(z);
      const base = withIndent(root);
      const fresh: N = structuredClone(root);
      let extra = 0;
      for (let k = 1 + z.n(3); k > 0; k--) {
        const all = flatten(fresh);
        const parent = z.one(all.filter((n) => n.children));
        const op = z.n(4);
        if (op === 0) {
          const id = `x${++extra}`;
          parent.children!.splice(z.n(parent.children!.length + 1), 0, { id, line: `${id} Text "Nuevo ${extra}"`, children: null });
        } else if (op === 1 && parent.children!.length > 1) parent.children!.splice(z.n(parent.children!.length), 1);
        else if (op === 2) parent.children = z.shuffle(parent.children!);
        else {
          const leaf = z.one(all.filter((n) => n !== fresh));
          leaf.line = leaf.children ? `${leaf.id} Card "Cambiada"` : `${leaf.id} Text "Cambiado"`;
        }
      }
      const before = new Map(flatten(root).map((n) => [n.id, flat(n)]));
      const originales = z.shuffle(flatten(fresh).filter((n) => before.get(n.id) !== flat(n)).map(flat));
      if (!originales.length) continue;
      done++;
      const { rotas, texto: text } = corrupt(originales, z);
      withFailure(seed, () => ({ base, originales, texto: text }), () => {
        const valid = new PacaiConversation({ catalog, model: async () => '' });
        valid.receiveAssistant(block(base));
        expect(valid.receiveAssistant(block(originales))[0].errors).toEqual([]);
        const conv = new PacaiConversation({ catalog, model: async () => '' });
        conv.receiveAssistant(block(base));
        const expected = Object.values(valid.screens.get('v')!.nodes);
        const [before] = check(conv, text, rotas, originales, expected, rng(seed));
        expect(before.data).toBeNull();           // un cambio es atómico: nada se aplica hasta que la corrección vale
      });
    }
    expect(done).toBeGreaterThan(2000);
  });

  it('todo lo que recuperaba compat 1.0 lo recupera la 1.2, con la respuesta que pide cada una', () => {
    for (let seed = 1; seed <= 800; seed++) {
      const z = rng(seed + 200_000);
      const root = tree(z);
      const indent = z.r() < 0.5;
      const originales = indent ? withIndent(root) : flatten(root).map(flat);
      const { rotas, texto: text } = corrupt(originales, z);
      const requested = originales.filter((l) => rotas.has(idDe(l)));
      const turn = (compat: '1.0' | '1.2', answer: string[]) => {
        const conv = new PacaiConversation({ catalog, compat, retry: true, model: async () => '' });
        conv.receiveAssistant(block(text));
        const [r] = conv.retryRequest === null ? [{ errors: ['sin petición'] }] : conv.receiveRetry(block(answer));
        return { errores: r.errors, texto: toLang(Object.values(conv.screens.get('v')?.nodes ?? {}), catalog).split('\n').sort() };
      };
      withFailure(seed, () => ({ originales, texto: text }), () => {
        const old = turn('1.0', indent ? originales : requested);
        const fresh = turn('1.2', requested);
        if (!old.errores.length) expect(fresh).toEqual(old);
        expect(fresh.errores).toEqual([]);
      });
    }
  });

  it('una línea partida se lee entera, al margen o con sangría, y no arrastra a las siguientes', () => {
    let rotas = 0;
    for (let seed = 1; seed <= 1200; seed++) {
      const z = rng(seed + 300_000);
      const root = tree(z);
      for (const n of flatten(root)) n.line = n.line.replace(/"(Tarjeta|Texto|Campo) /, `"$1 ${z.one(['del mes', 'de Banco Andino', 'con \\"comillas\\" dentro', '[uno] {dos}'])} `);
      const indent = z.r() < 0.5;
      const originales = indent ? withIndent(root) : flatten(root).map(flat);
      const { nodes, diagnostics } = parse(originales.join('\n'), catalog);
      expect(diagnostics).toEqual([]);
      const ids = new Set<string>();
      const text = originales.map((line) => {
        // Los huecos después del componente: dentro de un texto o entre props.
        const gaps = [...line.matchAll(/ /g)].map((m) => m.index!).filter((i) => i > line.search(/[A-Z]/));
        if (!gaps.length || z.r() < 0.6) return line;
        const id = idDe(line);
        ids.add(id);
        const cortes = z.shuffle(gaps).slice(0, 1 + z.n(2)).sort((a, b) => a - b);
        const chunks = cortes.map((c, i) => line.slice(i ? cortes[i - 1] + 1 : 0, c)).concat(line.slice(cortes[cortes.length - 1] + 1));
        return chunks.map((t, i) => (i ? ' '.repeat(z.one([0, 0, 2, 4, 8])) : '') + t).join('\n');
      });
      if (!ids.size) continue;
      withFailure(seed, () => ({ originales, texto: text }), () => {
        const lector = new StreamParser(catalog);
        const whole = text.join('\n');
        const vistos = new Map<string, UINode>();
        for (let i = 0; i < whole.length; i += 5) for (const p of lector.push(whole.slice(i, i + 5))) for (const n of p) vistos.set(n.id, n);
        const final = lector.close();
        expect(final.diagnostics).toEqual([]);
        expect(byId(final.nodes)).toEqual(byId(nodes));
        expect(lector.repairs.filter((r) => r.includes('iba partida'))).toHaveLength(ids.size);
        // El mismo corte, con una prop que no existe en la línea partida: se pide sólo esa y lo demás se conserva.
        const id = z.one([...ids]);
        const mala = text.map((l) => (idDe(l) === id && id !== 'root' ? l.replace(/^(\s*\S+ \S+)/, '$1 nope=$$x') : l));
        if (id === 'root' || /nope=\$x\s+["$]/.test(mala.join('\n'))) return;
        rotas++;
        const conv = new PacaiConversation({ catalog, model: async () => '' });
        conv.receiveAssistant(block(mala));
        expect(conv.retryRequest!.match(/^- /gm)).toHaveLength(1);
        const [r] = conv.receiveRetry(block([originales.find((l) => idDe(l) === id)!]));
        expect(r.errors).toEqual([]);
        expect(screen(conv)).toEqual(byId(nodes));
      });
    }
    expect(rotas).toBeGreaterThan(200);
  });

  it('un contenedor con sangría de más detrás de una hoja conserva a sus hijos', () => {
    let moved = 0;
    for (let seed = 1; seed <= CASES; seed++) {
      const z = rng(seed + 400_000);
      const root = tree(z);
      const originales = withIndent(root);
      const { nodes } = parse(originales.join('\n'), catalog);
      const boxes = flatten(root).flatMap((n) => (n.children ?? []).filter((h, i) => h.children && i > 0 && !n.children![i - 1].children).map((h) => h.id));
      if (!boxes.length) continue;
      moved++;
      const text = originales.map((l) => (boxes.includes(idDe(l)) && z.r() < 0.8 ? ' '.repeat(3 + z.n(6)) + l : l));
      withFailure(seed, () => ({ originales, texto: text }), () => {
        const lector = new StreamParser(catalog);
        const whole = text.join('\n');
        for (let i = 0; i < whole.length; i += 5) lector.push(whole.slice(i, i + 5));
        const final = lector.close();
        expect(final.diagnostics).toEqual([]);
        expect(byId(final.nodes)).toEqual(byId(nodes));
      });
    }
    expect(moved).toBeGreaterThan(500);
  });

  it('una prop que sobra o un id repetido no pierden nada ni llaman al modelo', () => {
    let repeats = 0;
    for (let seed = 1; seed <= CASES; seed++) {
      const z = rng(seed + 500_000);
      const root = tree(z);
      const { nodes } = parse(withIndent(root).join('\n'), catalog);
      const all = flatten(root).slice(1);
      const copy = new Map<string, string>();   // id nuevo → el que escribió el modelo
      if (all.length > 1 && z.r() < 0.7) {
        const k = 1 + z.n(all.length - 1);
        const other = all[z.n(k)];
        const withoutId = (n: N) => n.line.slice(n.id.length);
        // Dos contenedores iguales en todo menos en sus hijos son la misma línea: sus hijos se juntan.
        if (withoutId(other) !== withoutId(all[k])) {
          copy.set(all[k].id, other.id);
          repeats++;
        }
      }
      const text = withIndent(root).map((l) => {
        const written = copy.get(idDe(l));
        const line = written ? l.replace(/\S+/, written) : l;
        return z.r() < 0.4 ? line + z.one([' nope=1', ' color=azul', ' subtitulo="Más"', ' talla=[1,2]']) : line;
      });
      withFailure(seed, () => ({ texto: text }), () => {
        const conv = new PacaiConversation({ catalog, model: async () => '' });
        const [r] = conv.receiveAssistant(block(text));
        expect(r.errors).toEqual([]);
        expect(conv.retryRequest).toBeNull();
        const name = (id: string) => (copy.has(id) ? `${copy.get(id)}_2` : id);
        const expected = nodes.map((n) => ({ ...n, id: name(n.id), ...(n.children && { children: n.children.map(name) }) }));
        expect(screen(conv)).toEqual(byId(expected));
      });
    }
    expect(repeats).toBeGreaterThan(1000);
  });

  it('un cambio que olvida las listas de hijos no borra nada', () => {
    for (let seed = 1; seed <= CASES; seed++) {
      const z = rng(seed + 600_000);
      const root = tree(z);
      const all = flatten(root);
      const chosen = z.shuffle(all).slice(0, 1 + z.n(3));
      const text = chosen.map((n) => {
        n.line = n === root ? 'root Stack gap=small' : n.children ? `${n.id} Card "Cambiada"` : `${n.id} Text "Cambiado"`;
        return z.r() < 0.7 ? n.line : flat(n);
      });
      const base = tree(rng(seed + 600_000));
      withFailure(seed, () => ({ base: withIndent(base), texto: text }), () => {
        const conv = new PacaiConversation({ catalog, model: async () => '' });
        conv.receiveAssistant(block(withIndent(base)));
        expect(conv.receiveAssistant(block(text))[0].errors).toEqual([]);
        expect(screen(conv)).toEqual(byId(parse(withIndent(root).join('\n'), catalog).nodes));
      });
    }
  });

  it('el texto de una prop que sobra se ve, en pantallas nuevas y en cambios, y entero o a trozos da lo mismo', () => {
    let insideCount = 0;
    for (let seed = 1; seed <= CASES; seed++) {
      const z = rng(seed + 700_000);
      const root = tree(z);
      const texts: string[] = [];
      const de = (line: string) => {
        const text = `Suelto ${texts.length}`;
        texts.push(text);
        return `${line} ${z.one(['value', 'caption', 'mant_note', 'body'])}="${text}"`;
      };
      const lines = withIndent(root).map((l) => (/^\s*\w+ (?:Card|Stack)/.test(l) && z.r() < 0.5 ? de(l) : l));
      withFailure(seed, () => ({ lineas: lines }), () => {
        const conv = new PacaiConversation({ catalog, model: async () => '' });
        const [r] = conv.receiveAssistant(block(lines));
        expect(r.errors).toEqual([]);
        const custom = flatten(root).find((n) => n.children && n !== root);
        if (custom) expect(conv.receiveAssistant(block([de(custom.line)]))[0].errors).toEqual([]);
        const visto = JSON.stringify(screen(conv));
        const latest = texts.at(-1);
        for (const n of flatten(root)) expect(visto).toContain(`"${n.id}"`);
        for (const text of texts) if (text === latest || !custom) expect(visto).toContain(`"${text}"`);
        if (visto.includes('_value"')) insideCount++;
        const lector = new StreamParser(catalog);
        const whole = lines.join('\n') + '\n';
        for (let i = 0; i < whole.length;) {
          const k = 1 + z.n(12);
          lector.push(whole.slice(i, i + k));
          i += k;
        }
        const final = lector.close().nodes;
        expect(final).toEqual(parse(whole, catalog).nodes);
        for (const text of texts.slice(0, custom ? -1 : undefined)) expect(JSON.stringify(final)).toContain(`"${text}"`);
      });
    }
    expect(insideCount).toBeGreaterThan(100);
  });
});
