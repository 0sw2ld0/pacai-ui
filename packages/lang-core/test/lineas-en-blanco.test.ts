// A model that gets stuck may leave thousands of blank lines after the screen. It reads the same, without blocking the app.
import { expect, test } from 'vitest';
import { PacaiConversation, createCatalog } from '../src/index.ts';

const SCREEN = '```pacai-ui-lang view=v\nroot Stack\n  a Text "Hola"\n```\n';

test.each([['detrás de la pantalla', SCREEN, 1], ['detrás de una línea suelta', 'Aquí va:\n', 0]])('thousands of blank lines %s', async (_, start, vistas) => {
  const text = start + ' \n\n'.repeat(4000);
  const conv = new PacaiConversation({ catalog: createCatalog(), async *model() {
    for (let i = 0; i < text.length; i += 60) yield text.slice(i, i + 60);
  } });
  const before = performance.now();
  const turn = await conv.say('Hola.');
  expect(performance.now() - before).toBeLessThan(8000);       // before, over a minute
  expect(turn.applied).toHaveLength(vistas);
  expect(turn.applied.flatMap((a) => a.errors)).toEqual([]);
}, 120_000);
