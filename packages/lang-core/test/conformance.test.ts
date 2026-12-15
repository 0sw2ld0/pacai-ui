// Los vectores 1.5 fijan el comportamiento predeterminado. Los de 1.4, 1.3, 1.2 y los históricos fijan la compatibilidad.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ARCHIVOS_1_2, ARCHIVOS_1_3, ARCHIVOS_1_4, ARCHIVOS_HISTORICOS, CASOS, VECTORES, VECTORES_1_2, VECTORES_1_3, VECTORES_1_4, VECTORES_1_5, ficherosJson, generarGrupo, serializarGrupo,
} from '../../../conformance/generar.ts';

it('conserva los grupos históricos, los de 1.2, 1.3 y 1.4, y aplica 1.5 a todos los casos', () => {
  expect(ficherosJson(VECTORES)).toEqual(ARCHIVOS_HISTORICOS);
  expect(ficherosJson(VECTORES_1_2)).toEqual(ARCHIVOS_1_2);
  expect(ficherosJson(VECTORES_1_3)).toEqual(ARCHIVOS_1_3);
  expect(ficherosJson(VECTORES_1_4)).toEqual(ARCHIVOS_1_4);
  expect(ficherosJson(VECTORES_1_5)).toEqual(ficherosJson(CASOS));
});

for (const [compat, carpeta] of [['1.0', VECTORES], ['1.2', VECTORES_1_2], ['1.3', VECTORES_1_3], ['1.4', VECTORES_1_4], ['1.5', VECTORES_1_5]] as const) {
  for (const nombre of ficherosJson(carpeta)) {
    const archivo = readFileSync(join(carpeta, nombre));
    const esperado: Awaited<ReturnType<typeof generarGrupo>> = JSON.parse(archivo.toString('utf8'));
    const generado = await generarGrupo(join(CASOS, nombre), compat);
    describe(`compat ${compat} · ${nombre}`, () => {
      esperado.vectores.forEach((vector, indice) => {
        it(vector.nombre, () => expect(generado.vectores[indice]).toStrictEqual(vector));
      });
      it('reproduce el archivo byte por byte', () => {
        expect(Buffer.from(serializarGrupo(generado), 'utf8').equals(archivo)).toBe(true);
      });
    });
  }
}
