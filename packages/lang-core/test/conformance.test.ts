// Los archivos históricos de 1.0 son normativos junto con spec/. El generador sólo recibe los casos de entrada.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ARCHIVOS_1_0, CASOS, REFERENCIA_1_0, VECTORES, ficherosJson, generarGrupo, serializarGrupo,
} from '../../../conformance/generar.ts';

const archivos = ficherosJson(VECTORES);

it('cada grupo de vectores tiene un archivo de casos', () => {
  expect(archivos).toEqual(expect.arrayContaining([...ARCHIVOS_1_0]));
  expect(ficherosJson(CASOS)).toEqual(archivos);
});

for (const nombre of archivos) {
  const historico = readFileSync(join(VECTORES, nombre));
  const esperado: Awaited<ReturnType<typeof generarGrupo>> = JSON.parse(historico.toString('utf8'));
  const esHistorico = ARCHIVOS_1_0.some((archivo) => archivo === nombre);
  const generado = await generarGrupo(join(CASOS, nombre), esHistorico ? REFERENCIA_1_0 : undefined);
  describe(nombre, () => {
    esperado.vectores.forEach((vector, indice) => {
      it(vector.nombre, () => expect(generado.vectores[indice]).toStrictEqual(vector));
    });
    it('reproduce el archivo byte por byte', () => {
      expect(Buffer.from(serializarGrupo(generado), 'utf8').equals(historico)).toBe(true);
    });
  });
}
