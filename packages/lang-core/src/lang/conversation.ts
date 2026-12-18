/**
 * PacaiConversation gathers the messages for the model and applies its replies to the screens.
 * The order, the context deduplication and the texts of the 1.0 cycle are fixed by the conversation vectors.
 */

import type { Json, LanguageVersion, ReaderCompatibility, ReaderOptions, UINode } from '../types.ts';
import { Screens, StreamParser, applyBlock, systemPrompt, vistasDe } from './api.ts';
import type { ScreenUpdate, ScreensJSON, SystemPromptOptions } from './api.ts';
import type { CatalogCore } from './catalog.ts';
import { dumps, hasKey, isObj, rstrip, strip } from './py.ts';
import { NAME, split, splitWithState } from './session.ts';
import { fenceRepairs } from './fence-repair.ts';
import type { Attrs, ViewRetry, Chunk } from './session.ts';
import { extended, undoCount, partials } from './parcial.ts';
import { JSON_BLOCK, LOST_BLOCK, LOST_COPY, separateLost, isJson, canOpen } from './perdidos.ts';
import { FENCE_11 } from './tools.ts';
import { LANG_FENCE, toFlatLang, inOrder, cards, textOf, tolerant } from './ui-lang.ts';

// -- the pieces -----------------------------------------------------------------------------------------------------

/** `LINEA_IDIOMA`: sent as a separate user message, right after the user's message (or action). */
export const LANGUAGE_REMINDER = '(Write the texts of the screen in the language of the message above.)';

/** `cabecera_de_pantalla`: the first line of the screen context. It is looked up in the history to avoid repeating it. */
export function screenHeader(view: string, rev: number | null, version: LanguageVersion = '1.0'): string {
  return `Current screen (view=${view}, ${version === '1.1' ? 'PACAI UI Lang 1.1, ' : ''}rev ${rev === null ? 'None' : rev}), what you sent:`;
}

/** 1.3: next to the screen and not in the manual, where it did not help. Without this, when rewriting a whole table the
 * model translated its titles into the language of the message or gave it an action it did not have. */
const REST_UNCHANGED = '- In a line you write, change only what the message asks for and copy the rest from the screen above: its '
  + 'texts in the language they have, even if the message is in another one, and the same @events. If the line has no @event there, '
  + 'it has none here.\n';

/** 1.4: how to write a partial change. In full the first time; while it is still in the history, the reminder is enough. */
const HOW_TO_CHANGE = 'How to change it: ';

function partialChanges(view: string, fence: string): string {
  return HOW_TO_CHANGE + `the same \`\`\`${fence} view=${view} block, with only what changes, one thing per line. Never write again a line `
    + 'of the screen above: start with its id, without its component, and give only the new values. Everything else of that node '
    + 'stays (texts, rows, children, @events).\n'
    + '- Props: id key=value … Its main text goes in quotes, without a key. key=null removes a prop. Example: save "Send now" variant=primary\n'
    + '- One row of a Table, List or Select: id["row"] column="value", where "row" is the value of its first column (the id in a List, '
    + 'the value in a Select). Only the columns that change. Example: visits["C-12"] status="Done"\n'
    + '- Remove a row: id["row"] remove. Example: visits["C-12"] remove\n'
    + '- Add a row: id[+] column="value" …, at the end; with after="row" or before="row", next to that row.\n'
    + '- New node: its whole line and its place. after=id or before=id puts it next to that node, in the same parent: use them when the '
    + 'message says where. To be the first one inside a Form, Card or Stack: before= its first child. in=id puts it inside that Card, '
    + 'Form or Stack, as the last one, also if it is empty now. Examples: phone Input "Phone" name=phone before=email  /  '
    + 'note Text "Done" style=caption in=card\n'
    + '- Move: id after=id, id before=id or id in=id. Example: totals after=title. To swap two nodes, move one of them to the other side, '
    + 'or both if there is something between them.\n'
    + '- Remove a node with all it has inside: -id\n'
    + '- Undo the last change: a block with only the word undo. The app goes back to the screen as it was; do not rebuild it yourself.\n'
    + 'Use it only if the next message asks to change this screen.';
}

function reminder(view: string, fence: string): string {
  return `To change it, write a \`\`\`${fence} view=${view} block with only what changes, as explained before: id key=value, `
    + 'id["row"] column="value", id["row"] remove, id[+] column="value", a new node with after=, before= or in=, id after=id to move, '
    + '-id to remove, or undo alone. Never write again a line of the screen above. Use it only if the next message asks to change this screen.';
}

/** `pantalla_para_el_modelo`: what the model reads before the user's message when the screen changed since the last
 * time it saw it: the whole screen, flat (with `> children`, see `screenLines`), and how to change it. `compat`: with
 * `1.0`, `1.2` or `1.3` the output is the text those packages had. `brief`: only the reminder, if the model already read
 * the explanation in another context of the same conversation (1.4). */
export function screenContext(view: string, rev: number | null, lines: string, version: LanguageVersion = '1.0',
  compat: ReaderCompatibility = '1.5', options: { brief?: boolean } = {}): string {
  if (partials(compat)) {
    const fence = version === '1.1' ? FENCE_11 : LANG_FENCE;
    return screenHeader(view, rev, version) + '\n' + lines + '\n\n' + (options.brief ? reminder : partialChanges)(view, fence);
  }
  return screenHeader(view, rev, version) + '\n' + lines + '\n\n'
    + `How to write a change to it: the same \`\`\`${version === '1.1' ? FENCE_11 : LANG_FENCE} view=${view} block. In a change the lines are `
    + 'flat, with no indentation, and the children go after > as in the screen above: id Comp … > child,child\n'
    + '- Write only the lines of the nodes that change and of the new ones, each one whole. Everything you do '
    + 'not write stays as it is.\n' + (tolerant(compat) ? REST_UNCHANGED : '')
    + '- To add, remove, move or reorder children, write the whole line of their parent with its complete list '
    + 'of children in the final order. A child you leave out of that list is deleted with everything under it, '
    + 'unless another list in the block has it.\n'
    + '- A new node needs its own line and its id in the list of its parent.\n'
    + 'Example: panel Card "New title" > note,extra  /  extra Text "Done" style=caption\n'
    + 'Use it only if the next message asks to change this screen.';
}

/** `ui_lang.resumen`: the whole line of each node in PACAI UI Lang, flat and with `> children`, without what the engine
 * inherits. `compat`: the reader that will read them; with 1.5 they go in the order they are seen. */
export function screenLines(nodes: UINode[] | Record<string, UINode> | Map<string, UINode>, catalog: CatalogCore,
  compat: ReaderCompatibility = '1.5'): string {
  const list = Array.isArray(nodes) ? nodes : nodes instanceof Map ? [...nodes.values()] : Object.values(nodes);
  return toFlatLang(extended(compat) ? inOrder(list) : list, cards(catalog.paraCondiciones(extended(compat))));
}

const shortHeader = (view: string, rev: number): string => `Current screen (view=${view}, rev ${rev}):`;

/** 1.5: the context of a screen the model already read in full, whose only news is what the model itself changed. `order`: the
 * children, in order, of each container that no longer has them as in that screen. */
export function shortScreenContext(view: string, rev: number, version: LanguageVersion = '1.0',
  order: Record<string, readonly string[]> = {}): string {
  const lists = Object.entries(order).filter(([, children]) => children.length).map(([id, children]) => `${id} > ${children.join(',')}`);
  return `${shortHeader(view, rev)} the one above with the changes you wrote since then, all applied.`
    + (lists.length ? `\nThe order now:\n${lists.join('\n')}` : '') + '\n\n'
    + reminder(view, version === '1.1' ? FENCE_11 : LANG_FENCE);
}

/** How many short contexts in a row are sent before repeating the whole screen. */
const SHORT_CONTEXTS_IN_A_ROW = 3;

/** A screen action, `pacai.ui.action/1`: what the app returns when the user taps or submits something. */
export interface ScreenActionData {
  view: string;
  rev: number;
  node: string;
  event: string;
  name: string;
  values: Record<string, Json>;
  item?: Json;
}

/** `accion_para_el_modelo`: the user message the model reads for a `send` action. `texts`: what the user sees
 * written (the button label, the chosen row…); `currentRev`: the current revision of the view (null if it does not
 * exist); `screen`: if given, the lines of the view, which go after. */
export function actionMessage(texts: string[], data: ScreenActionData, currentRev: number | null, screen = ''): string {
  const kept: Record<string, unknown> = {};
  for (const k of ['view', 'node', 'event', 'name', 'values', 'item'] as const) {
    if (hasKey(data, k) && data[k] !== undefined) kept[k] = data[k];
  }
  let notice = '';
  if (currentRev !== null && data.rev < currentRev) {
    notice = `\nOjo: el usuario tenía delante la revisión ${data.rev} de la pantalla y ya va por la ${currentRev}; `
      + 'puede que la acción esté desfasada.';
  } else if (currentRev === null) {
    notice = '\nOjo: esa pantalla no existe en esta sesión.';
  }
  const summary = texts.filter((t) => strip(t)).join('\n');
  return (summary ? summary + '\n\n' : '') + '[Acción en la pantalla] ' + dumps(kept, { ensureAscii: false }) + notice
    + (screen ? `\nPantalla ${data.view} ahora:\n${screen}` : '');
}

// -- the conversation -----------------------------------------------------------------------------------------------

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }

/** The only thing the harness provides: call the model with these messages (the system one first) and return its text,
 * in chunks or whole. */
export type ModelFunction =
  (messages: ChatMessage[], options: { signal?: AbortSignal }) => AsyncIterable<string> | Promise<string>;

/** An action for `act`: the `data` of `pacai.ui.action/1` and, optionally, what the user saw written. */
export interface ScreenAction extends ScreenActionData {
  /** The texts that go with the action (for example «Abrir ticket: Login fails»). */
  texts?: string[];
  /** A single text: it is added to `texts`. */
  summary?: string;
}

/** What happened to each ```pacai-ui-lang block of a reply. */
export interface AppliedBlock {
  /** The view of the block (`view=`), or the one the engine inferred; null if unknown. */
  view: string | null;
  /** The change applied to `screens`, or null if the whole block was rejected. */
  data: ScreenUpdate | null;
  /** The errors: the lines that were discarded or, with `data` null, why the block was rejected. */
  errors: string[];
  /** What the engine fixed without changing what was asked. */
  repairs: string[];
}

export type ConversationEvent =
  /** Model prose (what is not a screen), as it arrives. */
  | { type: 'text'; delta: string }
  /** A screen change. `partial: true`: a chunk of a new screen while it is being written (`patch` with the
   * revision it will have); the applied change always arrives at the end, `partial: false`. */
  | { type: 'screen'; update: ScreenUpdate; partial: boolean; errors: string[]; repairs: string[] }
  /** A whole rejected block: if it was painted in chunks, the app removes it. */
  | { type: 'rejected'; view: string | null; errors: string[]; repairs?: string[] }
  /** If a retry is pending, what the model is asked in order to fix the block. */
  | { type: 'retry'; request: string }
  /** The reply was cut (`signal`): it does not enter the history and what was painted in chunks is removed. */
  | { type: 'aborted' }
  /** End of the turn. */
  | { type: 'done'; text: string; applied: AppliedBlock[] };

export interface TurnOptions {
  signal?: AbortSignal;
  onEvent?: (event: ConversationEvent) => void;
}

export interface TurnResult {
  /** The whole text of the model's reply. */
  text: string;
  applied: AppliedBlock[];
  /** Whether a fix had to be requested. `error`: the call failed and the screen keeps the first reply. */
  retry?: { request: string; text: string; applied: AppliedBlock[]; error?: unknown };
}

export interface ConversationOptions extends ReaderOptions {
  catalog: CatalogCore;
  model: ModelFunction;
  /** The harness's own instructions: they go before the format prompt, separated by a blank line. */
  system?: string;
  /** Preamble, rules and example screens for the PACAI UI Lang manual. */
  promptOptions?: SystemPromptOptions;
  /** Ask the model, once, to fix the rejected lines. On by default in revision 1.2. */
  retry?: boolean;
  /** Send the whole screen after each change, instead of the short 1.5 context. Needed if the harness gives the
   * model less history than `messages`. */
  fullContext?: boolean;
}

export interface ConversationJSON {
  version: 1;
  messages: ChatMessage[];
  screens: ScreensJSON;
}

/** What is needed to request the retry of a block and apply the reply. */
type Retry = ViewRetry | {
  request: string;
  view: string;
  version: LanguageVersion;
  parser: StreamParser | null;          // a creation: the retry redoes its lines; null: the block is sent again
};

const MARKER = /```|~~~|:::|\*\*\*/;
const FENCE_TAIL = /[`~:*]+$/;

function copy<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

/** The start of a half-written line that can already be taken as good: up to what may be a fence. */
function safePrefix(line: string): string {
  const m = MARKER.exec(line);
  return rstrip(m ? line.slice(0, m.index) : line.replace(FENCE_TAIL, ''));
}

function prose(chunks: Chunk[]): string {
  return chunks.map((t) => (t.type === 'text' ? t.text : '')).join('');
}

/**
 * Reads the model's reply as it arrives: the prose (without the screens) and the first new screen node by node,
 * like the engine's `parcial`. What goes out is never withdrawn: a half-written line that may be a fence waits.
 */
class Reader {
  text = '';
  private completeText = '';                  // up to the last line break
  private read: ReturnType<typeof splitWithState> = { trozos: [], abierto: false, pending: false };
  private sent = '';                   // the prose already sent
  private stream: StreamParser | null = null;
  private view = '';
  private rev = 0;
  private version: LanguageVersion = '1.0';
  private given = '';                      // what was already given to the stream
  private body: { de: Chunk; texto: string; tail: string | null } | null = null;   // the block up to the last complete line
  private uiEnded = false;
  private clean: { trozos: Chunk[]; output: string; held: boolean } | null = null;   // of the last complete line

  constructor(private readonly screens: Screens, private readonly emit: (e: ConversationEvent) => void) {}

  push(chunk: string): void {
    this.text += chunk;
    const end = this.text.lastIndexOf('\n') + 1;
    if (end !== this.completeText.length) {
      this.completeText = this.text.slice(0, end);
      this.read = splitWithState(this.completeText, true, this.screens.language === '1.1', false, this.screens.catalog, this.screens.compat);
    }
    const cutMidId = this.text.slice(end);
    if (this.mayBeChange(cutMidId)) return;
    this.prose(this.proseOf(this.read.trozos, this.read.abierto || this.read.pending ? '' : cutMidId));
    this.screen(cutMidId);
  }

  /** The prose of what has arrived. 1.4: without the lost screens, and without what may still be one. */
  private proseOf(chunks: Chunk[], cutMidId: string | null): string {
    const safe = cutMidId === null ? '' : safePrefix(cutMidId);
    if (!partials(this.screens.compat)) return prose(chunks) + safe;
    if (this.clean?.trozos !== chunks) this.clean = { trozos: chunks, ...this.withoutLost(chunks, cutMidId === null) };
    const { output: output, held: held } = this.clean;
    return held || (cutMidId !== null && canOpen(cutMidId)) ? output : output + safe;
  }

  private withoutLost(chunks: Chunk[], final: boolean): { output: string; held: boolean } {
    const vistas = vistasDe(this.screens);
    let output = '';
    for (const [k, t] of chunks.entries()) {
      if (t.type !== 'text') continue;
      const latest = k === chunks.length - 1;
      const { parts, pending } = separateLost(t.text, this.screens.catalog, (id) => vistas.knows(id), final || !latest);
      output += parts.map((p) => (p.lost ? '' : p.texto)).join('');
      if (latest && (pending || parts[parts.length - 1]?.lost)) return { output, held: true };
    }
    return { output, held: false };
  }

  /** 1.4: a change without a fence is not prose. While it may be one, it waits; the first line that is not releases it. */
  private mayBeChange(cutMidId: string): boolean {
    const vistas = vistasDe(this.screens);
    const ids = [...(this.screens.last === null ? [] : vistas.get(this.screens.last)!.nodos.keys()), 'undo'];
    if (this.screens.last === null || !partials(this.screens.compat) || this.sent) return false;
    if (strip(this.completeText)) return vistas.strayChange(this.completeText) !== null;
    const firstLine = strip(cutMidId).replace(/^[-~]/, '');
    const id = /^[a-z0-9_]*/.exec(firstLine)![0];
    return id === firstLine ? ids.some((other) => other.startsWith(id)) : ids.includes(id) && /^[\s[]/.test(firstLine.slice(id.length));
  }

  /** The end: the missing prose, with the whole text. */
  close(): void {
    if (vistasDe(this.screens).strayChange(this.text)) return;
    this.prose(this.proseOf(split(this.text, true, this.screens.language === '1.1', this.screens.catalog, this.screens.compat), null));
  }

  private prose(candidate: string): void {
    if (candidate.length > this.sent.length && candidate.startsWith(this.sent)) {
      this.emit({ type: 'text', delta: candidate.slice(this.sent.length) });
      this.sent = candidate;
    }
  }

  private screen(cutMidId: string): void {
    if (this.uiEnded) return;
    const { trozos: chunks, abierto: open } = this.read;
    const k = chunks.findIndex((t) => t.type === 'ui' && t.attrs.lang === true);
    if (k < 0) return;
    const block = chunks[k] as { type: 'ui'; attrs: Attrs; lines: string[] };
    if (this.stream === null) {
      const view = block.attrs.view;
      // Only a new screen with its view=: a change would publish a root without the children it does not repeat.
      if (typeof view !== 'string' || !NAME.test(view) || Object.keys(this.screens.get(view)?.nodes ?? {}).length) {
        this.uiEnded = true;
        return;
      }
      this.version = block.attrs.lang11 === true ? '1.1' : '1.0';
      this.stream = new StreamParser(this.screens.catalog, { version: this.version, compat: this.screens.compat });
      this.view = view;
      this.rev = (this.screens.rev(view) ?? 0) + 1;
    }
    const following = open && k === chunks.length - 1;
    if (this.body?.de !== block) this.body = { de: block, texto: block.lines.map((l) => l + '\n').join(''), tail: null };
    const { texto: text, tail: given } = this.body;
    const tail = following && !MARKER.test(cutMidId) ? safePrefix(cutMidId) : '';
    if (!following) this.uiEnded = true;
    // Between two line breaks only the half-written line changes: the rest was already compared.
    if (given === null ? !(text + tail).startsWith(this.given) : !tail.startsWith(given)) {
      this.uiEnded = true;                  // the block was opened again: wait for the end
      return;
    }
    const fresh = given === null ? (text + tail).slice(this.given.length) : tail.slice(given.length);
    this.given = text + tail;
    this.body.tail = tail;
    if (!fresh) return;
    for (const nodes of this.stream.push(fresh)) {
      if (!nodes.length) continue;
      this.emit({ type: 'screen', partial: true, errors: [], repairs: fenceRepairs(block.attrs),
        update: { view: this.view, op: 'patch', rev: this.rev, nodes: copy(nodes), ...(this.version === '1.1' && { version: this.version }) } });
    }
  }
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    const reason: unknown = signal.reason;
    throw reason instanceof Error ? reason : Object.assign(new Error('Aborted'), { name: 'AbortError' });
  }
}

/**
 * A conversation with screens, with no UI and no dependency on any harness: it keeps the history the model sees and
 * the screens, and runs the whole cycle. The core (`prepareUser`, `prepareAction`, `receiveAssistant`) is pure and
 * synchronous; `say` and `act` wrap it with the call to the model.
 *
 * `messages` is the history without the system message; `modelMessages()` is what the model receives, with it in front.
 */
export class PacaiConversation {
  readonly catalog: CatalogCore;
  readonly model: ModelFunction;
  readonly system: string | undefined;
  readonly promptOptions: SystemPromptOptions | undefined;
  readonly retry: boolean;
  messages: ChatMessage[] = [];
  screens: Screens;
  readonly fullContext: boolean;
  private retryPlan: Retry | null = null;
  /** The screen the model last read in full and the revision its changes have reached since then. */
  private view: { de: Screens; nombre: string; cabecera: string; rev: number; shortCount: number;
    /** The children of each node in the screen it read, and the nodes that have them differently since then. */
    children: Map<string, string>; moved: Set<string> } | null = null;

  constructor(options: ConversationOptions) {
    this.catalog = options.catalog;
    this.model = options.model;
    this.system = options.system;
    this.promptOptions = options.promptOptions;
    this.screens = new Screens(options.catalog, options);
    this.retry = options.retry ?? (this.screens.compat !== '1.0');
    this.fullContext = options.fullContext ?? !extended(this.screens.compat);
  }

  /** The system message: `system` (if given), a blank line and `systemPrompt(catalog, promptOptions)`. */
  get systemMessage(): ChatMessage {
    const format = systemPrompt(this.catalog, { compat: this.screens.compat, ...this.promptOptions });
    // The base manual starts with a line break: after `system` it is removed to leave a blank line.
    return { role: 'system', content: this.system ? this.system.trimEnd() + '\n\n' + format.trimStart() : format };
  }

  /** What the model receives: the system message and the history. */
  modelMessages(): ChatMessage[] {
    return [this.systemMessage, ...this.messages];
  }

  // -- the pure core ----------------------------------------------------------------------------------------------

  /** The context of the `view` screen (or the last one that changed), unless the model already has it at that revision. */
  private context(view: string | null): string {
    const name = view ?? this.screens.last;
    if (!name || this.screens.rev(name) === null) return '';
    const rev = this.screens.rev(name);
    const version = this.screens.version(name) ?? '1.0';
    const header = screenHeader(name, rev, version);
    const read = (text: string): boolean => this.messages.some((m) => m.role === 'user' && m.content.includes(text));
    if (read(header)) return '';
    const { view: readView } = this;
    const fence = `${HOW_TO_CHANGE}the same \`\`\`${version === '1.1' ? FENCE_11 : LANG_FENCE} view=`;
    const brief = this.messages.some((m) => m.role === 'user' && m.content.startsWith('Current screen (') && m.content.includes(fence));
    const whole = screenContext(name, rev, this.screens.lines(name), version, this.screens.compat, { brief });
    if (!this.fullContext && brief && rev !== null && readView !== null && readView.de === this.screens && readView.nombre === name
      && readView.rev === rev && read(readView.cabecera)) {
      if (read(shortHeader(name, rev))) return '';
      const nodes = this.screens.get(name)?.nodes ?? {};
      // One that goes back to its order is also sent: another short context may have said otherwise.
      for (const node of Object.values(nodes)) {
        if ((node.children ?? []).join() !== (readView.children.get(node.id) ?? '')) readView.moved.add(node.id);
      }
      const shortContext = shortScreenContext(name, rev, version,
        Object.fromEntries([...readView.moved].filter((id) => hasKey(nodes, id)).map((id) => [id, nodes[id]!.children ?? []])));
      if (readView.shortCount < SHORT_CONTEXTS_IN_A_ROW && shortContext.length < whole.length) {   // a minimal screen is shorter in full
        readView.shortCount++;
        return shortContext;
      }
    }
    const children = new Map(Object.values(this.screens.get(name)?.nodes ?? {}).map((n) => [n.id, (n.children ?? []).join()]));
    this.view = rev === null ? null : { de: this.screens, nombre: name, cabecera: header, rev, shortCount: 0, children, moved: new Set() };
    return whole;
  }

  private turn(text: string, view: string | null): ChatMessage[] {
    const added: ChatMessage[] = [];
    const previous = this.context(view);
    if (previous) added.push({ role: 'user', content: previous });
    added.push({ role: 'user', content: text });
    added.push({ role: 'user', content: LANGUAGE_REMINDER });
    this.messages.push(...added);
    this.retryPlan = null;
    return added;
  }

  /** A user message: adds to the history the screen context (if needed), the message and the language line.
   * Returns the added messages. */
  prepareUser(text: string): ChatMessage[] {
    return this.turn(text, null);
  }

  /** A screen action: like `prepareUser`, with the text of `actionMessage` and the context of its view. */
  prepareAction(action: ScreenAction): ChatMessage[] {
    const texts = [...(action.texts ?? []), ...(action.summary !== undefined ? [action.summary] : [])];
    const exists = this.screens.rev(action.view) !== null;
    const text = actionMessage(texts, action, this.screens.rev(action.view), '');
    return this.turn(text, exists ? action.view : null);
  }

  /** The model's whole reply: it enters the history and each ```pacai-ui-lang block is applied to `screens`.
   * With `retry: true`, `retryRequest` then says whether a fix must be requested. */
  receiveAssistant(text: string): AppliedBlock[] {
    this.messages.push({ role: 'assistant', content: text });
    this.retryPlan = null;
    const appliedBlocks: AppliedBlock[] = [];
    const vistas = vistasDe(this.screens);
    vistas.startReply();
    const stray = vistas.strayChange(text);
    const blocks: Block[] = stray ? [stray] : splitMessageLang(text, this.screens);
    const { view: parsed } = this;
    const upToDate = parsed !== null && parsed.de === this.screens && this.screens.rev(parsed.nombre) === parsed.rev;
    const undoes = parsed !== null && blocks.some((b) => undoCount(b.lines, (id) => hasKey(this.screens.get(parsed.nombre)?.nodes ?? {}, id)) > 0);
    for (const chunk of blocks) {
      const view = typeof chunk.attrs.view === 'string' ? chunk.attrs.view : null;
      const creation = view !== null && !Object.keys(this.screens.get(view)?.nodes ?? {}).length;
      // Another block of the same view makes the fix of the previous one pointless: it is no longer the same revision.
      const sameView = this.screens.compat !== '1.0' && this.retryPlan !== null && this.retryPlan.view === view;
      const prior: Retry | null = this.retryPlan;
      if (sameView) this.retryPlan = null;
      const r = applyBlock(this.screens, chunk.attrs, chunk.lines, this.retry && this.retryPlan === null, chunk.unclosed);
      if (sameView && r.data === null) this.retryPlan = prior;
      appliedBlocks.push({ view: r.data?.view ?? view, data: r.data, errors: r.errors, repairs: r.repairs });
      if (this.retry && (r.errors.length || vistasDe(this.screens).retryPlan) && this.retryPlan === null) {
        const version = chunk.attrs.lang11 === true ? '1.1' : '1.0';
        if (this.screens.compat !== '1.0') {
          const plan = vistasDe(this.screens).retryPlan;
          const fence = version === '1.1' ? FENCE_11 : LANG_FENCE;
          if (plan) this.retryPlan = { ...plan, request: `Use \`\`\`${fence} view=${plan.view}\n${plan.request}` };
        } else this.retryPlan = this.prepareRetry10(view, creation, chunk.lines, r.errors, version);
      }
    }
    // The short context only holds if the screen is the one the model read plus one change of its own, as it wrote it.
    if (parsed !== null && blocks.length) {
      const [single] = appliedBlocks;
      if (upToDate && !undoes && appliedBlocks.length === 1 && single!.data?.op === 'patch' && single!.data.view === parsed.nombre
        && !single!.errors.length && !single!.repairs.length) parsed.rev = single!.data.rev;
      else this.view = null;
    }
    const unread = stray ? null : unreadScreen(text, this.screens);
    if (unread !== null) {
      this.view = null;
      const applied = appliedBlocks.filter((a) => a.data !== null).pop();
      if (applied) {
        applied.repairs.push(LOST_COPY);
        return appliedBlocks;
      }
      appliedBlocks.push({ view: null, data: null, errors: [unread], repairs: [] });
      // One in JSON only gets a notice: the app decides whether to ask for it again.
      if (unread === LOST_BLOCK && this.retry && this.retryPlan === null) {
        const version = this.screens.language;
        this.retryPlan = { view: '', parser: null, version, request: askForLostBlock(version, this.screens.last) };
      }
    }
    return appliedBlocks;
  }

  private prepareRetry10(view: string | null, creation: boolean, lines: string[], errors: string[], version: LanguageVersion): Retry {
    if (view !== null && creation) {
      const parser = new StreamParser(this.catalog, { version, compat: '1.0' });
      parser.push(lines.join('\n') + '\n');
      const { diagnostics } = parser.close();
      if (diagnostics.length) {
        return { view: view, parser, version, request: parser.retryRequest(diagnostics)
          + `\nDevuélvelas en un bloque \`\`\`${version === '1.1' ? FENCE_11 : LANG_FENCE} con el mismo view.` };
      }
    }
    return { view: view ?? '', parser: null, version, request: 'El motor rechazó el bloque: ' + errors.slice(0, 8).join('; ')
      + '\nVuelve a mandar el bloque entero, corregido.' };
  }

  /** With `retry: true`, after `receiveAssistant`: what to ask the model (once), or null. */
  get retryRequest(): string | null {
    return this.retryPlan?.request ?? null;
  }

  /** Adds the retry request to the history. Returns the added message, or null if there is nothing to ask. */
  prepareRetry(): ChatMessage | null {
    if (this.retryPlan === null) return null;
    const message: ChatMessage = { role: 'user', content: this.retryPlan.request };
    this.messages.push(message);
    return message;
  }

  /** The reply to the retry. A creation redoes only its lines (`StreamParser.retry`); a rejected change is applied
   * like one more reply. It is not asked again. */
  receiveRetry(text: string): AppliedBlock[] {
    const retryPlan = this.retryPlan;
    this.view = null;
    if (retryPlan === null) throw new Error('No hay ningún reintento pendiente.');
    if ('apply' in retryPlan) {
      this.messages.push({ role: 'assistant', content: text });
      this.retryPlan = null;
      const blocks = splitMessageLang(text, this.screens);
      const block = blocks.find((b) => b.attrs.view === retryPlan.view) ?? blocks.find((b) => !hasKey(b.attrs, 'view'));
      if (!block && blocks.length) {
        return [{ view: retryPlan.view, data: null, errors: [`El reintento esperaba view=${retryPlan.view}.`], repairs: [] }];
      }
      const result = retryPlan.apply(block?.lines.join('\n') ?? text, block?.unclosed);
      return [{ view: retryPlan.view, ...result, repairs: [...fenceRepairs(block?.attrs), ...result.repairs] }];
    }
    if (retryPlan.parser === null) {
      const appliedBlocks = this.receiveAssistant(text);
      this.retryPlan = null;
      return appliedBlocks;
    }
    this.messages.push({ role: 'assistant', content: text });
    this.retryPlan = null;
    const blocks = splitMessageLang(text, this.screens);
    const block = blocks.find((b) => b.attrs.view === retryPlan.view || !hasKey(b.attrs, 'view'));
    const lines = block ? block.lines : text.split('\n').filter((l) => strip(l));
    const { nodes, diagnostics } = retryPlan.parser.retry(lines.join('\n'));
    const errors = diagnostics.map(textOf);
    const repairs = fenceRepairs(block?.attrs);
    if (!nodes.length) return [{ view: retryPlan.view, data: null, errors: errors, repairs }];
    const vistas = vistasDe(this.screens);
    vistas.repairs = [...repairs, ...retryPlan.parser.repairs];
    const data = vistas.replace(retryPlan.view, nodes, retryPlan.version);
    return [{ view: retryPlan.view, data, errors: errors, repairs: [...vistas.repairs] }];
  }

  // -- with the model ---------------------------------------------------------------------------------------------

  /** A user message: prepares it, calls the model, emits what arrives and applies the reply. */
  say(text: string, options: TurnOptions = {}): Promise<TurnResult> {
    this.prepareUser(text);
    return this.responder(options);
  }

  /** A screen action (`pacai.ui.action/1`): like `say`, with the text of `actionMessage`. */
  act(action: ScreenAction, options: TurnOptions = {}): Promise<TurnResult> {
    this.prepareAction(action);
    return this.responder(options);
  }

  private async ask(options: TurnOptions, reader: Reader | null): Promise<string> {
    const { signal } = options;
    throwIfAborted(signal);
    const output = this.model(this.modelMessages(), { signal });
    let text = '';
    // A promise is recognized by its `then` (not by `Symbol.asyncIterator`, which not every JS engine has).
    if (typeof (output as Promise<string>).then === 'function') {
      text = await (output as Promise<string>);
      throwIfAborted(signal);
      reader?.push(text);
    } else {
      for await (const chunk of output as AsyncIterable<string>) {
        throwIfAborted(signal);
        text += chunk;
        reader?.push(chunk);
      }
    }
    throwIfAborted(signal);
    return text;
  }

  private async responder(options: TurnOptions): Promise<TurnResult> {
    const emit = options.onEvent ?? (() => {});
    const reader = new Reader(this.screens, emit);
    let text: string;
    try {
      text = await this.ask(options, reader);
    } catch (exc) {
      if (options.signal?.aborted) emit({ type: 'aborted' });
      throw exc;
    }
    reader.close();
    const applied = this.receiveAssistant(text);
    notify(applied, emit, this.screens.compat);
    const result: TurnResult = { text: text, applied };
    const request = this.retryRequest;
    if (request !== null) {
      emit({ type: 'retry', request });
      this.prepareRetry();
      let other: string;
      try {
        other = await this.ask(options, null);
      } catch (exc) {
        this.retryPlan = null;
        if (this.screens.compat !== '1.0') this.messages.pop();   // the request is left without a reply: out of the history
        if (options.signal?.aborted) emit({ type: 'aborted' });
        if (options.signal?.aborted || this.screens.compat === '1.0') throw exc;
        // The first reply is already applied: the turn counts, without the fix.
        result.retry = { request, text: '', applied: [], error: exc };
        emit({ type: 'done', text: text, applied });
        return result;
      }
      const appliedBlocks = this.receiveRetry(other);
      notify(appliedBlocks, emit, this.screens.compat);
      result.retry = { request, text: other, applied: appliedBlocks };
    }
    emit({ type: 'done', text: text, applied });
    return result;
  }

  // -- save and restore -------------------------------------------------------------------------------------------

  /** The history (without the system message) and the screens, to save them. */
  toJSON(): ConversationJSON {
    return { version: 1, messages: copy(this.messages), screens: this.screens.toJSON() };
  }

  /** A conversation saved with `toJSON`. The catalog, the model and the options are given again. */
  static fromJSON(json: ConversationJSON, options: ConversationOptions): PacaiConversation {
    if (!isObj(json) || json.version !== 1) throw new Error('Conversación guardada desconocida.');
    const conversation = new PacaiConversation(options);
    conversation.messages = copy(json.messages);
    conversation.screens = Screens.fromJSON(options.catalog, json.screens, options);
    return conversation;
  }
}

function notify(appliedBlocks: AppliedBlock[], emit: (e: ConversationEvent) => void, compat: ReaderCompatibility): void {
  for (const a of appliedBlocks) {
    if (a.data === null) emit({ type: 'rejected', view: a.view, errors: a.errors,
      ...(compat !== '1.0' && a.repairs.length && { repairs: a.repairs }) });
    else emit({ type: 'screen', update: a.data, partial: false, errors: a.errors, repairs: a.repairs });
  }
}

/** `unclosed`: the text ended without the closing fence. */
interface Block { attrs: Attrs; lines: string[]; unclosed?: boolean }

/** The ```pacai-ui-lang blocks of a reply (the ```pacai-ui ones with JSON are not applied here). */
function splitMessageLang(text: string, screens: Screens): Block[] {
  const output: Block[] = [];
  const { trozos: chunks, abierto: open } = splitWithState(text, true, screens.language === '1.1', true, screens.catalog, screens.compat);
  for (const [k, t] of chunks.entries()) {
    if (t.type === 'ui' && t.attrs.lang) output.push({ attrs: t.attrs, lines: t.lines, unclosed: open && k === chunks.length - 1 });
  }
  return output;
}

/** 1.4: the notice for a screen that never opened as a block. 1.5: also the one for a `pacai-ui` fence, which is the JSON one. */
function unreadScreen(text: string, screens: Screens): string | null {
  if (!partials(screens.compat)) return null;
  const vistas = vistasDe(screens);
  const chunks = split(text, true, screens.language === '1.1', screens.catalog, screens.compat);
  if (chunks.some((t) => t.type === 'text'
    && separateLost(t.text, screens.catalog, (id) => vistas.knows(id)).parts.some((p) => p.lost))) return LOST_BLOCK;
  const jsonBlocks = extended(screens.compat) ? chunks.filter((t) => t.type === 'ui' && !t.attrs.lang && t.lines.length) : [];
  if (!jsonBlocks.length) return null;
  return jsonBlocks.some((t) => t.type === 'ui' && !isJson(t.lines.join('\n'))) ? LOST_BLOCK : JSON_BLOCK;
}

/** What the model is asked for: the same block with a header that can be read. */
function askForLostBlock(version: LanguageVersion, last: string | null): string {
  return 'The screen in your last answer was not shown because the first line of its block could not be read. Write the same block '
    + `again. Its first line must be exactly:\n\`\`\`${version === '1.1' ? FENCE_11 : LANG_FENCE} view=name\n`
    + 'where name is a short id in a-z, 0-9 and _'
    + (last === null ? '' : ` (use view=${last} if the block changes the current screen)`)
    + ', and its last line must be ```. Return only the block.';
}
