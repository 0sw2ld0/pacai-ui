// The 1.5 vectors pin the default behavior. The 1.4, 1.3, 1.2 and historical ones pin compatibility.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FILES_1_2, FILES_1_3, FILES_1_4, HISTORICAL_FILES, CASES, VECTOR_SETS, VECTORES_1_2, VECTORES_1_3, VECTORES_1_4, VECTORES_1_5, jsonFiles, generateGroup, serializeGroup,
} from '../../../conformance/generate.ts';

it('keeps the historical groups and those of 1.2, 1.3 and 1.4, and applies 1.5 to every case', () => {
  expect(jsonFiles(VECTOR_SETS)).toEqual(HISTORICAL_FILES);
  expect(jsonFiles(VECTORES_1_2)).toEqual(FILES_1_2);
  expect(jsonFiles(VECTORES_1_3)).toEqual(FILES_1_3);
  expect(jsonFiles(VECTORES_1_4)).toEqual(FILES_1_4);
  expect(jsonFiles(VECTORES_1_5)).toEqual(jsonFiles(CASES));
});

for (const [compat, folder] of [['1.0', VECTOR_SETS], ['1.2', VECTORES_1_2], ['1.3', VECTORES_1_3], ['1.4', VECTORES_1_4], ['1.5', VECTORES_1_5]] as const) {
  for (const name of jsonFiles(folder)) {
    const file = readFileSync(join(folder, name));
    const expected: Awaited<ReturnType<typeof generateGroup>> = JSON.parse(file.toString('utf8'));
    const generated = await generateGroup(join(CASES, name), compat);
    describe(`compat ${compat} · ${name}`, () => {
      expected.vectores.forEach((vector, index) => {
        it(vector.nombre, () => expect(generated.vectores[index]).toStrictEqual(vector));
      });
      it('reproduces the file byte for byte', () => {
        expect(Buffer.from(serializeGroup(generated), 'utf8').equals(file)).toBe(true);
      });
    });
  }
}
