// Un modelo que se atasca puede dejar miles de líneas en blanco detrás de la pantalla. Se lee igual, y sin bloquear la app.
import { expect, test } from 'vitest';
import { PacaiConversation, createCatalog } from '../src/index.ts';

const SCREEN = '```pacai-ui-lang view=v\nroot Stack\n  a Text "Hola"\n```\n';

test.each([['detrás de la pantalla', SCREEN, 1], ['detrás de una línea suelta', 'Aquí va:\n', 0]])('miles de líneas en blanco %s', async (_, start, vistas) => {
  const text = start + ' \n\n'.repeat(4000);
  const conv = new PacaiConversation({ catalog: createCatalog(), async *model() {
    for (let i = 0; i < text.length; i += 60) yield text.slice(i, i + 60);
  } });
  const before = performance.now();
  const turn = await conv.say('Hola.');
  expect(performance.now() - before).toBeLessThan(8000);       // antes, más de un minuto
  expect(turn.applied).toHaveLength(vistas);
  expect(turn.applied.flatMap((a) => a.errors)).toEqual([]);
}, 120_000);
