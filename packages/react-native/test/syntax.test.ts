import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Las apps leen los paquetes desde su código con el Babel que traigan. El preset del CLI de React Native
// (@react-native/babel-preset) no transforma `export * as x from`, así que esa sintaxis rompe el bundle.
const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function ficheros(carpeta: string): string[] {
  return readdirSync(carpeta).flatMap((n) => {
    const ruta = join(carpeta, n);
    return statSync(ruta).isDirectory() ? ficheros(ruta) : /\.(ts|tsx)$/.test(n) ? [ruta] : [];
  });
}

describe('sintaxis que entiende cualquier Babel de React Native', () => {
  for (const paquete of ['lang-core', 'react-native', 'react-shared']) {
    it(`${paquete} no usa export * as`, () => {
      const malos = ficheros(join(RAIZ, paquete, 'src')).filter((f) => /export\s*\*\s*as\s/.test(readFileSync(f, 'utf-8')));
      expect(malos).toEqual([]);
    });
  }

  // El validador corre muchas veces por pantalla. El preset envuelve cada vuelta de un bucle de un generador en otro
  // generador, y eso hacía la lectura varias veces más lenta en las apps.
  it('el validador de lang-core no usa generadores', () => {
    const codigo = readFileSync(join(RAIZ, 'lang-core', 'src', 'lang', 'schema.ts'), 'utf-8');
    expect(codigo).not.toMatch(/function\s*\*|^\s*(private\s+|static\s+)*\*\s*\w+\s*\(|yield/m);
  });
});
