import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Apps read the packages from their source with whatever Babel they ship. The React Native CLI preset
// (@react-native/babel-preset) does not transform `export * as x from`, so that syntax breaks the bundle.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function files(folder: string): string[] {
  return readdirSync(folder).flatMap((n) => {
    const filePath = join(folder, n);
    return statSync(filePath).isDirectory() ? files(filePath) : /\.(ts|tsx)$/.test(n) ? [filePath] : [];
  });
}

describe('syntax that any React Native Babel understands', () => {
  for (const pkg of ['lang-core', 'react-native', 'react-shared']) {
    it(`${pkg} does not use export * as`, () => {
      const badItems = files(join(ROOT, pkg, 'src')).filter((f) => /export\s*\*\s*as\s/.test(readFileSync(f, 'utf-8')));
      expect(badItems).toEqual([]);
    });
  }

  // The validator runs many times per screen. The preset wraps each iteration of a generator's loop in another
  // generator, and that made reading several times slower in the apps.
  it('the lang-core validator does not use generators', () => {
    const code = readFileSync(join(ROOT, 'lang-core', 'src', 'lang', 'schema.ts'), 'utf-8')
      .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/function\s*\*|^\s*(private\s+|static\s+)*\*\s*\w+\s*\(|yield/m);
  });
});
