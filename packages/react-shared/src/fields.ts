import type { Json, UINode } from '@pacai-ui/lang-core';
import { MAX_DEPTH, cellText, textOf } from '@pacai-ui/lang-core';
import type { PacaiScreenApi } from './types.ts';

function isEmpty(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === 'string' && !value.trim())
    || (Array.isArray(value) && value.length === 0);
}

/** Si a un `Form` le falta algún campo obligatorio que se ve (uno escondido con `si` no bloquea el envío). */
export function missingRequired(form: UINode, screen: PacaiScreenApi): string[] {
  const missing: string[] = [];
  const seen = new Set<string>();
  const walk = (node: UINode | undefined, depth: number) => {
    if (!node || depth > MAX_DEPTH || seen.has(node.id) || !screen.isVisible(node)) return;
    seen.add(node.id);
    const p = node.props ?? {};
    if ((node.component === 'Input' || node.component === 'Select') && p.required === true
      && typeof p.name === 'string' && isEmpty(screen.state[p.name])) {
      missing.push(p.name);
    }
    for (const id of node.children ?? []) walk(screen.nodes[id], depth + 1);
  };
  walk(form, 0);
  return missing;
}

type Option = { value: Json; label: string };

export function optionsOf(value: unknown): Option[] {
  if (!Array.isArray(value)) return [];
  return value.filter((o) => typeof o === 'object' && o !== null && !Array.isArray(o))
    .map((o) => {
      const opt = o as Record<string, Json>;
      return { value: opt.value ?? null, label: textOf(opt.label) || cellText(opt.value) };
    });
}

export function same(a: unknown, b: unknown): boolean {
  if (typeof a === 'string' && typeof b === 'string') return a.normalize('NFC') === b.normalize('NFC');
  return a === b;
}
