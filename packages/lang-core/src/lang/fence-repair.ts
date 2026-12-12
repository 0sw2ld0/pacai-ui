import type { LanguageVersion, ReaderCompatibility } from '../types.ts';
import { Catalogo } from './catalog.ts';
import { setKey } from './py.ts';
import { FENCE_REPAIR_11 } from './tools.ts';
import { ErrorDeLinea, fichas, leerLinea, nodoDe } from './ui-lang.ts';

type FenceAttrs = Record<string, string | boolean>;
// El nombre acaba en un espacio o en el fin de línea: «***pacai-ui-lang*** es…» nombra el formato, no abre un bloque.
const OPEN = /^\s*(```|~~~|:::|\*\*\*)(pacai-ui[A-Za-z0-9_.-]*)(?=\s|$)(.*)$/;
const EXACT = new Set(['pacai-ui', 'pacai-ui-lang', 'pacai-ui-lang-1.1']);
let base: Catalogo | undefined;

export interface RepairedFence {
  marker: string;
  attrs: FenceAttrs;
  inline: string;
  version: LanguageVersion;
}

export function repairedFence(line: string, catalog?: Catalogo, allow11 = false): RepairedFence | null {
  const open = OPEN.exec(line.trimEnd());
  if (!open) return null;
  const [, marker, name, tail] = open;
  const attrs: FenceAttrs = {};
  const pairs = /\s+([a-z_]+)=(\S+)/y;
  let end = 0;
  for (let pair = pairs.exec(tail); pair; pair = pairs.exec(tail)) {
    // Conserva el mismo tratamiento de atributos que las aperturas canónicas.
    setKey(attrs, pair[1], pair[2]);
    end = pairs.lastIndex;
  }
  const inline = tail.slice(end).trim();
  if (!inline && EXACT.has(name)) return null;
  const version = name.endsWith('-1.1') && allow11 && catalog && Object.keys(catalog.tools).length ? '1.1' : '1.0';
  const canonical = version === '1.1' ? 'pacai-ui-lang-1.1' : 'pacai-ui-lang';
  attrs.lang = true;
  if (version === '1.1') attrs.lang11 = true;
  if (name === 'pacai-ui-1.1' && version === '1.1') attrs.alias11 = true;
  else if (name !== canonical) attrs.fenceRepair = `${name} → ${canonical}`;
  if (inline) attrs.inlineNode = true;
  return { marker, attrs, inline, version };
}

export function isFenceNode(line: string, version: LanguageVersion, catalog?: Catalogo): boolean {
  try {
    const actual = (catalog ?? (base = base ?? new Catalogo())).forVersion(version);
    const node = leerLinea(line);
    if (node.tipo !== 'alta') return false;
    nodoDe(node, actual, fichas(actual), { reparaciones: [] });
    return true;
  } catch (error) {
    if (error instanceof ErrorDeLinea) return false;
    throw error;
  }
}

export function fenceRepairs(attrs: FenceAttrs | null | undefined, compat: ReaderCompatibility = '1.2'): string[] {
  const notes: string[] = [];
  if (attrs?.alias11 === true && attrs.lang11 === true) notes.push(FENCE_REPAIR_11);
  if (compat === '1.0') return notes;
  if (typeof attrs?.fenceRepair === 'string') notes.push(attrs.fenceRepair);
  if (attrs?.inlineNode === true) notes.push('El primer nodo iba pegado a la valla.');
  return notes;
}
