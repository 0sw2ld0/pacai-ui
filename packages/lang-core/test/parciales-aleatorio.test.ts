// Cambios parciales al azar: lo que se aplica es siempre una pantalla válida y deshacer devuelve la anterior.
import { describe, expect, it } from 'vitest';
import { PacaiConversation, createCatalog } from '../src/index.ts';
import type { UINode } from '../src/index.ts';

const catalog = createCatalog();
const PANTALLA = 'root Stack\n  t Text "Title"\n  tab Table columns=[{"key":"k"},{"key":"v"}] rows=[{"k":"a","v":"1"},{"k":"b","v":"2"},{"k":"c","v":"2"}]\n'
  + '  c1 Card "One"\n    x Text "x"\n    y Text "y"\n    c2 Card "Two"\n      z Button "z" @press={"send":"z"}\n  l List items=[{"id":"i1","title":"A"}]\n'
  + '  f Form "Send" @submit={"send":"f","with":["n"]}\n    n Input "N" name=n';
const bloque = (texto: string) => '```pacai-ui-lang view=p\n' + texto + '\n```';

function azar(semilla: number) {
  let s = semilla;
  const num = (n: number) => { s = (s * 1103515245 + 12345) % 2147483648; return Math.floor((s / 2147483648) * n); };
  return { num, de: <T>(xs: readonly T[]): T => xs[num(xs.length)] };
}

function linea({ num, de }: ReturnType<typeof azar>, k: number): string {
  const ids = ['root', 't', 'tab', 'c1', 'x', 'y', 'c2', 'z', 'l', 'f', 'n', `n${k}`, `n${k - 1}`, 'nada'];
  const id = de(ids);
  const sitio = `${de(['after', 'before', 'in'])}=${de(ids)}`;
  const fila = de(['a', 'b', 'c', 'i1', '2', 'zz']);
  switch (num(16)) {
    case 0: return `${id} "t${k}"`;
    case 1: return `${id} ${sitio}`;
    case 2: return `-${id}`;
    case 3: return `n${k} ${de(['Text "n"', 'Card "n"', 'Stack', 'Button "b"'])} ${sitio}`;
    case 4: return `tab["${fila}"] v="${k}"`;
    case 5: return `${de(['tab', 'l'])}["${fila}"] remove`;
    case 6: return `tab[+] k="r${k}" v="${k}"${de(['', ' after="a"', ' before="b"'])}`;
    case 7: return `l[+] title="r${k}"`;
    case 8: return `${id} > ${de(ids)},${de(ids)}`;
    case 9: return `  n${k} Text "con sangría"`;
    case 10: return `${id} Card "entera" > ${de(ids)}`;
    case 11: return `${id} variant=${de(['primary', 'null', 'purple', '"'])}`;
    case 12: return `tab["${fila}"] ${sitio}`;
    case 13: return de(['undo', id, `${id} remove`, 'Here is the change.', `${id}[`, `${id}[""]`, '> a', 'after=x', `${id} @press=null`, `-${id}, -${de(ids)}`]);
    case 14: return `${id} gap=small ${sitio}`;
    default: return `tab["${fila}"]`;
  }
}

function comprobar(nodos: Record<string, UINode>) {
  const vistos = new Set<string>();
  const ve = (id: string) => {
    expect(vistos.has(id), `${id} dos veces`).toBe(false);
    vistos.add(id);
    expect(nodos[id], `${id} no está`).toBeDefined();
    expect(catalog.nodeErrors(nodos[id])).toEqual([]);
    for (const h of nodos[id].children ?? []) ve(h);
  };
  ve('root');
  expect([...vistos].sort()).toEqual(Object.keys(nodos).sort());
}

describe('cambios parciales al azar', () => {
  it('deja siempre una pantalla válida y deshacer la devuelve', () => {
    let aplicados = 0;
    for (let semilla = 1; semilla <= 1500; semilla++) {
      const r = azar(semilla * 7919);
      const conv = new PacaiConversation({ catalog, model: async () => '' });
      conv.receiveAssistant(bloque(PANTALLA));
      const pila: string[] = [];
      for (let paso = 0; paso < 4; paso++) {
        const antes = JSON.stringify(conv.screens.get('p')!.nodes);
        const texto = Array.from({ length: 1 + r.num(4) }, (_, k) => linea(r, paso * 10 + k)).filter((l) => l !== 'undo').join('\n');
        let [b] = conv.receiveAssistant(bloque(texto));
        if (b.data === null && conv.retryRequest !== null) [b] = conv.receiveRetry(bloque(linea(r, paso * 10 + 5)));
        const ahora = conv.screens.get('p')!.nodes;
        comprobar(ahora);
        if (b.data === null) {
          expect(JSON.stringify(ahora), texto).toBe(antes);
          continue;
        }
        aplicados++;
        if (b.data.nodes.length || b.data.remove) pila.push(antes);
      }
      const otra = PacaiConversation.fromJSON(JSON.parse(JSON.stringify(conv.toJSON())), { catalog, model: async () => '' });
      for (const antes of pila.reverse()) {
        expect(otra.receiveAssistant(bloque('undo'))[0].errors).toEqual([]);
        expect(JSON.stringify(otra.screens.get('p')!.nodes)).toBe(antes);
      }
      expect(otra.screens.canUndo()).toBe(false);
    }
    expect(aplicados).toBeGreaterThan(1500);
  }, 60_000);
});
