/**
 * Splits the model's blocks and applies PACAI UI Lang to a session's views.
 * pacai-ui blocks with JSON are split out as such. The PACAI UI Lang session applies the language blocks.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { LanguageVersion, ReaderCompatibility, ScreenState, UINode } from '../types.ts';
import { CatalogCore } from './catalog.ts';
import { WS, cpSlice, hasKey, pyEq, rstrip, splitWs, splitlines, strip } from './py.ts';
import { closesLong, fenceRepairs, isFenceNode, plainView, tolerantOpening } from './fence-repair.ts';
import type { RepairedFence } from './fence-repair.ts';
import {
  LineError, Flow, toFlatLang, applyChangeBlock, inOrder, initialIfState, cards, changeReading, readLine, looksLikeProse, valuesRequest, changeRetry,
  textOf, fixedValues,
} from './ui-lang.ts';
import type { Change } from './ui-lang.ts';
import { joinLines } from './partidas.ts';
import { CUT_BLOCK, completeCut, cutOf, cutErrors, readCompleted, cutRequest, losesNodes } from './corte.ts';
import type { Cut } from './corte.ts';
import { extended, classify, undoCount, isPartial, partials, isReadable } from './parcial.ts';

const FENCE = 'pacai-ui';
export const NAME = /^[a-z][a-z0-9_]*(?=\n?$)/;
// `view=` alone, on the line after the fence.
const STRAY_VIEW = new RegExp(`^[${WS}]*view=([a-z][a-z0-9_]*)[${WS}]*(?=\\n?$)`, 'u');
// A block's fence: ```, ~~~, ::: and *** (only when attached to the profile name). Python's `$`: also before a
// final line break.
const MARKER = '(?<marca>```|~~~|:::|\\*\\*\\*)';
const ATTRS = `(?:(?<lang>-lang(?<v11>-1[.]1)?)|(?<alias>-1[.]1))?(?<attrs>(?:[${WS}]+[a-z_]+=[^${WS}]+)*)[${WS}]*(?=\\n?$)`;
const OPENING = new RegExp(`^[${WS}]*${MARKER}${FENCE}${ATTRS}`, 'u');
const MID_LINE_OPENING = new RegExp(`${MARKER}${FENCE}${ATTRS}`, 'u');
const OTHER_FENCE = new RegExp(`^[${WS}]*\`\`\``, 'u');

export type Attrs = Record<string, string | boolean>;
export type Chunk = { type: 'text'; text: string } | { type: 'ui'; attrs: Attrs; lines: string[] };

function attrsOf(m: RegExpExecArray, compat: ReaderCompatibility = '1.0'): Attrs {
  const attrs: Attrs = {};
  for (const a of splitWs(m.groups!.attrs)) {
    const k = a.indexOf('=');
    attrs[a.slice(0, k)] = a.slice(k + 1);
  }
  if (m.groups!.lang || m.groups!.alias) attrs.lang = true;
  if (m.groups!.v11 || m.groups!.alias) attrs.lang11 = true;
  if (m.groups!.alias) attrs.alias11 = true;
  return attrs.lang ? plainView(attrs, compat) : attrs;
}

/** The attributes and marker of a profile fence inside a block that is still open, or null. */
function reopening(line: string, lang: boolean, v11: boolean, catalog: CatalogCore | undefined, compat: ReaderCompatibility): [Attrs, string] | null {
  const opening = OPENING.exec(line) ?? MID_LINE_OPENING.exec(line);
  if (opening === null) {
    const tolerated = lang ? tolerantOpening(line, catalog, v11, compat) : null;
    return tolerated?.mode === 'open' ? [tolerated.fence.attrs, tolerated.fence.marker] : null;
  }
  if (opening.groups!.alias || (opening.groups!.lang && !lang) || (opening.groups!.v11 && !v11)) return null;
  return [attrsOf(opening, compat), opening.groups!.marca];
}

/** The line that closes a block opened with `marker`. */
function closes(line: string, marker: string): boolean {
  const text = strip(line);
  if (marker === '***') return text === '***' || text === '```';
  return marker === '```' ? text === marker : closesLong(text, marker) || text.startsWith(marker);
}

/** `ui.partir`: chunks of the model's text, `text` or `ui` (attributes and lines). An unclosed fence runs to the
 * end. With `lang`, a ```pacai-ui-lang fence carries `lang: true` in its attributes. */
export function split(text: string, lang = true, v11 = true, catalog?: CatalogCore, compat: ReaderCompatibility = '1.5'): Chunk[] {
  return splitWithState(text, lang, v11, true, catalog, compat).trozos;
}

/** `split` plus whether the last `ui` chunk is still open (its fence was not closed): what a reader of the reply
 * needs while it arrives. Same pass as `split`, line by line and without looking ahead. */
export function splitWithState(text: string, lang = true, v11 = true, final = false, givenCatalog?: CatalogCore, compat: ReaderCompatibility = '1.5'):
  { trozos: Chunk[]; abierto: boolean; pending: boolean } {
  const catalog = givenCatalog?.paraCondiciones(extended(compat));
  const chunks: Chunk[] = [];
  let currentText: string[] = [];
  let ui: [Attrs, string[]] | null = null;
  let marker = '';
  let inCode = false;                      // inside another ``` block (not pacai-ui)
  let repairable: { fence: RepairedFence; original: string[]; leading: string } | null = null;
  let jsonMarker = '';
  // A canonical opening always wins: what was ignored before cannot swallow the screen that comes after.
  const isCanonical = (line: string): boolean => {
    const opening = compat !== '1.0' ? OPENING.exec(line) : null;
    return opening !== null && !opening.groups!.alias && (lang || !opening.groups!.lang) && (v11 || !opening.groups!.v11);
  };
  for (const line of splitlines(text, true)) {
    if (jsonMarker && isCanonical(line)) jsonMarker = '';
    if (repairable && isCanonical(line)) {
      currentText.push(...repairable.original);
      repairable = null;
    }
    if (jsonMarker) {
      currentText.push(line);
      if (closes(line, jsonMarker)) jsonMarker = '';
      continue;
    }
    if (repairable) {
      if (!strip(line)) {
        repairable.original.push(line);
        continue;
      }
      const { fence: openFence, original, leading } = repairable;
      repairable = null;
      const content = strip(line);
      const closed = closes(line, openFence.marker);
      const isValid = compat !== '1.0' ? isFenceNode(line, openFence.version, catalog)
        : !closed && !content.startsWith('{') && !content.startsWith('[');
      if (!isValid) {
        currentText.push(...original, line);
        if (!closed) jsonMarker = openFence.marker;
        continue;
      }
      if (leading) currentText.push(leading);
      if (currentText.length) chunks.push({ type: 'text', text: currentText.join('') });
      currentText = [];
      ui = [openFence.attrs, []];
      marker = openFence.marker;
    }
    if (ui === null) {
      let opening = OPENING.exec(line);
      let leading = '';
      if (!opening && !inCode) {
        const midLine = MID_LINE_OPENING.exec(line);
        if (midLine && strip(line.slice(0, midLine.index)) && !line.slice(0, midLine.index).includes('`')) {
          opening = midLine;
          leading = rstrip(line.slice(0, midLine.index)) + '\n';
        }
      }
      if (opening && ((!lang && (opening.groups!.lang || opening.groups!.alias)) ||
        (!v11 && (opening.groups!.v11 || opening.groups!.alias)))) {
        opening = null;                         // without the flag, a pacai-ui-lang fence is text
        leading = '';
      }
      if (opening?.groups!.alias && compat === '1.0') {
        repairable = { fence: { marker: opening.groups!.marca, attrs: attrsOf(opening), version: '1.1', inline: '' },
          original: [line], leading };
        continue;
      }
      if (opening && !opening.groups!.alias) {
        if (leading) currentText.push(leading);
        if (currentText.length) {
          chunks.push({ type: 'text', text: currentText.join('') });
          currentText = [];
        }
        ui = [attrsOf(opening, compat), []];
        marker = opening.groups!.marca;
      } else {
        let found = lang && !inCode ? tolerantOpening(line, catalog, v11, compat) : null;
        if (!found && lang && !inCode) {
          // «Here it is: ```pacai-ui-lang view= x»: after a sentence, only a header that leaves no doubt counts.
          const cut = line.search(/(?:```|~~~|:::)\s*pacai/i);
          const midLine = cut > 0 && !line.slice(0, cut).includes('`') ? tolerantOpening(line.slice(cut), catalog, v11, compat) : null;
          if (midLine?.mode === 'open') {
            found = midLine;
            currentText.push(rstrip(line.slice(0, cut)) + '\n');
          }
        }
        if (found?.mode === 'wait') {
          repairable = { fence: found.fence, original: [line], leading: '' };
          continue;
        }
        if (found) {
          if (currentText.length) chunks.push({ type: 'text', text: currentText.join('') });
          currentText = [];
          ui = [found.fence.attrs, found.fence.inline ? [found.fence.inline] : []];
          marker = found.fence.marker;
          continue;
        }
        if (OTHER_FENCE.test(line)) inCode = !inCode;
        currentText.push(line);
      }
      continue;
    }
    const reopened = reopening(line, lang, v11, catalog, compat);
    if (reopened !== null) {
      // Another profile fence before this one closes: same view, the new block wins; another view, this one closes.
      const [added, otherMarker] = reopened;
      marker = otherMarker;
      if (added.view === ui[0].view || !hasKey(ui[0], 'view')) added.reabierto = true;
      else chunks.push({ type: 'ui', attrs: ui[0], lines: ui[1] });
      ui = [added, []];
    } else if (closes(line, marker)) {
      chunks.push({ type: 'ui', attrs: ui[0], lines: ui[1] });
      ui = null;
    } else if (strip(line)) {
      ui[1].push(rstrip(line));             // the indent stays: it tells which parent the line hangs from
    }
  }
  const open = ui !== null;
  if (ui !== null) chunks.push({ type: 'ui', attrs: ui[0], lines: ui[1] });
  if (final && repairable) currentText.push(...repairable.original);
  if (currentText.length) chunks.push({ type: 'text', text: currentText.join('') });
  if (lang && partials(compat)) {
    // The `pacai-ui` fence is the JSON one. With a language node inside, it is missing `-lang`.
    for (const t of chunks) {
      if (t.type !== 'ui' || t.attrs.lang || !t.lines.length || !isFenceNode(t.lines[0], '1.0', catalog)) continue;
      t.attrs = plainView({ ...t.attrs, lang: true }, compat);
      t.attrs.fenceRepair = `pacai-ui → pacai-ui-lang${typeof t.attrs.view === 'string' ? ` view=${t.attrs.view}` : ''}`;
    }
  }
  return { trozos: chunks, abierto: open, pending: repairable !== null && !final };
}

export interface ScreenUpdate {
  version?: LanguageVersion;
  view: string;
  op: 'replace' | 'patch';
  rev: number;
  nodes: UINode[];
  remove?: string[];
  state?: ScreenState;
  alt?: string;
}

export interface View {
  version?: LanguageVersion;
  rev: number;
  nodos: Map<string, UINode>;
  estado: ScreenState;
  /** 1.4: how the view was before each of its latest changes, oldest to newest. */
  historial: Array<Map<string, UINode>>;
  /** The latest model reply that changed it. */
  turn: number | null;
}

/** How many changes each view remembers. */
const MAX_HISTORY = 20;

export interface ViewRetry {
  view: string;
  request: string;
  /** `wasCut`: the fix also arrived unclosed. */
  apply(text: string, wasCut?: boolean): { data: ScreenUpdate | null; errors: string[]; repairs: string[] };
}

/** `ui.Vistas` with PACAI UI Lang: the session's screens, their revision, their nodes and their initial state. */
export class Views {
  vistas = new Map<string, View>();
  last: string | null = null;              // the last view that changed
  repairs: string[] = [];               // what the engine repaired in the last block
  retryPlan: ViewRetry | null = null;
  /** The model reply being applied: its blocks count as a single change. Null: each block is one. */
  turn: number | null = null;

  readonly catalog: CatalogCore;

  constructor(catalog: CatalogCore, readonly compat: ReaderCompatibility) {
    this.catalog = catalog.paraCondiciones(extended(compat));
  }

  /** Starts another model reply: its blocks are undone together. */
  startReply(): void {
    this.turn = (this.turn ?? 0) + 1;
  }

  rev(name: string): number | null {
    return this.vistas.get(name)?.rev ?? null;
  }

  private newName(): string {
    let name = 'pantalla';
    let n = 1;
    while (this.vistas.has(name) && this.vistas.get(name)!.nodos.size) {
      n++;
      name = `pantalla_${n}`;
    }
    return name;
  }

  /** 1.4: the view of a partial change, from the ids it names. Undefined if the block is not one. */
  private unnamedPartialView(lines: string[], vivas: string[]): string | null | undefined {
    if (!partials(this.compat) || !vivas.length) return undefined;
    const last = this.last !== null && vivas.includes(this.last) ? this.last : null;
    if (undoCount(lines, () => false)) return last;
    const isKnown = (id: string) => vivas.some((v) => this.vistas.get(v)!.nodos.has(id));
    const classified = lines.map((raw) => [raw, classify(raw, isKnown)] as const);
    if (!classified.every(([raw, l]) => l !== null && (l.tipo === 'baja' || isPartial(raw, isKnown, this.catalog)))) return undefined;
    const added = new Set(classified.filter(([, l]) => l!.tipo === 'entera').map(([, l]) => l!.id));
    const ids = classified.map(([, l]) => l!.id).filter((id) => !added.has(id));
    const matches = ids.length ? vivas.filter((v) => ids.every((id) => this.vistas.get(v)!.nodos.has(id))) : vivas;
    return matches.length === 1 ? matches[0] : last !== null && matches.includes(last) ? last : undefined;
  }

  /** The view of a fenced block without `view=`, or null if it has more than one reading. */
  private unnamedView(lines: string[]): string | null {
    const vivas = [...this.vistas].filter(([, v]) => v.nodos.size).map(([n]) => n);
    if (!vivas.length) return this.newName();
    const partial = this.unnamedPartialView(lines, vivas);
    if (partial !== undefined) return partial;
    if (vivas.length > 1) return null;
    const writtenIds = new Set<string>();
    const children = new Set<string>();
    let legible = true;
    let removals = false;
    const tabla = this.compat !== '1.0' ? cards(this.catalog) : null;
    for (const line of tabla ? joinLines(lines.join('\n'), this.catalog, tabla, true).lineas : lines) {
      let parsed;
      try {
        parsed = readLine(line);
      } catch (exc) {
        if (!(exc instanceof LineError)) throw exc;
        if (tabla && looksLikeProse(line, tabla)) continue;
        legible = false;
        if (exc.ident) writtenIds.add(exc.ident);
        continue;
      }
      removals = removals || parsed.tipo === 'baja';
      writtenIds.add(parsed.ident);
      for (const h of parsed.children) children.add(h);
    }
    const whole = writtenIds.has('root') && !removals && [...children].every((h) => writtenIds.has(h));
    const nodes = this.vistas.get(vivas[0])!.nodos;
    const knownIds = [...writtenIds, ...children].some((i) => i !== 'root' && nodes.has(i));
    if (knownIds && !whole) return vivas[0];
    return whole && legible && !knownIds ? this.newName() : null;
  }

  /** `aplicar_lang`: a ```pacai-ui-lang view=… block: an atomic change if the view exists; otherwise, a creation. */
  applyLang(givenAttrs: Attrs, givenLines: string[], prepareRetry = false, unclosed = false): [ScreenUpdate | null, string[]] {
    let attrs = givenAttrs;
    let lines = givenLines;
    this.repairs = fenceRepairs(attrs, this.compat);
    this.retryPlan = null;
    if (!hasKey(attrs, 'view')) {
      // A model forgets it or writes it on the line after the fence.
      const stray = lines.length ? STRAY_VIEW.exec(lines[0]) : null;
      let unnamedView: string | null;
      if (stray) {
        attrs = { ...attrs, view: stray[1] };
        lines = lines.slice(1);
        this.repairs.push(`view=${attrs.view} iba debajo de la valla.`);
      } else if (partials(this.compat) && typeof attrs.fenceRepair === 'string' && lines.length > 1 && strip(lines[0]) !== 'root'
        && NAME.test(strip(lines[0])) && isFenceNode(lines[1], '1.0', this.catalog)) {
        // `view=` at the end of the header and the name on the next line.
        attrs = { ...attrs, view: strip(lines[0]) };
        lines = lines.slice(1);
        this.repairs.push(`view=${attrs.view} iba debajo de la valla.`);
      } else if (lines.length && (unnamedView = this.unnamedView(lines))) {
        attrs = { ...attrs, view: unnamedView };
        this.repairs.push(`Faltaba view=: se lee como view=${unnamedView}.`);
      }
    }
    const name = hasKey(attrs, 'view') ? attrs.view : '';
    if (typeof name !== 'string' || !NAME.test(name)) {
      const vivas = [...this.vistas].filter(([, v]) => v.nodos.size).map(([n]) => n);
      return [null, ['El bloque pacai-ui-lang necesita view=nombre ([a-z][a-z0-9_]*).'
        + (vivas.length ? ' Ya hay: ' + vivas.slice(-5).join(', ') + '.' : '')]];
    }
    if (hasKey(attrs, 'rev')) this.repairs.push(`rev=${String(attrs.rev)} ignorado: la revisión la pone el motor.`);
    if (attrs.sin_valla) this.repairs.push(`${partials(this.compat) ? 'Cambio' : 'Pantalla'} sin valla: se lee como PACAI UI Lang (view=${name}).`);
    if (attrs.reabierto) this.repairs.push(`El bloque de ${name} se volvió a abrir sin cerrarse: vale el último.`);
    const version: LanguageVersion = attrs.lang11 === true ? '1.1' : '1.0';
    const catalog = this.catalog.forVersion(version, extended(this.compat));
    const view = this.vistas.get(name);
    if (view && (view.version ?? '1.0') !== version) {
      return [null, [`La vista ${name} conserva su versión de PACAI UI Lang.`]];
    }
    const undone = view && partials(this.compat) ? undoCount(lines, (id) => view.nodos.has(id)) : 0;
    if (view && undone) {
      if (undone > view.historial.length) return [null, [`No hay ningún cambio que deshacer en ${name}.`]];
      lines = lines.slice(undone);
      if (!lines.length) return [this.undo(name, undone), []];
    }
    const text = lines.join('\n');
    const base = view && undone ? view.historial[view.historial.length - undone] : view?.nodos;
    const form = base?.size ? changeReading(lines, catalog, this.compat, base) : { tipo: 'plano' as const };
    if (form.tipo === 'ambiguo') {
      const place = this.compat !== '1.0' ? `Línea ${form.line}${form.id ? ` (${form.id})` : ''}: ` : '';
      if (place) this.repairs.push(place + 'sangría ambigua en el cambio.');
      return [null, [place + 'En un cambio la sangría no cuenta: escribe cada línea al margen y, para tocar los hijos de '
        + 'un nodo, su línea entera con > y la lista completa. Para rehacer la pantalla entera, '
        + 'empieza por root y escríbela toda con su sangría.']];
    }
    const cut = unclosed && extended(this.compat) && !undone ? cutOf(lines, catalog, view && ((id) => view.nodos.has(id))) : null;
    if (cut && prepareRetry && form.tipo === 'pantalla') {
      // The previous screen stays until this one arrives whole.
      this.askForRest(name, cut, catalog, version, true);
      return [null, [CUT_BLOCK]];
    }
    if (form.tipo === 'pantalla' && form.rota) return this.brokenScreen(name, text, catalog, version, prepareRetry);
    if (form.tipo === 'pantalla') this.repairs.push(`${name} se escribió entera desde root con sangría: sustituye a la anterior.`);
    if (view !== undefined && base?.size && form.tipo === 'plano') {
      const publish = (change: Change) => (undone ? this.publishUndone(name, view, change.nodos, undone,
        change.actualizados.length || change.borrados.length ? base : undefined)
        : this.publishPatch(name, view, change.nodos, change.actualizados, change.borrados));
      const [change, diagnostics] = applyChangeBlock(base, text, catalog, this.compat);
      if (cut && prepareRetry) {
        // Not even what can be read: a half-written child list is missing pieces, and applying it would delete them.
        this.askForChangeRest(name, cut, base, catalog);
        return [null, [...(change ? [] : diagnostics.map(textOf)), CUT_BLOCK]];
      }
      if (change === null) {
        if (prepareRetry && this.compat !== '1.0') {
          const { request, complete: complete } = changeRetry(base, text, diagnostics, catalog, this.compat);
          this.prepareRetry(name, request, (reply) => {
            const [fixed, errors] = applyChangeBlock(base, complete(reply), catalog, this.compat, true);
            if (!fixed) return { data: null, errors: errors.map(textOf), repairs: [] };
            return { data: publish(fixed), errors: [], repairs: fixed.avisos };
          });
        }
        return [null, diagnostics.map(textOf)];
      }
      this.repairs.push(...change.avisos);   // the last line for an id won: not an error
      return [publish(change), cut ? [CUT_BLOCK] : []];
    }
    const stream = new Flow(catalog, this.compat);
    stream.feed(text + '\n');
    const [nodes, diagnostics] = stream.close();
    if (nodes.length || this.compat !== '1.0') this.repairs.push(...stream.repairs);
    const data = nodes.length ? this.replace(name, nodes, version) : null;
    if (cut) {
      if (prepareRetry) this.askForRest(name, cut, catalog, version, false);
      return [data, [...diagnostics.map(textOf), CUT_BLOCK]];
    }
    if (prepareRetry && this.compat !== '1.0' && diagnostics.length) {
      const repairCount = stream.repairs.length;
      this.prepareRetry(name, stream.request(diagnostics) || stream.slotsRequest(diagnostics), (reply) => {
        const [recovered, errors] = stream.retry(reply);
        const current = this.vistas.get(name);
        const nodes = recovered.filter((node) => !pyEq(current?.nodos.get(node.id) ?? null, node));
        // 1.5: removing a child that did not exist from a list fixes the screen without changing what is shown.
        const data = !nodes.length && (errors.length || !current || !extended(this.compat)) ? null : current === undefined ? this.replace(name, recovered, version)
          : this.publishPatch(name, current, new Map(recovered.map((node) => [node.id, node])), nodes,
            [...current.nodos.keys()].filter((id) => !recovered.some((node) => node.id === id)), false);
        return { data, errors: errors.map(textOf), repairs: stream.repairs.slice(repairCount) };
      });
    }
    const dropped = data && prepareRetry && extended(this.compat) && !diagnostics.length ? stream.droppedValues() : [];
    if (dropped.length) {
      this.prepareRetry(name, valuesRequest(dropped), (reply) => {
        const current = this.vistas.get(name)!;
        const [fixedNodes, notes] = fixedValues(current.nodos, dropped.map(({ id }) => id), reply, catalog, this.compat);
        const nodes = new Map([...current.nodos].map(([id, node]) => [id, fixedNodes.get(id) ?? node]));
        return { data: this.publishPatch(name, current, nodes, [...fixedNodes.values()], [], false), errors: [], repairs: notes };
      });
    }
    return [data, diagnostics.map(textOf)];
  }

  /** A screen written whole over another, with lines that cannot be read: the previous one stays until the fix
   * completes it. */
  private brokenScreen(name: string, text: string, catalog: CatalogCore, version: LanguageVersion,
    prepareRetry: boolean): [ScreenUpdate | null, string[]] {
    const stream = new Flow(catalog, this.compat);
    stream.feed(text + '\n');
    const [read, diagnostics] = stream.close();
    this.repairs.push(...stream.repairs);
    // 1.4: if the reader repaired what could not be read, there is nothing to ask for and the screen stands.
    if (partials(this.compat) && read.length && !diagnostics.length) return [this.replace(name, read, version), []];
    const repairCount = stream.repairs.length;
    if (prepareRetry) {
      this.prepareRetry(name, stream.request(diagnostics) || stream.slotsRequest(diagnostics), (reply) => {
        const [nodes, errors] = stream.retry(reply);
        const data = errors.length || !nodes.length ? null : this.replace(name, nodes, version);
        return { data, errors: errors.map(textOf), repairs: stream.repairs.slice(repairCount) };
      });
    }
    return [null, diagnostics.map(textOf)];
  }

  /** A screen that was cut: it is completed with the model's answer. `rewrites`: it was going to replace another one,
   * which stays meanwhile. If the result loses something already shown, the screen stays as it is. */
  private askForRest(name: string, cut: Cut, catalog: CatalogCore, version: LanguageVersion, rewrites: boolean): void {
    this.prepareRetry(name, cutRequest(cut, cutErrors(cut, catalog, this.compat)), (reply, wasCut) => {
      const stream = readCompleted(cut, reply, catalog, this.compat);
      const [nodes, diagnostics] = stream.close();
      const errors = [...diagnostics.map(textOf), ...(wasCut ? [CUT_BLOCK] : [])];
      const repairs = stream.repairs;
      const current = this.vistas.get(name);
      const added = new Map(nodes.map((node) => [node.id, node]));
      const visibles = rewrites || !current ? [] : [...current.nodos.keys()];
      if (losesNodes(visibles, nodes, errors.length > 0) || (rewrites && errors.length)) return { data: null, errors: errors.length ? errors : [CUT_BLOCK], repairs };
      const data = rewrites || !current ? this.replace(name, nodes, version)
        : this.publishPatch(name, current, added, nodes.filter((node) => !pyEq(current.nodos.get(node.id) ?? null, node)),
          visibles.filter((id) => !added.has(id)));
      return { data, errors, repairs };
    });
  }

  /** A change that was cut: all or nothing, over the screen as it was before it. */
  private askForChangeRest(name: string, cut: Cut, base: Map<string, UINode>, catalog: CatalogCore): void {
    const previousOnes = cut.settled.length ? applyChangeBlock(base, cut.settled.join('\n'), catalog, this.compat)[1].filter((d) => d.line !== null) : [];
    this.prepareRetry(name, cutRequest(cut, previousOnes.map(textOf)), (reply, wasCut) => {
      const { texto: text, certain: certain } = completeCut(cut, reply);
      if (!certain) return { data: null, errors: [CUT_BLOCK], repairs: [] };
      const [change, changeErrors] = applyChangeBlock(base, text, catalog, this.compat, true);
      const errors = [...changeErrors.map(textOf), ...(wasCut ? [CUT_BLOCK] : [])];
      const current = this.vistas.get(name);
      if (!change || !current) return { data: null, errors, repairs: [] };
      const { nodos: nodes } = change;
      return { data: this.publishPatch(name, current, nodes, [...nodes.values()].filter((n) => !pyEq(current.nodos.get(n.id) ?? null, n)),
        [...current.nodos.keys()].filter((id) => !nodes.has(id))), errors, repairs: change.avisos };
    });
  }

  private prepareRetry(view: string, request: string, apply: ViewRetry['apply']): void {
    if (!request) return;
    const rev = this.rev(view);
    this.retryPlan = { view, request, apply: (text, wasCut) => this.rev(view) === rev ? apply(text, wasCut)
      : { data: null, errors: [`La vista ${view} cambió mientras se esperaba el reintento.`], repairs: [] } };
  }

  /** Saves how the view is before changing it, once per model reply. */
  private remember(view: View): void {
    const isOwn = this.turn !== null && view.turn === this.turn;
    view.turn = this.turn;
    if (partials(this.compat) && view.nodos.size && !isOwn) view.historial = [...view.historial, view.nodos].slice(-MAX_HISTORY);
  }

  /** Returns the view to how it was `n` changes ago. Null if there are not that many. */
  undo(name: string, n = 1): ScreenUpdate | null {
    const view = this.vistas.get(name);
    const before = view?.historial[view.historial.length - n];
    return view && before ? this.publishUndone(name, view, before, n) : null;
  }

  /** `base`: what was left after the undo, if the block also brings a change on top of it. */
  private publishUndone(name: string, view: View, nodes: Map<string, UINode>, n: number, base?: Map<string, UINode>): ScreenUpdate {
    const updated = [...nodes.values()].filter((node) => !pyEq(view.nodos.get(node.id) ?? null, node));
    const removed = [...view.nodos.keys()].filter((id) => !nodes.has(id));
    view.historial = view.historial.slice(0, -n);
    if (base) view.historial.push(base);
    view.turn = base ? this.turn : null;      // after a bare undo, whatever comes next is another change
    return this.publishPatch(name, view, nodes, updated, removed, false);
  }

  private publishPatch(name: string, view: View, nodes: Map<string, UINode>, updated: UINode[], removed: string[],
    remember = true): ScreenUpdate {
    if (remember && (updated.length || removed.length)) this.remember(view);
    view.nodos = nodes;
    view.rev += 1;
    const data: ScreenUpdate = { view: name, op: 'patch', rev: view.rev, nodes: updated,
      ...(view.version === '1.1' && { version: view.version }) };
    const state = initialIfState(view.nodos, view.estado);
    if (Object.keys(state).length) {
      Object.assign(view.estado, state);
      data.state = state;
    }
    if (removed.length) data.remove = removed;
    this.last = name;
    return data;
  }

  /** The end of a creation: the (already validated) nodes become the whole view, with one more revision. */
  replace(name: string, nodes: UINode[], version: LanguageVersion = '1.0'): ScreenUpdate {
    let view = this.vistas.get(name);
    if (view === undefined) {
      view = { rev: 0, nodos: new Map(), estado: {}, historial: [], turn: this.turn, ...(version === '1.1' && { version }) };
      this.vistas.set(name, view);
    }
    this.remember(view);
    view.nodos = new Map(nodes.map((n) => [n.id, n]));
    view.rev += 1;
    this.last = name;
    const data: ScreenUpdate = { view: name, op: 'replace', rev: view.rev, nodes: nodes, alt: Views.summary(view), ...(version === '1.1' && { version }) };
    const state = initialIfState(view.nodos, view.estado);
    if (Object.keys(state).length) {
      Object.assign(view.estado, state);
      data.state = state;
    }
    return data;
  }

  /** 1.4: an unfenced text that is a change to the last view: all its lines are change lines and can be read. */
  strayChange(text: string): { attrs: Attrs; lines: string[] } | null {
    const view = this.last === null ? undefined : this.vistas.get(this.last);
    if (!partials(this.compat) || !view?.nodos.size || /```|~~~/.test(text)) return null;
    const isKnown = (id: string) => view.nodos.has(id);
    const lines = splitlines(text).filter((l) => strip(l)).map((l) => rstrip(l));
    const vale = (raw: string) => {
      const line = classify(raw, isKnown);
      if (line?.tipo === 'baja') return isKnown(line.id) && !/^-\s/.test(strip(raw));   // `- algo` may be a list
      return line !== null && isPartial(raw, isKnown, this.catalog) && isReadable(raw, isKnown, this.catalog)
        && (line.tipo === 'undo' || line.tipo === 'entera' || isKnown(line.id));
    };
    if (!lines.length || !lines.every(vale)) return null;
    return { attrs: { lang: true, view: this.last!, sin_valla: true, ...(view.version === '1.1' && { lang11: true }) }, lines };
  }

  /** Whether the last view has a node with that id. */
  knows(id: string): boolean {
    return this.last !== null && (this.vistas.get(this.last)?.nodos.has(id) ?? false);
  }

  get(name: string): View | undefined {
    return this.vistas.get(name);
  }

  /** `resumen_lang`: what the model reads to change the view, its whole lines in PACAI UI Lang (without revision). */
  langSummary(name: string): string {
    const view = this.vistas.get(name);
    if (view === undefined) throw new Error(`La vista ${name} no existe.`);
    const nodes = [...view.nodos.values()];
    return toFlatLang(extended(this.compat) ? inOrder(nodes) : nodes, cards(this.catalog));
  }

  /** `_resumen`: a screen's `alt`, with the titles, texts and labels (300 code points at most). */
  static summary(view: View): string {
    const texts: string[] = [];
    for (const node of view.nodos.values()) {
      const p: any = node.props ?? {};
      for (const key of ['title', 'text', 'label']) {
        if (typeof p[key] === 'string') {
          texts.push(p[key]);
          break;
        }
      }
    }
    return texts.length ? cpSlice('Pantalla: ' + texts.join(' · '), 0, 300) : 'Pantalla sin texto.';
  }
}
