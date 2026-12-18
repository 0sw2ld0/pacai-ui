// Cambios parciales al azar: lo que se aplica es siempre una pantalla válida y deshacer devuelve la anterior.
import { describe, expect, it } from 'vitest';
import { PacaiConversation, createCatalog } from '../src/index.ts';
import type { UINode } from '../src/index.ts';

const catalog = createCatalog();
const SCREEN = 'root Stack\n  t Text "Title"\n  tab Table columns=[{"key":"k"},{"key":"v"}] rows=[{"k":"a","v":"1"},{"k":"b","v":"2"},{"k":"c","v":"2"}]\n'
  + '  c1 Card "One"\n    x Text "x"\n    y Text "y"\n    c2 Card "Two"\n      z Button "z" @press={"send":"z"}\n  l List items=[{"id":"i1","title":"A"}]\n'
  + '  f Form "Send" @submit={"send":"f","with":["n"]}\n    n Input "N" name=n';
const block = (text: string) => '```pacai-ui-lang view=p\n' + text + '\n```';

function rng(seed: number) {
  let s = seed;
  const num = (n: number) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * n); };
  return { num, de: <T>(xs: readonly T[]): T => xs[num(xs.length)] };
}

function line({ num, de }: ReturnType<typeof rng>, k: number): string {
  const ids = ['root', 't', 'tab', 'c1', 'x', 'y', 'c2', 'z', 'l', 'f', 'n', `n${k}`, `n${k - 1}`, 'nada'];
  const id = de(ids);
  const slot = `${de(['after', 'before', 'in'])}=${de(ids)}`;
  const row = de(['a', 'b', 'c', 'i1', '2', 'zz']);
  switch (num(16)) {
    case 0: return `${id} "t${k}"`;
    case 1: return `${id} ${slot}`;
    case 2: return `-${id}`;
    case 3: return `n${k} ${de(['Text "n"', 'Card "n"', 'Stack', 'Button "b"'])} ${slot}`;
    case 4: return `tab["${row}"] v="${k}"`;
    case 5: return `${de(['tab', 'l'])}["${row}"] remove`;
    case 6: return `tab[+] k="r${k}" v="${k}"${de(['', ' after="a"', ' before="b"'])}`;
    case 7: return `l[+] title="r${k}"`;
    case 8: return `${id} > ${de(ids)},${de(ids)}`;
    case 9: return `  n${k} Text "con sangría"`;
    case 10: return `${id} Card "entera" > ${de(ids)}`;
    case 11: return `${id} variant=${de(['primary', 'null', 'purple', '"'])}`;
    case 12: return `tab["${row}"] ${slot}`;
    case 13: return de(['undo', id, `${id} remove`, 'Here is the change.', `${id}[`, `${id}[""]`, '> a', 'after=x', `${id} @press=null`, `-${id}, -${de(ids)}`]);
    case 14: return `${id} gap=small ${slot}`;
    default: return `tab["${row}"]`;
  }
}

function check(nodes: Record<string, UINode>) {
  const vistos = new Set<string>();
  const ve = (id: string) => {
    expect(vistos.has(id), `${id} dos veces`).toBe(false);
    vistos.add(id);
    expect(nodes[id], `${id} no está`).toBeDefined();
    expect(catalog.nodeErrors(nodes[id])).toEqual([]);
    for (const h of nodes[id].children ?? []) ve(h);
  };
  ve('root');
  expect([...vistos].sort()).toEqual(Object.keys(nodes).sort());
}

describe('cambios parciales al azar', () => {
  it('deja siempre una pantalla válida y deshacer la devuelve', () => {
    let appliedBlocks = 0;
    for (let seed = 1; seed <= 1500; seed++) {
      const r = rng(seed * 7919);
      const conv = new PacaiConversation({ catalog, model: async () => '' });
      conv.receiveAssistant(block(SCREEN));
      const stack: string[] = [];
      for (let step = 0; step < 4; step++) {
        const before = JSON.stringify(conv.screens.get('p')!.nodes);
        const text = Array.from({ length: 1 + r.num(4) }, (_, k) => line(r, step * 10 + k)).filter((l) => l !== 'undo').join('\n');
        let [b] = conv.receiveAssistant(block(text));
        if (b.data === null && conv.retryRequest !== null) [b] = conv.receiveRetry(block(line(r, step * 10 + 5)));
        const now = conv.screens.get('p')!.nodes;
        check(now);
        if (b.data === null) {
          expect(JSON.stringify(now), text).toBe(before);
          continue;
        }
        appliedBlocks++;
        if (b.data.nodes.length || b.data.remove) stack.push(before);
      }
      const other = PacaiConversation.fromJSON(JSON.parse(JSON.stringify(conv.toJSON())), { catalog, model: async () => '' });
      for (const before of stack.reverse()) {
        expect(other.receiveAssistant(block('undo'))[0].errors).toEqual([]);
        expect(JSON.stringify(other.screens.get('p')!.nodes)).toBe(before);
      }
      expect(other.screens.canUndo()).toBe(false);
    }
    expect(appliedBlocks).toBeGreaterThan(1500);
  }, 60_000);
});
