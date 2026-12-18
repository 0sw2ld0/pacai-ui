// Los vectores 1.5 fijan el comportamiento predeterminado. Los de 1.4, 1.3, 1.2 y los históricos fijan la compatibilidad.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FILES_1_2, FILES_1_3, FILES_1_4, HISTORICAL_FILES, CASES, VECTORES, VECTORES_1_2, VECTORES_1_3, VECTORES_1_4, VECTORES_1_5, jsonFiles, generateGroup, serializeGroup,
} from '../../../conformance/generar.ts';

it('conserva los grupos históricos, los de 1.2, 1.3 y 1.4, y aplica 1.5 a todos los casos', () => {
  expect(jsonFiles(VECTORES)).toEqual(HISTORICAL_FILES);
  expect(jsonFiles(VECTORES_1_2)).toEqual(FILES_1_2);
  expect(jsonFiles(VECTORES_1_3)).toEqual(FILES_1_3);
  expect(jsonFiles(VECTORES_1_4)).toEqual(FILES_1_4);
  expect(jsonFiles(VECTORES_1_5)).toEqual(jsonFiles(CASES));
});

for (const [compat, folder] of [['1.0', VECTORES], ['1.2', VECTORES_1_2], ['1.3', VECTORES_1_3], ['1.4', VECTORES_1_4], ['1.5', VECTORES_1_5]] as const) {
  for (const name of jsonFiles(folder)) {
    const file = readFileSync(join(folder, name));
    const expected: Awaited<ReturnType<typeof generateGroup>> = JSON.parse(file.toString('utf8'));
    const generated = await generateGroup(join(CASES, name), compat);
    describe(`compat ${compat} · ${name}`, () => {
      expected.vectores.forEach((vector, index) => {
        it(vector.nombre, () => expect(generated.vectores[index]).toStrictEqual(vector));
      });
      it('reproduce el archivo byte por byte', () => {
        expect(Buffer.from(serializeGroup(generated), 'utf8').equals(file)).toBe(true);
      });
    });
  }
}
