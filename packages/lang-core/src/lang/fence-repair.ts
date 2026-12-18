import type { LanguageVersion, ReaderCompatibility } from '../types.ts';
import { CatalogCore } from './catalog.ts';
import { partials } from './parcial.ts';
import { setKey, stripMarks } from './py.ts';
import { FENCE_REPAIR_11 } from './tools.ts';
import { LineError, cards, readLine, nodeFromLine } from './ui-lang.ts';

type FenceAttrs = Record<string, string | boolean>;
// The name ends at a space or at the end of the line: «***pacai-ui-lang*** es…» names the format, it does not open
// a block.
const OPEN = /^\s*(```|~~~|:::|\*\*\*)(pacai-ui[A-Za-z0-9_.-]*)(?=\s|$)(.*)$/;
const EXACT = new Set(['pacai-ui', 'pacai-ui-lang', 'pacai-ui-lang-1.1']);
let base: CatalogCore | undefined;

export interface RepairedFence {
  marker: string;
  attrs: FenceAttrs;
  inline: string;
  version: LanguageVersion;
}

export function repairedFence(line: string, catalog?: CatalogCore, allow11 = false): RepairedFence | null {
  const open = OPEN.exec(line.trimEnd());
  if (!open) return null;
  const [, marker, name, tail] = open;
  const attrs: FenceAttrs = {};
  const pairs = /\s+([a-z_]+)=(\S+)/y;
  let end = 0;
  for (let pair = pairs.exec(tail); pair; pair = pairs.exec(tail)) {
    // Keeps the same attribute handling as canonical openings.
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

export function isFenceNode(line: string, version: LanguageVersion, catalog?: CatalogCore): boolean {
  try {
    const current = (catalog ?? (base = base ?? new CatalogCore())).forVersion(version);
    const node = readLine(line);
    if (node.tipo !== 'alta') return false;
    nodeFromLine(node, current, cards(current), { reparaciones: [] });
    return true;
  } catch (error) {
    if (error instanceof LineError) return false;
    throw error;
  }
}

/** How a non-canonical opening continues: it opens the block, waits for the next line to be a node, or carries the node inline. */
export interface TolerantOpening { fence: RepairedFence; mode: 'open' | 'wait' | 'inline' }

const OPEN_14 = /^\s*(`{3,}[ \t]*|~{3,}[ \t]*|:{3,}[ \t]*|\*{3})(pacai[a-z0-9_.-]*)(?=[\s:,;{([]|$)([^`]*)$/i;
const LANG_NAME = /^pacai[-_.]?ui[-_.]?lang(?:[-_.]?1[.]1)?$/i;
const ATTR = /^[\s:,;{([]*(view(?=\s*:)|[a-z_]+(?=\s*=))\s*[=:]\s*("[^"]*"|'[^']*'|“[^”]*”|«[^»]*»|[^\s"'“«,;{}()[\]]*)[\s,;})\]]*/i;
const WORDS = /^[\p{L}\p{N}_-]+(?:\s+[\p{L}\p{N}_-]+)*$/u;

/** The name of a view as the model wrote it, in `[a-z][a-z0-9_]*`: `"Mis compras"` → `mis_compras`. Null if nothing is left. */
export function viewName(text: string): string | null {
  const id = stripMarks(text, 'NFD').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return !id ? null : /^[a-z]/.test(id) ? id : `view_${id}`;
}

/** 1.4: the `view=` of a canonical opening, without quotes, capitals, accents or hyphens. */
export function plainView(attrs: FenceAttrs, compat: ReaderCompatibility): FenceAttrs {
  const view = attrs.view;
  if (!partials(compat) || typeof view !== 'string' || /^[a-z][a-z0-9_]*$/.test(view)) return attrs;
  const name = viewName(view);
  return name === null ? attrs : { ...attrs, view: name, fenceRepair: `view=${view} → view=${name}` };
}

/** 1.4: a language header with extra spaces, quotes, colons, braces or words. */
function looseHeader(line: string, catalog?: CatalogCore, allow11 = false): TolerantOpening | null {
  const open = OPEN_14.exec(line.trimEnd());
  if (!open) return null;
  const [, written, name, tail] = open;
  const quotes = written.trim();
  const marker = quotes.startsWith('`') ? quotes : quotes.slice(0, 3);
  const version = /1[.]1$/.test(name) && allow11 && catalog && Object.keys(catalog.tools).length ? '1.1' : '1.0';
  // A 1.1 block in an app without tools is still text, as with the canonical header.
  if (LANG_NAME.test(name) && /1[.]1$/.test(name) && version === '1.0') return null;
  const canonical = version === '1.1' ? 'pacai-ui-lang-1.1' : 'pacai-ui-lang';
  const attrs: FenceAttrs = {};
  let rest = tail.trim();
  let last = '';
  let view = '';
  let named = false;
  for (let m = ATTR.exec(rest); m; m = ATTR.exec(rest)) {
    last = m[1].toLowerCase();
    const value = m[2].replace(/^["'“«]|["'”»]$/g, '').trim();
    if (last === 'view') {
      view = value;
      named = true;
    } else if (value) setKey(attrs, last, value);
    rest = rest.slice(m[0].length);
  }
  const inline = Boolean(rest) && isFenceNode(rest, version, catalog);
  // An inline node that cannot be read is not part of the name: it is left as text, and requested again.
  if (!inline && rest.split(/\s+/).some((word) => (catalog ?? (base = base ?? new CatalogCore())).componentes().includes(word))) return null;
  // `view=compras tarjeta` is a name with a space; `pacai-ui-lang compras`, a name without `view=`.
  if (!inline && WORDS.test(rest) && (last === 'view' || last === '')) view = `${view} ${rest}`;
  const id = viewName(view);
  if (id !== null) attrs.view = id;
  attrs.lang = true;
  if (version === '1.1') attrs.lang11 = true;
  const from = (name + tail).trim();
  const to = canonical + (id === null ? '' : ` view=${id}`);
  attrs.fenceRepair = from === to ? `${written}${from} → ${marker.slice(0, 3)}${to}` : `${from} → ${to}`;
  if (inline) attrs.inlineNode = true;
  const fence: RepairedFence = { marker, attrs, inline: inline ? rest : '', version };
  if (inline) return { fence, mode: 'inline' };
  // With the language name and its `view=` there is no doubt. `***` is also bold: wait to see a node.
  return { fence, mode: LANG_NAME.test(name) && named && marker !== '***' ? 'open' : 'wait' };
}

/** The non-canonical opening of a line, or null if it is text. */
export function tolerantOpening(line: string, catalog: CatalogCore | undefined, allow11: boolean,
  compat: ReaderCompatibility): TolerantOpening | null {
  if (compat === '1.0') return null;
  const fence = repairedFence(line, catalog, allow11);
  if (fence && !fence.inline) return { fence, mode: 'wait' };
  if (fence && isFenceNode(fence.inline, fence.version, catalog)) return { fence, mode: 'inline' };
  return partials(compat) ? looseHeader(line, catalog, allow11) : null;
}

/** Whether a line closes a block opened with four or more backticks: the same ones or three are accepted. */
export function closesLong(text: string, marker: string): boolean {
  return marker.length > 3 && marker.startsWith('`') && (text === marker || text === '```');
}

export function fenceRepairs(attrs: FenceAttrs | null | undefined, compat: ReaderCompatibility = '1.5'): string[] {
  const notes: string[] = [];
  if (attrs?.alias11 === true && attrs.lang11 === true) notes.push(FENCE_REPAIR_11);
  if (compat === '1.0') return notes;
  if (typeof attrs?.fenceRepair === 'string') notes.push(attrs.fenceRepair);
  if (attrs?.inlineNode === true) notes.push('El primer nodo iba pegado a la valla.');
  return notes;
}
