/**
 * PacaiConversation reúne los mensajes para el modelo y aplica sus respuestas a las pantallas.
 * El orden, la deduplicación del contexto y los textos del ciclo 1.0 están fijados en los vectores de conversaciones.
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

// -- las piezas -----------------------------------------------------------------------------------------------------

/** `LINEA_IDIOMA`: va como mensaje de usuario aparte, justo después del mensaje (o de la acción) del usuario. */
export const LANGUAGE_REMINDER = '(Write the texts of the screen in the language of the message above.)';

/** `cabecera_de_pantalla`: la primera línea del contexto de pantalla. Se busca en el historial para no repetirlo. */
export function screenHeader(view: string, rev: number | null, version: LanguageVersion = '1.0'): string {
  return `Current screen (view=${view}, ${version === '1.1' ? 'PACAI UI Lang 1.1, ' : ''}rev ${rev === null ? 'None' : rev}), what you sent:`;
}

/** 1.3: junto a la pantalla y no en el manual, donde no servía. Sin esto, al reescribir una tabla entera el modelo traducía
 * sus títulos al idioma del mensaje o le ponía una acción que no tenía. */
const REST_UNCHANGED = '- In a line you write, change only what the message asks for and copy the rest from the screen above: its '
  + 'texts in the language they have, even if the message is in another one, and the same @events. If the line has no @event there, '
  + 'it has none here.\n';

/** 1.4: cómo se escribe un cambio parcial. Va entero la primera vez; mientras siga en el historial basta el recordatorio. */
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

/** `pantalla_para_el_modelo`: lo que lee el modelo antes del mensaje del usuario cuando la pantalla cambió desde la
 * última vez que la vio: la pantalla entera, plana (con `> hijos`, ver `screenLines`), y cómo se cambia. `compat`: con
 * `1.0`, `1.2` o `1.3` sale el texto que tenían esos paquetes. `brief`: sólo el recordatorio, si el modelo ya leyó la
 * explicación en otro contexto de la misma conversación (1.4). */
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

/** `ui_lang.resumen`: la línea entera de cada nodo en PACAI UI Lang, plana y con `> hijos`, sin lo que el motor
 * hereda. `compat`: la lectura que las va a leer; con la 1.5 van en el orden en que se ven. */
export function screenLines(nodes: UINode[] | Record<string, UINode> | Map<string, UINode>, catalog: CatalogCore,
  compat: ReaderCompatibility = '1.5'): string {
  const list = Array.isArray(nodes) ? nodes : nodes instanceof Map ? [...nodes.values()] : Object.values(nodes);
  return toFlatLang(extended(compat) ? inOrder(list) : list, cards(catalog.paraCondiciones(extended(compat))));
}

const shortHeader = (view: string, rev: number): string => `Current screen (view=${view}, rev ${rev}):`;

/** 1.5: el contexto de una pantalla que el modelo ya leyó entera y que sólo tiene de nuevo lo que él mismo cambió. `order`: los hijos,
 * en su orden, de cada contenedor que ya no los tiene como en aquella pantalla. */
export function shortScreenContext(view: string, rev: number, version: LanguageVersion = '1.0',
  order: Record<string, readonly string[]> = {}): string {
  const lists = Object.entries(order).filter(([, children]) => children.length).map(([id, children]) => `${id} > ${children.join(',')}`);
  return `${shortHeader(view, rev)} the one above with the changes you wrote since then, all applied.`
    + (lists.length ? `\nThe order now:\n${lists.join('\n')}` : '') + '\n\n'
    + reminder(view, version === '1.1' ? FENCE_11 : LANG_FENCE);
}

/** Cuántos contextos cortos seguidos se mandan antes de repetir la pantalla entera. */
const SHORT_CONTEXTS_IN_A_ROW = 3;

/** Una acción de pantalla, `pacai.ui.action/1`: lo que devuelve la app cuando el usuario pulsa o envía algo. */
export interface ScreenActionData {
  view: string;
  rev: number;
  node: string;
  event: string;
  name: string;
  values: Record<string, Json>;
  item?: Json;
}

/** `accion_para_el_modelo`: el mensaje de usuario que lee el modelo por una acción `send`. `texts`: lo que el usuario
 * ve escrito (la etiqueta del botón, la fila elegida…); `currentRev`: la revisión actual de la vista (null si no
 * existe); `screen`: si se da, las líneas de la vista, que van detrás. */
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

// -- la conversación ------------------------------------------------------------------------------------------------

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }

/** Lo único que pone el arnés: llamar al modelo con estos mensajes (el de sistema, el primero) y devolver su texto,
 * a trozos o entero. */
export type ModelFunction =
  (messages: ChatMessage[], options: { signal?: AbortSignal }) => AsyncIterable<string> | Promise<string>;

/** Una acción para `act`: el `data` de `pacai.ui.action/1` y, si se quiere, lo que el usuario vio escrito. */
export interface ScreenAction extends ScreenActionData {
  /** Los textos que acompañan la acción (por ejemplo «Abrir ticket: Login fails»). */
  texts?: string[];
  /** Un texto único: se añade a `texts`. */
  summary?: string;
}

/** Lo que pasó con cada bloque ```pacai-ui-lang de una respuesta. */
export interface AppliedBlock {
  /** La vista del bloque (`view=`), o la que dedujo el motor; null si no se supo. */
  view: string | null;
  /** El cambio aplicado a `screens`, o null si el bloque entero se rechazó. */
  data: ScreenUpdate | null;
  /** Los errores: las líneas que se descartaron o, con `data` null, por qué se rechazó el bloque. */
  errors: string[];
  /** Lo que el motor arregló sin cambiar lo pedido. */
  repairs: string[];
}

export type ConversationEvent =
  /** Prosa del modelo (lo que no es una pantalla), según llega. */
  | { type: 'text'; delta: string }
  /** Un cambio de pantalla. `partial: true`: un trozo de una pantalla nueva mientras se escribe (`patch` con la
   * revisión que tendrá); al final llega siempre el cambio aplicado, `partial: false`. */
  | { type: 'screen'; update: ScreenUpdate; partial: boolean; errors: string[]; repairs: string[] }
  /** Un bloque rechazado entero: si se pintó a trozos, la app lo retira. */
  | { type: 'rejected'; view: string | null; errors: string[]; repairs?: string[] }
  /** Si hay un reintento pendiente, lo que se le pide al modelo para corregir el bloque. */
  | { type: 'retry'; request: string }
  /** La respuesta se cortó (`signal`): no entra en el historial y lo pintado a trozos se retira. */
  | { type: 'aborted' }
  /** Fin del turno. */
  | { type: 'done'; text: string; applied: AppliedBlock[] };

export interface TurnOptions {
  signal?: AbortSignal;
  onEvent?: (event: ConversationEvent) => void;
}

export interface TurnResult {
  /** El texto entero de la respuesta del modelo. */
  text: string;
  applied: AppliedBlock[];
  /** Si hizo falta pedir una corrección. `error`: la llamada falló y la pantalla se queda con la primera respuesta. */
  retry?: { request: string; text: string; applied: AppliedBlock[]; error?: unknown };
}

export interface ConversationOptions extends ReaderOptions {
  catalog: CatalogCore;
  model: ModelFunction;
  /** Las instrucciones propias del arnés: van delante del prompt del formato, separadas por una línea en blanco. */
  system?: string;
  /** Preámbulo, reglas y pantallas de ejemplo para el manual de PACAI UI Lang. */
  promptOptions?: SystemPromptOptions;
  /** Pedir al modelo, una vez, que corrija las líneas rechazadas. Activo por defecto en la revisión 1.2. */
  retry?: boolean;
  /** Mandar la pantalla entera tras cada cambio, en vez del contexto corto de la 1.5. Hace falta si el arnés le da al
   * modelo menos historial que el de `messages`. */
  fullContext?: boolean;
}

export interface ConversationJSON {
  version: 1;
  messages: ChatMessage[];
  screens: ScreensJSON;
}

/** Lo que hace falta para pedir el reintento de un bloque y aplicar la respuesta. */
type Retry = ViewRetry | {
  request: string;
  view: string;
  version: LanguageVersion;
  parser: StreamParser | null;          // un alta: el reintento rehace sus líneas; null: se reenvía el bloque
};

const MARKER = /```|~~~|:::|\*\*\*/;
const FENCE_TAIL = /[`~:*]+$/;

function copy<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

/** El principio de una línea a medias que ya se puede dar por bueno: hasta antes de lo que puede ser una valla. */
function safePrefix(line: string): string {
  const m = MARKER.exec(line);
  return rstrip(m ? line.slice(0, m.index) : line.replace(FENCE_TAIL, ''));
}

function prose(chunks: Chunk[]): string {
  return chunks.map((t) => (t.type === 'text' ? t.text : '')).join('');
}

/**
 * Lee la respuesta del modelo mientras llega: la prosa (sin las pantallas) y la primera pantalla nueva nodo a nodo,
 * como el `parcial` del motor. Lo que sale ya no se retira: una línea a medias que puede ser una valla espera.
 */
class Lector {
  texto = '';
  private completeText = '';                  // hasta el último salto de línea
  private read: ReturnType<typeof splitWithState> = { trozos: [], abierto: false, pending: false };
  private sent = '';                   // la prosa que ya salió
  private stream: StreamParser | null = null;
  private vista = '';
  private rev = 0;
  private version: LanguageVersion = '1.0';
  private dado = '';                      // lo que ya se le dio al flujo
  private body: { de: Chunk; texto: string; tail: string | null } | null = null;   // el bloque hasta la última línea completa
  private uiEnded = false;
  private clean: { trozos: Chunk[]; output: string; held: boolean } | null = null;   // de la última línea completa

  constructor(private readonly screens: Screens, private readonly emit: (e: ConversationEvent) => void) {}

  push(chunk: string): void {
    this.texto += chunk;
    const end = this.texto.lastIndexOf('\n') + 1;
    if (end !== this.completeText.length) {
      this.completeText = this.texto.slice(0, end);
      this.read = splitWithState(this.completeText, true, this.screens.language === '1.1', false, this.screens.catalog, this.screens.compat);
    }
    const aMedias = this.texto.slice(end);
    if (this.mayBeChange(aMedias)) return;
    this.prose(this.proseOf(this.read.trozos, this.read.abierto || this.read.pending ? '' : aMedias));
    this.pantalla(aMedias);
  }

  /** La prosa de lo que ha llegado. 1.4: sin las pantallas perdidas, y sin lo que todavía puede serlo. */
  private proseOf(chunks: Chunk[], aMedias: string | null): string {
    const safe = aMedias === null ? '' : safePrefix(aMedias);
    if (!partials(this.screens.compat)) return prose(chunks) + safe;
    if (this.clean?.trozos !== chunks) this.clean = { trozos: chunks, ...this.withoutLost(chunks, aMedias === null) };
    const { output: salida, held: retenido } = this.clean;
    return retenido || (aMedias !== null && canOpen(aMedias)) ? salida : salida + safe;
  }

  private withoutLost(chunks: Chunk[], final: boolean): { output: string; held: boolean } {
    const vistas = vistasDe(this.screens);
    let output = '';
    for (const [k, t] of chunks.entries()) {
      if (t.type !== 'text') continue;
      const latest = k === chunks.length - 1;
      const { partes, pending } = separateLost(t.text, this.screens.catalog, (id) => vistas.knows(id), final || !latest);
      output += partes.map((p) => (p.lost ? '' : p.texto)).join('');
      if (latest && (pending || partes[partes.length - 1]?.lost)) return { output, held: true };
    }
    return { output, held: false };
  }

  /** 1.4: un cambio sin valla no es prosa. Mientras pueda serlo, espera; la primera línea que no lo es lo suelta. */
  private mayBeChange(aMedias: string): boolean {
    const vistas = vistasDe(this.screens);
    const ids = [...(this.screens.last === null ? [] : vistas.get(this.screens.last)!.nodos.keys()), 'undo'];
    if (this.screens.last === null || !partials(this.screens.compat) || this.sent) return false;
    if (strip(this.completeText)) return vistas.strayChange(this.completeText) !== null;
    const firstLine = strip(aMedias).replace(/^[-~]/, '');
    const id = /^[a-z0-9_]*/.exec(firstLine)![0];
    return id === firstLine ? ids.some((other) => other.startsWith(id)) : ids.includes(id) && /^[\s[]/.test(firstLine.slice(id.length));
  }

  /** El final: la prosa que faltaba, con el texto entero. */
  close(): void {
    if (vistasDe(this.screens).strayChange(this.texto)) return;
    this.prose(this.proseOf(split(this.texto, true, this.screens.language === '1.1', this.screens.catalog, this.screens.compat), null));
  }

  private prose(candidate: string): void {
    if (candidate.length > this.sent.length && candidate.startsWith(this.sent)) {
      this.emit({ type: 'text', delta: candidate.slice(this.sent.length) });
      this.sent = candidate;
    }
  }

  private pantalla(aMedias: string): void {
    if (this.uiEnded) return;
    const { trozos: chunks, abierto: open } = this.read;
    const k = chunks.findIndex((t) => t.type === 'ui' && t.attrs.lang === true);
    if (k < 0) return;
    const block = chunks[k] as { type: 'ui'; attrs: Attrs; lines: string[] };
    if (this.stream === null) {
      const view = block.attrs.view;
      // Sólo una pantalla nueva con su view=: un cambio publicaría un root sin los hijos que no repite.
      if (typeof view !== 'string' || !NAME.test(view) || Object.keys(this.screens.get(view)?.nodes ?? {}).length) {
        this.uiEnded = true;
        return;
      }
      this.version = block.attrs.lang11 === true ? '1.1' : '1.0';
      this.stream = new StreamParser(this.screens.catalog, { version: this.version, compat: this.screens.compat });
      this.vista = view;
      this.rev = (this.screens.rev(view) ?? 0) + 1;
    }
    const following = open && k === chunks.length - 1;
    if (this.body?.de !== block) this.body = { de: block, texto: block.lines.map((l) => l + '\n').join(''), tail: null };
    const { texto: text, tail: dada } = this.body;
    const tail = following && !MARKER.test(aMedias) ? safePrefix(aMedias) : '';
    if (!following) this.uiEnded = true;
    // Entre dos saltos de línea sólo cambia la línea a medias: lo demás ya se comparó.
    if (dada === null ? !(text + tail).startsWith(this.dado) : !tail.startsWith(dada)) {
      this.uiEnded = true;                  // el bloque se volvió a abrir: espera al final
      return;
    }
    const fresh = dada === null ? (text + tail).slice(this.dado.length) : tail.slice(dada.length);
    this.dado = text + tail;
    this.body.tail = tail;
    if (!fresh) return;
    for (const nodes of this.stream.push(fresh)) {
      if (!nodes.length) continue;
      this.emit({ type: 'screen', partial: true, errors: [], repairs: fenceRepairs(block.attrs),
        update: { view: this.vista, op: 'patch', rev: this.rev, nodes: copy(nodes), ...(this.version === '1.1' && { version: this.version }) } });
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
 * Una conversación con pantallas, sin interfaz y sin depender de ningún arnés: guarda el historial que ve el modelo y
 * las pantallas, y hace el ciclo entero. El núcleo (`prepareUser`, `prepareAction`, `receiveAssistant`) es puro y
 * síncrono; `say` y `act` lo envuelven con la llamada al modelo.
 *
 * `messages` es el historial sin el mensaje de sistema; `modelMessages()` es lo que recibe el modelo, con él delante.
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
  private reintento: Retry | null = null;
  /** La pantalla que el modelo leyó entera por última vez y la revisión a la que llegan sus cambios desde entonces. */
  private vista: { de: Screens; nombre: string; cabecera: string; rev: number; shortCount: number;
    /** Los hijos de cada nodo en la pantalla que leyó, y los nodos que los tienen de otra forma desde entonces. */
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

  /** El mensaje de sistema: `system` (si se dio), una línea en blanco y `systemPrompt(catalog, promptOptions)`. */
  get systemMessage(): ChatMessage {
    const format = systemPrompt(this.catalog, { compat: this.screens.compat, ...this.promptOptions });
    // El manual base empieza con un salto de línea: detrás de `system` se quita para dejar una línea en blanco.
    return { role: 'system', content: this.system ? this.system.trimEnd() + '\n\n' + format.trimStart() : format };
  }

  /** Lo que recibe el modelo: el mensaje de sistema y el historial. */
  modelMessages(): ChatMessage[] {
    return [this.systemMessage, ...this.messages];
  }

  // -- el núcleo puro ---------------------------------------------------------------------------------------------

  /** El contexto de la pantalla de `vista` (o la última que cambió), si el modelo no lo tiene ya con esa revisión. */
  private context(view: string | null): string {
    const name = view ?? this.screens.last;
    if (!name || this.screens.rev(name) === null) return '';
    const rev = this.screens.rev(name);
    const version = this.screens.version(name) ?? '1.0';
    const header = screenHeader(name, rev, version);
    const read = (text: string): boolean => this.messages.some((m) => m.role === 'user' && m.content.includes(text));
    if (read(header)) return '';
    const { vista: readView } = this;
    const fence = `${HOW_TO_CHANGE}the same \`\`\`${version === '1.1' ? FENCE_11 : LANG_FENCE} view=`;
    const brief = this.messages.some((m) => m.role === 'user' && m.content.startsWith('Current screen (') && m.content.includes(fence));
    const whole = screenContext(name, rev, this.screens.lines(name), version, this.screens.compat, { brief });
    if (!this.fullContext && brief && rev !== null && readView !== null && readView.de === this.screens && readView.nombre === name
      && readView.rev === rev && read(readView.cabecera)) {
      if (read(shortHeader(name, rev))) return '';
      const nodes = this.screens.get(name)?.nodes ?? {};
      // Uno que vuelve a su orden también va: otro contexto corto pudo decir lo contrario.
      for (const node of Object.values(nodes)) {
        if ((node.children ?? []).join() !== (readView.children.get(node.id) ?? '')) readView.moved.add(node.id);
      }
      const shortContext = shortScreenContext(name, rev, version,
        Object.fromEntries([...readView.moved].filter((id) => hasKey(nodes, id)).map((id) => [id, nodes[id]!.children ?? []])));
      if (readView.shortCount < SHORT_CONTEXTS_IN_A_ROW && shortContext.length < whole.length) {   // una pantalla mínima ocupa menos entera
        readView.shortCount++;
        return shortContext;
      }
    }
    const children = new Map(Object.values(this.screens.get(name)?.nodes ?? {}).map((n) => [n.id, (n.children ?? []).join()]));
    this.vista = rev === null ? null : { de: this.screens, nombre: name, cabecera: header, rev, shortCount: 0, children, moved: new Set() };
    return whole;
  }

  private turn(text: string, view: string | null): ChatMessage[] {
    const added: ChatMessage[] = [];
    const previous = this.context(view);
    if (previous) added.push({ role: 'user', content: previous });
    added.push({ role: 'user', content: text });
    added.push({ role: 'user', content: LANGUAGE_REMINDER });
    this.messages.push(...added);
    this.reintento = null;
    return added;
  }

  /** Un mensaje del usuario: añade al historial el contexto de pantalla (si hace falta), el mensaje y la línea de
   * idioma. Devuelve los mensajes añadidos. */
  prepareUser(text: string): ChatMessage[] {
    return this.turn(text, null);
  }

  /** Una acción de pantalla: igual que `prepareUser`, con el texto de `actionMessage` y el contexto de su vista. */
  prepareAction(action: ScreenAction): ChatMessage[] {
    const texts = [...(action.texts ?? []), ...(action.summary !== undefined ? [action.summary] : [])];
    const exists = this.screens.rev(action.view) !== null;
    const text = actionMessage(texts, action, this.screens.rev(action.view), '');
    return this.turn(text, exists ? action.view : null);
  }

  /** La respuesta entera del modelo: entra en el historial y cada bloque ```pacai-ui-lang se aplica a `screens`.
   * Con `retry: true`, `retryRequest` dice después si hay que pedir una corrección. */
  receiveAssistant(text: string): AppliedBlock[] {
    this.messages.push({ role: 'assistant', content: text });
    this.reintento = null;
    const appliedBlocks: AppliedBlock[] = [];
    const vistas = vistasDe(this.screens);
    vistas.startReply();
    const stray = vistas.strayChange(text);
    const blocks: Block[] = stray ? [stray] : splitMessageLang(text, this.screens);
    const { vista: parsed } = this;
    const upToDate = parsed !== null && parsed.de === this.screens && this.screens.rev(parsed.nombre) === parsed.rev;
    const undoes = parsed !== null && blocks.some((b) => undoCount(b.lines, (id) => hasKey(this.screens.get(parsed.nombre)?.nodes ?? {}, id)) > 0);
    for (const chunk of blocks) {
      const view = typeof chunk.attrs.view === 'string' ? chunk.attrs.view : null;
      const creation = view !== null && !Object.keys(this.screens.get(view)?.nodes ?? {}).length;
      // Otro bloque de la misma vista deja sin sentido la corrección del anterior: ya no es la misma revisión.
      const sameView = this.screens.compat !== '1.0' && this.reintento !== null && this.reintento.view === view;
      const prior: Retry | null = this.reintento;
      if (sameView) this.reintento = null;
      const r = applyBlock(this.screens, chunk.attrs, chunk.lines, this.retry && this.reintento === null, chunk.unclosed);
      if (sameView && r.data === null) this.reintento = prior;
      appliedBlocks.push({ view: r.data?.view ?? view, data: r.data, errors: r.errors, repairs: r.repairs });
      if (this.retry && (r.errors.length || vistasDe(this.screens).reintento) && this.reintento === null) {
        const version = chunk.attrs.lang11 === true ? '1.1' : '1.0';
        if (this.screens.compat !== '1.0') {
          const plan = vistasDe(this.screens).reintento;
          const fence = version === '1.1' ? FENCE_11 : LANG_FENCE;
          if (plan) this.reintento = { ...plan, request: `Use \`\`\`${fence} view=${plan.view}\n${plan.request}` };
        } else this.reintento = this.prepareRetry10(view, creation, chunk.lines, r.errors, version);
      }
    }
    // El contexto corto sólo vale si la pantalla es la que el modelo leyó más un cambio suyo, tal como lo escribió.
    if (parsed !== null && blocks.length) {
      const [single] = appliedBlocks;
      if (upToDate && !undoes && appliedBlocks.length === 1 && single!.data?.op === 'patch' && single!.data.view === parsed.nombre
        && !single!.errors.length && !single!.repairs.length) parsed.rev = single!.data.rev;
      else this.vista = null;
    }
    const unread = stray ? null : unreadScreen(text, this.screens);
    if (unread !== null) {
      this.vista = null;
      const applied = appliedBlocks.filter((a) => a.data !== null).pop();
      if (applied) {
        applied.repairs.push(LOST_COPY);
        return appliedBlocks;
      }
      appliedBlocks.push({ view: null, data: null, errors: [unread], repairs: [] });
      // Una en JSON sólo se avisa: la app decide si la pide otra vez.
      if (unread === LOST_BLOCK && this.retry && this.reintento === null) {
        const version = this.screens.language;
        this.reintento = { view: '', parser: null, version, request: askForLostBlock(version, this.screens.last) };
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

  /** Con `retry: true`, tras `receiveAssistant`: lo que hay que pedirle al modelo (una vez), o null. */
  get retryRequest(): string | null {
    return this.reintento?.request ?? null;
  }

  /** Añade la petición de reintento al historial. Devuelve el mensaje añadido, o null si no hay nada que pedir. */
  prepareRetry(): ChatMessage | null {
    if (this.reintento === null) return null;
    const message: ChatMessage = { role: 'user', content: this.reintento.request };
    this.messages.push(message);
    return message;
  }

  /** La respuesta al reintento. Un alta rehace sólo sus líneas (`StreamParser.retry`); un cambio rechazado se aplica
   * como una respuesta más. No se pide otra vez. */
  receiveRetry(text: string): AppliedBlock[] {
    const retryPlan = this.reintento;
    this.vista = null;
    if (retryPlan === null) throw new Error('No hay ningún reintento pendiente.');
    if ('apply' in retryPlan) {
      this.messages.push({ role: 'assistant', content: text });
      this.reintento = null;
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
      this.reintento = null;
      return appliedBlocks;
    }
    this.messages.push({ role: 'assistant', content: text });
    this.reintento = null;
    const blocks = splitMessageLang(text, this.screens);
    const block = blocks.find((b) => b.attrs.view === retryPlan.view || !hasKey(b.attrs, 'view'));
    const lines = block ? block.lines : text.split('\n').filter((l) => strip(l));
    const { nodes, diagnostics } = retryPlan.parser.retry(lines.join('\n'));
    const errors = diagnostics.map(textOf);
    const repairs = fenceRepairs(block?.attrs);
    if (!nodes.length) return [{ view: retryPlan.view, data: null, errors: errors, repairs }];
    const vistas = vistasDe(this.screens);
    vistas.reparaciones = [...repairs, ...retryPlan.parser.repairs];
    const data = vistas.replace(retryPlan.view, nodes, retryPlan.version);
    return [{ view: retryPlan.view, data, errors: errors, repairs: [...vistas.reparaciones] }];
  }

  // -- con el modelo ----------------------------------------------------------------------------------------------

  /** Un mensaje del usuario: lo prepara, llama al modelo, emite lo que llega y aplica la respuesta. */
  say(text: string, options: TurnOptions = {}): Promise<TurnResult> {
    this.prepareUser(text);
    return this.responder(options);
  }

  /** Una acción de pantalla (`pacai.ui.action/1`): como `say`, con el texto de `actionMessage`. */
  act(action: ScreenAction, options: TurnOptions = {}): Promise<TurnResult> {
    this.prepareAction(action);
    return this.responder(options);
  }

  private async ask(options: TurnOptions, lector: Lector | null): Promise<string> {
    const { signal } = options;
    throwIfAborted(signal);
    const output = this.model(this.modelMessages(), { signal });
    let text = '';
    // Una promesa se reconoce por su `then` (no por `Symbol.asyncIterator`, que no todos los motores de JS tienen).
    if (typeof (output as Promise<string>).then === 'function') {
      text = await (output as Promise<string>);
      throwIfAborted(signal);
      lector?.push(text);
    } else {
      for await (const chunk of output as AsyncIterable<string>) {
        throwIfAborted(signal);
        text += chunk;
        lector?.push(chunk);
      }
    }
    throwIfAborted(signal);
    return text;
  }

  private async responder(options: TurnOptions): Promise<TurnResult> {
    const emit = options.onEvent ?? (() => {});
    const lector = new Lector(this.screens, emit);
    let text: string;
    try {
      text = await this.ask(options, lector);
    } catch (exc) {
      if (options.signal?.aborted) emit({ type: 'aborted' });
      throw exc;
    }
    lector.close();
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
        this.reintento = null;
        if (this.screens.compat !== '1.0') this.messages.pop();   // la petición se queda sin respuesta: fuera del historial
        if (options.signal?.aborted) emit({ type: 'aborted' });
        if (options.signal?.aborted || this.screens.compat === '1.0') throw exc;
        // La primera respuesta ya está aplicada: el turno vale, sin la corrección.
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

  // -- guardar y recuperar ----------------------------------------------------------------------------------------

  /** El historial (sin el mensaje de sistema) y las pantallas, para guardarlos. */
  toJSON(): ConversationJSON {
    return { version: 1, messages: copy(this.messages), screens: this.screens.toJSON() };
  }

  /** Una conversación guardada con `toJSON`. El catálogo, el modelo y las opciones se vuelven a dar. */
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

/** `sinCerrar`: el texto se acabó sin la valla de cierre. */
interface Block { attrs: Attrs; lines: string[]; unclosed?: boolean }

/** Los bloques ```pacai-ui-lang de una respuesta (los ```pacai-ui con JSON no se aplican aquí). */
function splitMessageLang(text: string, screens: Screens): Block[] {
  const output: Block[] = [];
  const { trozos: chunks, abierto: open } = splitWithState(text, true, screens.language === '1.1', true, screens.catalog, screens.compat);
  for (const [k, t] of chunks.entries()) {
    if (t.type === 'ui' && t.attrs.lang) output.push({ attrs: t.attrs, lines: t.lines, unclosed: open && k === chunks.length - 1 });
  }
  return output;
}

/** 1.4: el aviso de una pantalla que no llegó a abrirse como bloque. 1.5: también el de una valla `pacai-ui`, que es la del JSON. */
function unreadScreen(text: string, screens: Screens): string | null {
  if (!partials(screens.compat)) return null;
  const vistas = vistasDe(screens);
  const chunks = split(text, true, screens.language === '1.1', screens.catalog, screens.compat);
  if (chunks.some((t) => t.type === 'text'
    && separateLost(t.text, screens.catalog, (id) => vistas.knows(id)).partes.some((p) => p.lost))) return LOST_BLOCK;
  const jsonBlocks = extended(screens.compat) ? chunks.filter((t) => t.type === 'ui' && !t.attrs.lang && t.lines.length) : [];
  if (!jsonBlocks.length) return null;
  return jsonBlocks.some((t) => t.type === 'ui' && !isJson(t.lines.join('\n'))) ? LOST_BLOCK : JSON_BLOCK;
}

/** Lo que se le pide al modelo: el mismo bloque con una cabecera que se lea. */
function askForLostBlock(version: LanguageVersion, last: string | null): string {
  return 'The screen in your last answer was not shown because the first line of its block could not be read. Write the same block '
    + `again. Its first line must be exactly:\n\`\`\`${version === '1.1' ? FENCE_11 : LANG_FENCE} view=name\n`
    + 'where name is a short id in a-z, 0-9 and _'
    + (last === null ? '' : ` (use view=${last} if the block changes the current screen)`)
    + ', and its last line must be ```. Return only the block.';
}
