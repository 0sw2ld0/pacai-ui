// Los vectores 1.2 fijan el comportamiento predeterminado y los históricos fijan la compatibilidad.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ARCHIVOS_HISTORICOS, CASOS, VECTORES, VECTORES_1_2, ficherosJson, generarGrupo, serializarGrupo,
} from '../../../conformance/generar.ts';

it('conserva los grupos históricos y aplica 1.2 a todos los casos', () => {
  expect(ficherosJson(VECTORES)).toEqual(ARCHIVOS_HISTORICOS);
  expect(ficherosJson(VECTORES_1_2)).toEqual(ficherosJson(CASOS));
});

for (const [compat, carpeta] of [['1.0', VECTORES], ['1.2', VECTORES_1_2]] as const) {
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
