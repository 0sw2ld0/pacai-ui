import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Necesita el lector de lang-core (StreamParser); mientras el núcleo no lo exporte, se salta.
const ready = existsSync(fileURLToPath(new URL('../../lang-core/src/index.ts', import.meta.url)));

const SCREEN = [
  'root Stack gap=medium',
  '  title Text "Open tickets" style=title',
  '  q Input "Search" name=q',
  '  list List items=[{"id":"t1","title":"Login fails"},{"id":"t2","title":"Refund"}] search=$q @item_press={"send":"open_ticket"}',
  '',
].join('\n');

describe.skipIf(!ready)('PacaiStream (con el StreamParser de lang-core)', async () => {
  const core = ready ? await import('@pacai-ui/lang-core') : null;
  const { PacaiStream } = await import('../src/usePacaiStream');

  it('a trozos crece y al cerrar queda la foto final', () => {
    const catalog = core!.createCatalog();
    const stream = new PacaiStream(catalog);
    const sizes: number[] = [];
    for (const ch of SCREEN) {
      stream.push(ch);
      sizes.push(stream.snapshot.nodes.length);
    }
    expect(sizes.every((n, i) => i === 0 || n >= sizes[i - 1])).toBe(true);
    const { nodes, diagnostics } = stream.close();
    expect(diagnostics).toEqual([]);
    expect(nodes.map((n) => n.id).sort()).toEqual(['list', 'q', 'root', 'title']);
    expect(stream.snapshot.done).toBe(true);
    expect(stream.snapshot.nodeMap.root.children).toEqual(['title', 'q', 'list']);
  });

  it('con fenced lee el bloque dentro de la respuesta entera', () => {
    const stream = new PacaiStream(core!.createCatalog(), { fenced: true });
    const answer = 'Sure:\n```pacai-ui-lang view=tickets\n' + SCREEN + '```\nDone.\n';
    for (const ch of answer) stream.push(ch);
    stream.close();
    expect(stream.snapshot.attrs).toMatchObject({ view: 'tickets', lang: true });
    expect(stream.snapshot.text).toBe('Sure:\nDone.\n');
    expect(stream.snapshot.nodes).toHaveLength(4);
  });

  it('parseMessage aplica cada bloque a Screens', async () => {
    const { parseMessage } = await import('../src/message');
    const screens = new core!.Screens(core!.createCatalog());
    const parts = parseMessage('Sure:\n```pacai-ui-lang view=tickets\n' + SCREEN + '```\n', screens);
    expect(parts[0]).toEqual({ type: 'text', text: expect.stringContaining('Sure:') });
    const ui = parts.find((p) => p.type === 'ui');
    expect(ui && ui.type === 'ui' && Object.keys(ui.nodes).sort()).toEqual(['list', 'q', 'root', 'title']);
  });
});
