// Random screens and changes, with a fixed seed: one or more lines are broken, the model replies with the originals and
// the final screen must be the one that would have come out right the first time.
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

/** A line with an error the engine cannot repair by itself. */
function breakLine(line: string, z: Rng): string {
  const blankLines = /^\s*/.exec(line)![0];
  const m = /^(\S+) (\S+)(.*?)( > .*)?$/.exec(line.trim())!;
  const [, id, comp, rest, children = ''] = m;
  return blankLines + z.one([
    () => `${id} ${comp}${rest} foo=${children}`,                       // no value
    () => `${id} ${comp}${rest} nope=$x${children}`,                    // prop that does not exist, with a binding
    () => `${id} Widget${rest}${children}`,                             // component that does not exist
    () => `${id} ${comp.toLowerCase()}${rest}${children}`,              // lowercase
    () => `${id} ${comp}${rest} suelto${children}`,                     // stray word
    () => `${id} ${comp}${rest} x={"a":${children}`,                    // unclosed JSON
  ])();
}

/** What the model might reply: the requested lines, with or without indent, in another order, or the whole block. */
function reply(broken: Set<string>, originals: string[], z: Rng): string[] {
  const requested = originals.filter((l) => broken.has(l.trim().split(' ')[0]));
  return z.one([() => requested, () => requested.map((l) => l.trim()), () => z.shuffle(requested.map((l) => l.trim())),
    () => ['Here are the corrected lines.', ...requested.map((l) => l.trim())], () => originals])();
}

const screen = (conv: PacaiConversation) => Object.fromEntries(Object.entries(conv.screens.get('v')?.nodes ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)));
const byId = (nodes: UINode[]) => Object.fromEntries(nodes.map((n) => [n.id, n] as const).sort(([a], [b]) => (a < b ? -1 : 1)));
const idOf = (line: string) => line.trim().split(' ')[0].replace(/^-/, '');

function corrupt(lines: string[], z: Rng): { broken: Set<string>; texto: string[] } {
  const candidates = lines.map((l, i) => [l, i] as const).filter(([l]) => !l.startsWith('-')).map(([, i]) => i);
  const picked = new Set(z.shuffle(candidates).slice(0, 1 + z.n(Math.min(3, candidates.length))));
  return { broken: new Set([...picked].map((i) => idOf(lines[i]))), texto: lines.map((l, i) => (picked.has(i) ? breakLine(l, z) : l)) };
}

function check(conv: PacaiConversation, text: string[], broken: Set<string>, originals: string[], expected: UINode[], z: Rng) {
  const [before] = conv.receiveAssistant(block(text));
  expect(before.errors.length).toBeGreaterThan(0);
  for (const id of broken) expect(conv.retryRequest).toContain(`${id} (parent`);
  const answer = reply(broken, originals, z);
  const [after] = conv.receiveRetry(z.r() < 0.2 ? answer.join('\n') : block(answer));
  expect(after.errors).toEqual([]);
  expect(screen(conv)).toEqual(byId(expected));
  for (const node of Object.values(conv.screens.get('v')!.nodes)) expect(catalog.nodeErrors(node)).toEqual([]);
  // Whoever merges the patches reaches the same screen.
  return [before, after];
}

const withFailure = (seed: number, detail: () => unknown, probe: () => void) => {
  try {
    probe();
  } catch (error) {
    throw new Error(`semilla ${seed}\n${JSON.stringify(detail(), null, 1)}\n${(error as Error).message}`);
  }
};

describe('random patch retry', () => {
  it.each([['con sangría', true], ['plana', false]] as const)(`a creation %s recovers the screen (${CASES} cases)`, (_, indent) => {
    for (let seed = 1; seed <= CASES; seed++) {
      const z = rng(seed);
      const root = tree(z);
      const originals = indent ? withIndent(root) : [flatten(root)[0], ...z.shuffle(flatten(root).slice(1))].map(flat);
      const { nodes, diagnostics } = parse(originals.join('\n'), catalog);
      expect(diagnostics).toEqual([]);
      const { broken: rotas, texto: text } = corrupt(originals, z);
      withFailure(seed, () => ({ originales: originals, texto: text }), () => {
        const conv = new PacaiConversation({ catalog, model: async () => '' });
        const blocks = check(conv, text, rotas, originals, nodes, z);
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

  it(`a flat change recovers the screen (${CASES} cases)`, () => {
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
      const originals = z.shuffle(flatten(fresh).filter((n) => before.get(n.id) !== flat(n)).map(flat));
      if (!originals.length) continue;
      done++;
      const { broken: rotas, texto: text } = corrupt(originals, z);
      withFailure(seed, () => ({ base, originales: originals, texto: text }), () => {
        const valid = new PacaiConversation({ catalog, model: async () => '' });
        valid.receiveAssistant(block(base));
        expect(valid.receiveAssistant(block(originals))[0].errors).toEqual([]);
        const conv = new PacaiConversation({ catalog, model: async () => '' });
        conv.receiveAssistant(block(base));
        const expected = Object.values(valid.screens.get('v')!.nodes);
        const [before] = check(conv, text, rotas, originals, expected, rng(seed));
        expect(before.data).toBeNull();           // a change is atomic: nothing is applied until the fix is valid
      });
    }
    expect(done).toBeGreaterThan(2000);
  });

  it('everything compat 1.0 recovered, 1.2 also recovers, with the reply each one asks for', () => {
    for (let seed = 1; seed <= 800; seed++) {
      const z = rng(seed + 200_000);
      const root = tree(z);
      const indent = z.r() < 0.5;
      const originals = indent ? withIndent(root) : flatten(root).map(flat);
      const { broken: rotas, texto: text } = corrupt(originals, z);
      const requested = originals.filter((l) => rotas.has(idOf(l)));
      const turn = (compat: '1.0' | '1.2', answer: string[]) => {
        const conv = new PacaiConversation({ catalog, compat, retry: true, model: async () => '' });
        conv.receiveAssistant(block(text));
        const [r] = conv.retryRequest === null ? [{ errors: ['sin petición'] }] : conv.receiveRetry(block(answer));
        return { errores: r.errors, texto: toLang(Object.values(conv.screens.get('v')?.nodes ?? {}), catalog).split('\n').sort() };
      };
      withFailure(seed, () => ({ originales: originals, texto: text }), () => {
        const old = turn('1.0', indent ? originals : requested);
        const fresh = turn('1.2', requested);
        if (!old.errores.length) expect(fresh).toEqual(old);
        expect(fresh.errores).toEqual([]);
      });
    }
  });

  it('a split line is read whole, at the margin or indented, and does not drag the following ones', () => {
    let broken = 0;
    for (let seed = 1; seed <= 1200; seed++) {
      const z = rng(seed + 300_000);
      const root = tree(z);
      for (const n of flatten(root)) n.line = n.line.replace(/"(Tarjeta|Texto|Campo) /, `"$1 ${z.one(['del mes', 'de Banco Andino', 'con \\"comillas\\" dentro', '[uno] {dos}'])} `);
      const indent = z.r() < 0.5;
      const originals = indent ? withIndent(root) : flatten(root).map(flat);
      const { nodes, diagnostics } = parse(originals.join('\n'), catalog);
      expect(diagnostics).toEqual([]);
      const ids = new Set<string>();
      const text = originals.map((line) => {
        // The gaps after the component: inside a text or between props.
        const gaps = [...line.matchAll(/ /g)].map((m) => m.index!).filter((i) => i > line.search(/[A-Z]/));
        if (!gaps.length || z.r() < 0.6) return line;
        const id = idOf(line);
        ids.add(id);
        const cuts = z.shuffle(gaps).slice(0, 1 + z.n(2)).sort((a, b) => a - b);
        const chunks = cuts.map((c, i) => line.slice(i ? cuts[i - 1] + 1 : 0, c)).concat(line.slice(cuts[cuts.length - 1] + 1));
        return chunks.map((t, i) => (i ? ' '.repeat(z.one([0, 0, 2, 4, 8])) : '') + t).join('\n');
      });
      if (!ids.size) continue;
      withFailure(seed, () => ({ originales: originals, texto: text }), () => {
        const reader = new StreamParser(catalog);
        const whole = text.join('\n');
        const vistos = new Map<string, UINode>();
        for (let i = 0; i < whole.length; i += 5) for (const p of reader.push(whole.slice(i, i + 5))) for (const n of p) vistos.set(n.id, n);
        const final = reader.close();
        expect(final.diagnostics).toEqual([]);
        expect(byId(final.nodes)).toEqual(byId(nodes));
        expect(reader.repairs.filter((r) => r.includes('iba partida'))).toHaveLength(ids.size);
        // The same cut, with a prop that does not exist in the split line: only that line is requested and the rest is kept.
        const id = z.one([...ids]);
        const bad = text.map((l) => (idOf(l) === id && id !== 'root' ? l.replace(/^(\s*\S+ \S+)/, '$1 nope=$$x') : l));
        if (id === 'root' || /nope=\$x\s+["$]/.test(bad.join('\n'))) return;
        broken++;
        const conv = new PacaiConversation({ catalog, model: async () => '' });
        conv.receiveAssistant(block(bad));
        expect(conv.retryRequest!.match(/^- /gm)).toHaveLength(1);
        const [r] = conv.receiveRetry(block([originals.find((l) => idOf(l) === id)!]));
        expect(r.errors).toEqual([]);
        expect(screen(conv)).toEqual(byId(nodes));
      });
    }
    expect(broken).toBeGreaterThan(200);
  });

  it('an over-indented container after a leaf keeps its children', () => {
    let moved = 0;
    for (let seed = 1; seed <= CASES; seed++) {
      const z = rng(seed + 400_000);
      const root = tree(z);
      const originals = withIndent(root);
      const { nodes } = parse(originals.join('\n'), catalog);
      const boxes = flatten(root).flatMap((n) => (n.children ?? []).filter((h, i) => h.children && i > 0 && !n.children![i - 1].children).map((h) => h.id));
      if (!boxes.length) continue;
      moved++;
      const text = originals.map((l) => (boxes.includes(idOf(l)) && z.r() < 0.8 ? ' '.repeat(3 + z.n(6)) + l : l));
      withFailure(seed, () => ({ originales: originals, texto: text }), () => {
        const reader = new StreamParser(catalog);
        const whole = text.join('\n');
        for (let i = 0; i < whole.length; i += 5) reader.push(whole.slice(i, i + 5));
        const final = reader.close();
        expect(final.diagnostics).toEqual([]);
        expect(byId(final.nodes)).toEqual(byId(nodes));
      });
    }
    expect(moved).toBeGreaterThan(500);
  });

  it('an extra prop or a repeated id loses nothing and does not call the model', () => {
    let repeats = 0;
    for (let seed = 1; seed <= CASES; seed++) {
      const z = rng(seed + 500_000);
      const root = tree(z);
      const { nodes } = parse(withIndent(root).join('\n'), catalog);
      const all = flatten(root).slice(1);
      const copy = new Map<string, string>();   // new id → the one the model wrote
      if (all.length > 1 && z.r() < 0.7) {
        const k = 1 + z.n(all.length - 1);
        const other = all[z.n(k)];
        const withoutId = (n: N) => n.line.slice(n.id.length);
        // Two containers equal in everything but their children are the same line: their children are merged.
        if (withoutId(other) !== withoutId(all[k])) {
          copy.set(all[k].id, other.id);
          repeats++;
        }
      }
      const text = withIndent(root).map((l) => {
        const written = copy.get(idOf(l));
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

  it('a change that forgets the child lists deletes nothing', () => {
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

  it('the text of an extra prop is shown, in new screens and in changes, and whole or in chunks gives the same', () => {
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
        const reader = new StreamParser(catalog);
        const whole = lines.join('\n') + '\n';
        for (let i = 0; i < whole.length;) {
          const k = 1 + z.n(12);
          reader.push(whole.slice(i, i + k));
          i += k;
        }
        const final = reader.close().nodes;
        expect(final).toEqual(parse(whole, catalog).nodes);
        for (const text of texts.slice(0, custom ? -1 : undefined)) expect(JSON.stringify(final)).toContain(`"${text}"`);
      });
    }
    expect(insideCount).toBeGreaterThan(100);
  });
});
