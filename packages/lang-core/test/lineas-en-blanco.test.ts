// Un modelo que se atasca puede dejar miles de líneas en blanco detrás de la pantalla. Se lee igual, y sin bloquear la app.
import { expect, test } from 'vitest';
import { PacaiConversation, createCatalog } from '../src/index.ts';

const PANTALLA = '```pacai-ui-lang view=v\nroot Stack\n  a Text "Hola"\n```\n';

test.each([['detrás de la pantalla', PANTALLA, 1], ['detrás de una línea suelta', 'Aquí va:\n', 0]])('miles de líneas en blanco %s', async (_, inicio, vistas) => {
  const texto = inicio + ' \n\n'.repeat(4000);
  const conv = new PacaiConversation({ catalog: createCatalog(), async *model() {
    for (let i = 0; i < texto.length; i += 60) yield texto.slice(i, i + 60);
  } });
  const antes = performance.now();
  const turno = await conv.say('Hola.');
  expect(performance.now() - antes).toBeLessThan(8000);       // antes, más de un minuto
  expect(turno.applied).toHaveLength(vistas);
  expect(turno.applied.flatMap((a) => a.errors)).toEqual([]);
}, 120_000);
