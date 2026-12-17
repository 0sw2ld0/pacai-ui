/**
 * PacaiConversation reúne los mensajes para el modelo y aplica sus respuestas a las pantallas.
 * El orden, la deduplicación del contexto y los textos del ciclo 1.0 están fijados en los vectores de conversaciones.
 */

import type { Json, LanguageVersion, ReaderCompatibility, ReaderOptions, UINode } from '../types.ts';
import { Screens, StreamParser, aplicarBloque, systemPrompt, vistasDe } from './api.ts';
import type { ScreenUpdate, ScreensJSON, SystemPromptOptions } from './api.ts';
import type { Catalogo } from './catalog.ts';
import { dumps, hasKey, isObj, rstrip, strip } from './py.ts';
import { NOMBRE, partir, partirConEstado } from './session.ts';
import { fenceRepairs } from './fence-repair.ts';
import type { Attrs, ReintentoDeVista, Trozo } from './session.ts';
import { ampliada, deshaceres, parciales } from './parcial.ts';
import { BLOQUE_JSON, BLOQUE_PERDIDO, COPIA_PERDIDA, apartarPerdidos, esJson, puedeAbrir } from './perdidos.ts';
import { FENCE_11 } from './tools.ts';
import { VALLA_LANG, aLang, enOrden, fichas, textoDe, tolera } from './ui-lang.ts';

// -- las piezas -----------------------------------------------------------------------------------------------------

/** `LINEA_IDIOMA`: va como mensaje de usuario aparte, justo después del mensaje (o de la acción) del usuario. */
export const LANGUAGE_REMINDER = '(Write the texts of the screen in the language of the message above.)';

/** `cabecera_de_pantalla`: la primera línea del contexto de pantalla. Se busca en el historial para no repetirlo. */
export function screenHeader(view: string, rev: number | null, version: LanguageVersion = '1.0'): string {
  return `Current screen (view=${view}, ${version === '1.1' ? 'PACAI UI Lang 1.1, ' : ''}rev ${rev === null ? 'None' : rev}), what you sent:`;
}

/** 1.3: junto a la pantalla y no en el manual, donde no servía. Sin esto, al reescribir una tabla entera el modelo traducía
 * sus títulos al idioma del mensaje o le ponía una acción que no tenía. */
const LO_DEMAS_IGUAL = '- In a line you write, change only what the message asks for and copy the rest from the screen above: its '
  + 'texts in the language they have, even if the message is in another one, and the same @events. If the line has no @event there, '
  + 'it has none here.\n';

/** 1.4: cómo se escribe un cambio parcial. Va entero la primera vez; mientras siga en el historial basta el recordatorio. */
const COMO_SE_CAMBIA = 'How to change it: ';

function cambiosParciales(view: string, valla: string): string {
  return COMO_SE_CAMBIA + `the same \`\`\`${valla} view=${view} block, with only what changes, one thing per line. Never write again a line `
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

function recordatorio(view: string, valla: string): string {
  return `To change it, write a \`\`\`${valla} view=${view} block with only what changes, as explained before: id key=value, `
    + 'id["row"] column="value", id["row"] remove, id[+] column="value", a new node with after=, before= or in=, id after=id to move, '
    + '-id to remove, or undo alone. Never write again a line of the screen above. Use it only if the next message asks to change this screen.';
}

/** `pantalla_para_el_modelo`: lo que lee el modelo antes del mensaje del usuario cuando la pantalla cambió desde la
 * última vez que la vio: la pantalla entera, plana (con `> hijos`, ver `screenLines`), y cómo se cambia. `compat`: con
 * `1.0`, `1.2` o `1.3` sale el texto que tenían esos paquetes. `brief`: sólo el recordatorio, si el modelo ya leyó la
 * explicación en otro contexto de la misma conversación (1.4). */
export function screenContext(view: string, rev: number | null, lines: string, version: LanguageVersion = '1.0',
  compat: ReaderCompatibility = '1.5', options: { brief?: boolean } = {}): string {
  if (parciales(compat)) {
    const valla = version === '1.1' ? FENCE_11 : VALLA_LANG;
    return screenHeader(view, rev, version) + '\n' + lines + '\n\n' + (options.brief ? recordatorio : cambiosParciales)(view, valla);
  }
  return screenHeader(view, rev, version) + '\n' + lines + '\n\n'
    + `How to write a change to it: the same \`\`\`${version === '1.1' ? FENCE_11 : VALLA_LANG} view=${view} block. In a change the lines are `
    + 'flat, with no indentation, and the children go after > as in the screen above: id Comp … > child,child\n'
    + '- Write only the lines of the nodes that change and of the new ones, each one whole. Everything you do '
    + 'not write stays as it is.\n' + (tolera(compat) ? LO_DEMAS_IGUAL : '')
    + '- To add, remove, move or reorder children, write the whole line of their parent with its complete list '
    + 'of children in the final order. A child you leave out of that list is deleted with everything under it, '
    + 'unless another list in the block has it.\n'
    + '- A new node needs its own line and its id in the list of its parent.\n'
    + 'Example: panel Card "New title" > note,extra  /  extra Text "Done" style=caption\n'
    + 'Use it only if the next message asks to change this screen.';
}

/** `ui_lang.resumen`: la línea entera de cada nodo en PACAI UI Lang, plana y con `> hijos`, sin lo que el motor
 * hereda. `compat`: la lectura que las va a leer; con la 1.5 van en el orden en que se ven. */
export function screenLines(nodes: UINode[] | Record<string, UINode> | Map<string, UINode>, catalog: Catalogo,
  compat: ReaderCompatibility = '1.5'): string {
  const lista = Array.isArray(nodes) ? nodes : nodes instanceof Map ? [...nodes.values()] : Object.values(nodes);
  return aLang(ampliada(compat) ? enOrden(lista) : lista, fichas(catalog.paraCondiciones(ampliada(compat))));
}

const cabeceraCorta = (view: string, rev: number): string => `Current screen (view=${view}, rev ${rev}):`;

/** 1.5: el contexto de una pantalla que el modelo ya leyó entera y que sólo tiene de nuevo lo que él mismo cambió. `order`: los hijos,
 * en su orden, de cada contenedor que ya no los tiene como en aquella pantalla. */
export function shortScreenContext(view: string, rev: number, version: LanguageVersion = '1.0',
  order: Record<string, readonly string[]> = {}): string {
  const listas = Object.entries(order).filter(([, hijos]) => hijos.length).map(([id, hijos]) => `${id} > ${hijos.join(',')}`);
  return `${cabeceraCorta(view, rev)} the one above with the changes you wrote since then, all applied.`
    + (listas.length ? `\nThe order now:\n${listas.join('\n')}` : '') + '\n\n'
    + recordatorio(view, version === '1.1' ? FENCE_11 : VALLA_LANG);
}

/** Cuántos contextos cortos seguidos se mandan antes de repetir la pantalla entera. */
const CORTOS_SEGUIDOS = 3;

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
  const datos: Record<string, unknown> = {};
  for (const k of ['view', 'node', 'event', 'name', 'values', 'item'] as const) {
    if (hasKey(data, k) && data[k] !== undefined) datos[k] = data[k];
  }
  let aviso = '';
  if (currentRev !== null && data.rev < currentRev) {
    aviso = `\nOjo: el usuario tenía delante la revisión ${data.rev} de la pantalla y ya va por la ${currentRev}; `
      + 'puede que la acción esté desfasada.';
  } else if (currentRev === null) {
    aviso = '\nOjo: esa pantalla no existe en esta sesión.';
  }
  const resumen = texts.filter((t) => strip(t)).join('\n');
  return (resumen ? resumen + '\n\n' : '') + '[Acción en la pantalla] ' + dumps(datos, { ensureAscii: false }) + aviso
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
  catalog: Catalogo;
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
type Reintento = ReintentoDeVista | {
  request: string;
  view: string;
  version: LanguageVersion;
  parser: StreamParser | null;          // un alta: el reintento rehace sus líneas; null: se reenvía el bloque
};

const MARCA = /```|~~~|:::|\*\*\*/;
const COLA_DE_VALLA = /[`~:*]+$/;

function copia<T>(x: T): T {
  return JSON.parse(JSON.stringify(x)) as T;
}

/** El principio de una línea a medias que ya se puede dar por bueno: hasta antes de lo que puede ser una valla. */
function principioSeguro(linea: string): string {
  const m = MARCA.exec(linea);
  return rstrip(m ? linea.slice(0, m.index) : linea.replace(COLA_DE_VALLA, ''));
}

function prosa(trozos: Trozo[]): string {
  return trozos.map((t) => (t.type === 'text' ? t.text : '')).join('');
}

/**
 * Lee la respuesta del modelo mientras llega: la prosa (sin las pantallas) y la primera pantalla nueva nodo a nodo,
 * como el `parcial` del motor. Lo que sale ya no se retira: una línea a medias que puede ser una valla espera.
 */
class Lector {
  texto = '';
  private completo = '';                  // hasta el último salto de línea
  private leido: ReturnType<typeof partirConEstado> = { trozos: [], abierto: false, pendiente: false };
  private enviado = '';                   // la prosa que ya salió
  private flujo: StreamParser | null = null;
  private vista = '';
  private rev = 0;
  private version: LanguageVersion = '1.0';
  private dado = '';                      // lo que ya se le dio al flujo
  private cuerpo: { de: Trozo; texto: string; cola: string | null } | null = null;   // el bloque hasta la última línea completa
  private finUi = false;
  private limpia: { trozos: Trozo[]; salida: string; retenido: boolean } | null = null;   // de la última línea completa

  constructor(private readonly screens: Screens, private readonly emitir: (e: ConversationEvent) => void) {}

  push(trozo: string): void {
    this.texto += trozo;
    const fin = this.texto.lastIndexOf('\n') + 1;
    if (fin !== this.completo.length) {
      this.completo = this.texto.slice(0, fin);
      this.leido = partirConEstado(this.completo, true, this.screens.language === '1.1', false, this.screens.catalog, this.screens.compat);
    }
    const aMedias = this.texto.slice(fin);
    if (this.puedeSerCambio(aMedias)) return;
    this.prosa(this.prosaDe(this.leido.trozos, this.leido.abierto || this.leido.pendiente ? '' : aMedias));
    this.pantalla(aMedias);
  }

  /** La prosa de lo que ha llegado. 1.4: sin las pantallas perdidas, y sin lo que todavía puede serlo. */
  private prosaDe(trozos: Trozo[], aMedias: string | null): string {
    const seguro = aMedias === null ? '' : principioSeguro(aMedias);
    if (!parciales(this.screens.compat)) return prosa(trozos) + seguro;
    if (this.limpia?.trozos !== trozos) this.limpia = { trozos, ...this.sinPerdidos(trozos, aMedias === null) };
    const { salida, retenido } = this.limpia;
    return retenido || (aMedias !== null && puedeAbrir(aMedias)) ? salida : salida + seguro;
  }

  private sinPerdidos(trozos: Trozo[], final: boolean): { salida: string; retenido: boolean } {
    const vistas = vistasDe(this.screens);
    let salida = '';
    for (const [k, t] of trozos.entries()) {
      if (t.type !== 'text') continue;
      const ultimo = k === trozos.length - 1;
      const { partes, pendiente } = apartarPerdidos(t.text, this.screens.catalog, (id) => vistas.conoce(id), final || !ultimo);
      salida += partes.map((p) => (p.perdido ? '' : p.texto)).join('');
      if (ultimo && (pendiente || partes[partes.length - 1]?.perdido)) return { salida, retenido: true };
    }
    return { salida, retenido: false };
  }

  /** 1.4: un cambio sin valla no es prosa. Mientras pueda serlo, espera; la primera línea que no lo es lo suelta. */
  private puedeSerCambio(aMedias: string): boolean {
    const vistas = vistasDe(this.screens);
    const ids = [...(this.screens.last === null ? [] : vistas.get(this.screens.last)!.nodos.keys()), 'undo'];
    if (this.screens.last === null || !parciales(this.screens.compat) || this.enviado) return false;
    if (strip(this.completo)) return vistas.cambioSuelto(this.completo) !== null;
    const primera = strip(aMedias).replace(/^[-~]/, '');
    const id = /^[a-z0-9_]*/.exec(primera)![0];
    return id === primera ? ids.some((otro) => otro.startsWith(id)) : ids.includes(id) && /^[\s[]/.test(primera.slice(id.length));
  }

  /** El final: la prosa que faltaba, con el texto entero. */
  close(): void {
    if (vistasDe(this.screens).cambioSuelto(this.texto)) return;
    this.prosa(this.prosaDe(partir(this.texto, true, this.screens.language === '1.1', this.screens.catalog, this.screens.compat), null));
  }

  private prosa(candidata: string): void {
    if (candidata.length > this.enviado.length && candidata.startsWith(this.enviado)) {
      this.emitir({ type: 'text', delta: candidata.slice(this.enviado.length) });
      this.enviado = candidata;
    }
  }

  private pantalla(aMedias: string): void {
    if (this.finUi) return;
    const { trozos, abierto } = this.leido;
    const k = trozos.findIndex((t) => t.type === 'ui' && t.attrs.lang === true);
    if (k < 0) return;
    const bloque = trozos[k] as { type: 'ui'; attrs: Attrs; lines: string[] };
    if (this.flujo === null) {
      const vista = bloque.attrs.view;
      // Sólo una pantalla nueva con su view=: un cambio publicaría un root sin los hijos que no repite.
      if (typeof vista !== 'string' || !NOMBRE.test(vista) || Object.keys(this.screens.get(vista)?.nodes ?? {}).length) {
        this.finUi = true;
        return;
      }
      this.version = bloque.attrs.lang11 === true ? '1.1' : '1.0';
      this.flujo = new StreamParser(this.screens.catalog, { version: this.version, compat: this.screens.compat });
      this.vista = vista;
      this.rev = (this.screens.rev(vista) ?? 0) + 1;
    }
    const sigue = abierto && k === trozos.length - 1;
    if (this.cuerpo?.de !== bloque) this.cuerpo = { de: bloque, texto: bloque.lines.map((l) => l + '\n').join(''), cola: null };
    const { texto, cola: dada } = this.cuerpo;
    const cola = sigue && !MARCA.test(aMedias) ? principioSeguro(aMedias) : '';
    if (!sigue) this.finUi = true;
    // Entre dos saltos de línea sólo cambia la línea a medias: lo demás ya se comparó.
    if (dada === null ? !(texto + cola).startsWith(this.dado) : !cola.startsWith(dada)) {
      this.finUi = true;                  // el bloque se volvió a abrir: espera al final
      return;
    }
    const nuevo = dada === null ? (texto + cola).slice(this.dado.length) : cola.slice(dada.length);
    this.dado = texto + cola;
    this.cuerpo.cola = cola;
    if (!nuevo) return;
    for (const nodos of this.flujo.push(nuevo)) {
      if (!nodos.length) continue;
      this.emitir({ type: 'screen', partial: true, errors: [], repairs: fenceRepairs(bloque.attrs),
        update: { view: this.vista, op: 'patch', rev: this.rev, nodes: copia(nodos), ...(this.version === '1.1' && { version: this.version }) } });
    }
  }
}

function abortado(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    const razon: unknown = signal.reason;
    throw razon instanceof Error ? razon : Object.assign(new Error('Aborted'), { name: 'AbortError' });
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
  readonly catalog: Catalogo;
  readonly model: ModelFunction;
  readonly system: string | undefined;
  readonly promptOptions: SystemPromptOptions | undefined;
  readonly retry: boolean;
  messages: ChatMessage[] = [];
  screens: Screens;
  readonly fullContext: boolean;
  private reintento: Reintento | null = null;
  /** La pantalla que el modelo leyó entera por última vez y la revisión a la que llegan sus cambios desde entonces. */
  private vista: { de: Screens; nombre: string; cabecera: string; rev: number; cortos: number;
    /** Los hijos de cada nodo en la pantalla que leyó, y los nodos que los tienen de otra forma desde entonces. */
    hijos: Map<string, string>; movidos: Set<string> } | null = null;

  constructor(options: ConversationOptions) {
    this.catalog = options.catalog;
    this.model = options.model;
    this.system = options.system;
    this.promptOptions = options.promptOptions;
    this.screens = new Screens(options.catalog, options);
    this.retry = options.retry ?? (this.screens.compat !== '1.0');
    this.fullContext = options.fullContext ?? !ampliada(this.screens.compat);
  }

  /** El mensaje de sistema: `system` (si se dio), una línea en blanco y `systemPrompt(catalog, promptOptions)`. */
  get systemMessage(): ChatMessage {
    const formato = systemPrompt(this.catalog, { compat: this.screens.compat, ...this.promptOptions });
    // El manual base empieza con un salto de línea: detrás de `system` se quita para dejar una línea en blanco.
    return { role: 'system', content: this.system ? this.system.trimEnd() + '\n\n' + formato.trimStart() : formato };
  }

  /** Lo que recibe el modelo: el mensaje de sistema y el historial. */
  modelMessages(): ChatMessage[] {
    return [this.systemMessage, ...this.messages];
  }

  // -- el núcleo puro ---------------------------------------------------------------------------------------------

  /** El contexto de la pantalla de `vista` (o la última que cambió), si el modelo no lo tiene ya con esa revisión. */
  private contexto(vista: string | null): string {
    const nombre = vista ?? this.screens.last;
    if (!nombre || this.screens.rev(nombre) === null) return '';
    const rev = this.screens.rev(nombre);
    const version = this.screens.version(nombre) ?? '1.0';
    const cabecera = screenHeader(nombre, rev, version);
    const leido = (texto: string): boolean => this.messages.some((m) => m.role === 'user' && m.content.includes(texto));
    if (leido(cabecera)) return '';
    const { vista: vistaLeida } = this;
    const valla = `${COMO_SE_CAMBIA}the same \`\`\`${version === '1.1' ? FENCE_11 : VALLA_LANG} view=`;
    const brief = this.messages.some((m) => m.role === 'user' && m.content.startsWith('Current screen (') && m.content.includes(valla));
    const entero = screenContext(nombre, rev, this.screens.lines(nombre), version, this.screens.compat, { brief });
    if (!this.fullContext && brief && rev !== null && vistaLeida !== null && vistaLeida.de === this.screens && vistaLeida.nombre === nombre
      && vistaLeida.rev === rev && leido(vistaLeida.cabecera)) {
      if (leido(cabeceraCorta(nombre, rev))) return '';
      const nodos = this.screens.get(nombre)?.nodes ?? {};
      // Uno que vuelve a su orden también va: otro contexto corto pudo decir lo contrario.
      for (const nodo of Object.values(nodos)) {
        if ((nodo.children ?? []).join() !== (vistaLeida.hijos.get(nodo.id) ?? '')) vistaLeida.movidos.add(nodo.id);
      }
      const corto = shortScreenContext(nombre, rev, version,
        Object.fromEntries([...vistaLeida.movidos].filter((id) => hasKey(nodos, id)).map((id) => [id, nodos[id]!.children ?? []])));
      if (vistaLeida.cortos < CORTOS_SEGUIDOS && corto.length < entero.length) {   // una pantalla mínima ocupa menos entera
        vistaLeida.cortos++;
        return corto;
      }
    }
    const hijos = new Map(Object.values(this.screens.get(nombre)?.nodes ?? {}).map((n) => [n.id, (n.children ?? []).join()]));
    this.vista = rev === null ? null : { de: this.screens, nombre, cabecera, rev, cortos: 0, hijos, movidos: new Set() };
    return entero;
  }

  private turno(texto: string, vista: string | null): ChatMessage[] {
    const nuevos: ChatMessage[] = [];
    const previa = this.contexto(vista);
    if (previa) nuevos.push({ role: 'user', content: previa });
    nuevos.push({ role: 'user', content: texto });
    nuevos.push({ role: 'user', content: LANGUAGE_REMINDER });
    this.messages.push(...nuevos);
    this.reintento = null;
    return nuevos;
  }

  /** Un mensaje del usuario: añade al historial el contexto de pantalla (si hace falta), el mensaje y la línea de
   * idioma. Devuelve los mensajes añadidos. */
  prepareUser(text: string): ChatMessage[] {
    return this.turno(text, null);
  }

  /** Una acción de pantalla: igual que `prepareUser`, con el texto de `actionMessage` y el contexto de su vista. */
  prepareAction(action: ScreenAction): ChatMessage[] {
    const textos = [...(action.texts ?? []), ...(action.summary !== undefined ? [action.summary] : [])];
    const existe = this.screens.rev(action.view) !== null;
    const texto = actionMessage(textos, action, this.screens.rev(action.view), '');
    return this.turno(texto, existe ? action.view : null);
  }

  /** La respuesta entera del modelo: entra en el historial y cada bloque ```pacai-ui-lang se aplica a `screens`.
   * Con `retry: true`, `retryRequest` dice después si hay que pedir una corrección. */
  receiveAssistant(text: string): AppliedBlock[] {
    this.messages.push({ role: 'assistant', content: text });
    this.reintento = null;
    const aplicados: AppliedBlock[] = [];
    const vistas = vistasDe(this.screens);
    vistas.empezarRespuesta();
    const suelto = vistas.cambioSuelto(text);
    const bloques: Bloque[] = suelto ? [suelto] : splitMessageLang(text, this.screens);
    const { vista: leida } = this;
    const alDia = leida !== null && leida.de === this.screens && this.screens.rev(leida.nombre) === leida.rev;
    const deshace = leida !== null && bloques.some((b) => deshaceres(b.lines, (id) => hasKey(this.screens.get(leida.nombre)?.nodes ?? {}, id)) > 0);
    for (const trozo of bloques) {
      const vista = typeof trozo.attrs.view === 'string' ? trozo.attrs.view : null;
      const alta = vista !== null && !Object.keys(this.screens.get(vista)?.nodes ?? {}).length;
      // Otro bloque de la misma vista deja sin sentido la corrección del anterior: ya no es la misma revisión.
      const mismaVista = this.screens.compat !== '1.0' && this.reintento !== null && this.reintento.view === vista;
      const previo: Reintento | null = this.reintento;
      if (mismaVista) this.reintento = null;
      const r = aplicarBloque(this.screens, trozo.attrs, trozo.lines, this.retry && this.reintento === null, trozo.sinCerrar);
      if (mismaVista && r.data === null) this.reintento = previo;
      aplicados.push({ view: r.data?.view ?? vista, data: r.data, errors: r.errors, repairs: r.repairs });
      if (this.retry && (r.errors.length || vistasDe(this.screens).reintento) && this.reintento === null) {
        const version = trozo.attrs.lang11 === true ? '1.1' : '1.0';
        if (this.screens.compat !== '1.0') {
          const plan = vistasDe(this.screens).reintento;
          const fence = version === '1.1' ? FENCE_11 : VALLA_LANG;
          if (plan) this.reintento = { ...plan, request: `Use \`\`\`${fence} view=${plan.view}\n${plan.request}` };
        } else this.reintento = this.prepararReintento10(vista, alta, trozo.lines, r.errors, version);
      }
    }
    // El contexto corto sólo vale si la pantalla es la que el modelo leyó más un cambio suyo, tal como lo escribió.
    if (leida !== null && bloques.length) {
      const [unico] = aplicados;
      if (alDia && !deshace && aplicados.length === 1 && unico!.data?.op === 'patch' && unico!.data.view === leida.nombre
        && !unico!.errors.length && !unico!.repairs.length) leida.rev = unico!.data.rev;
      else this.vista = null;
    }
    const sinLeer = suelto ? null : pantallaSinLeer(text, this.screens);
    if (sinLeer !== null) {
      this.vista = null;
      const aplicado = aplicados.filter((a) => a.data !== null).pop();
      if (aplicado) {
        aplicado.repairs.push(COPIA_PERDIDA);
        return aplicados;
      }
      aplicados.push({ view: null, data: null, errors: [sinLeer], repairs: [] });
      // Una en JSON sólo se avisa: la app decide si la pide otra vez.
      if (sinLeer === BLOQUE_PERDIDO && this.retry && this.reintento === null) {
        const version = this.screens.language;
        this.reintento = { view: '', parser: null, version, request: pedirBloquePerdido(version, this.screens.last) };
      }
    }
    return aplicados;
  }

  private prepararReintento10(vista: string | null, alta: boolean, lines: string[], errores: string[], version: LanguageVersion): Reintento {
    if (vista !== null && alta) {
      const parser = new StreamParser(this.catalog, { version, compat: '1.0' });
      parser.push(lines.join('\n') + '\n');
      const { diagnostics } = parser.close();
      if (diagnostics.length) {
        return { view: vista, parser, version, request: parser.retryRequest(diagnostics)
          + `\nDevuélvelas en un bloque \`\`\`${version === '1.1' ? FENCE_11 : VALLA_LANG} con el mismo view.` };
      }
    }
    return { view: vista ?? '', parser: null, version, request: 'El motor rechazó el bloque: ' + errores.slice(0, 8).join('; ')
      + '\nVuelve a mandar el bloque entero, corregido.' };
  }

  /** Con `retry: true`, tras `receiveAssistant`: lo que hay que pedirle al modelo (una vez), o null. */
  get retryRequest(): string | null {
    return this.reintento?.request ?? null;
  }

  /** Añade la petición de reintento al historial. Devuelve el mensaje añadido, o null si no hay nada que pedir. */
  prepareRetry(): ChatMessage | null {
    if (this.reintento === null) return null;
    const mensaje: ChatMessage = { role: 'user', content: this.reintento.request };
    this.messages.push(mensaje);
    return mensaje;
  }

  /** La respuesta al reintento. Un alta rehace sólo sus líneas (`StreamParser.retry`); un cambio rechazado se aplica
   * como una respuesta más. No se pide otra vez. */
  receiveRetry(text: string): AppliedBlock[] {
    const reintento = this.reintento;
    this.vista = null;
    if (reintento === null) throw new Error('No hay ningún reintento pendiente.');
    if ('apply' in reintento) {
      this.messages.push({ role: 'assistant', content: text });
      this.reintento = null;
      const bloques = splitMessageLang(text, this.screens);
      const bloque = bloques.find((b) => b.attrs.view === reintento.view) ?? bloques.find((b) => !hasKey(b.attrs, 'view'));
      if (!bloque && bloques.length) {
        return [{ view: reintento.view, data: null, errors: [`El reintento esperaba view=${reintento.view}.`], repairs: [] }];
      }
      const resultado = reintento.apply(bloque?.lines.join('\n') ?? text, bloque?.sinCerrar);
      return [{ view: reintento.view, ...resultado, repairs: [...fenceRepairs(bloque?.attrs), ...resultado.repairs] }];
    }
    if (reintento.parser === null) {
      const aplicados = this.receiveAssistant(text);
      this.reintento = null;
      return aplicados;
    }
    this.messages.push({ role: 'assistant', content: text });
    this.reintento = null;
    const bloques = splitMessageLang(text, this.screens);
    const bloque = bloques.find((b) => b.attrs.view === reintento.view || !hasKey(b.attrs, 'view'));
    const lineas = bloque ? bloque.lines : text.split('\n').filter((l) => strip(l));
    const { nodes, diagnostics } = reintento.parser.retry(lineas.join('\n'));
    const errores = diagnostics.map(textoDe);
    const repairs = fenceRepairs(bloque?.attrs);
    if (!nodes.length) return [{ view: reintento.view, data: null, errors: errores, repairs }];
    const vistas = vistasDe(this.screens);
    vistas.reparaciones = [...repairs, ...reintento.parser.repairs];
    const data = vistas.reemplazar(reintento.view, nodes, reintento.version);
    return [{ view: reintento.view, data, errors: errores, repairs: [...vistas.reparaciones] }];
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

  private async pedir(options: TurnOptions, lector: Lector | null): Promise<string> {
    const { signal } = options;
    abortado(signal);
    const salida = this.model(this.modelMessages(), { signal });
    let texto = '';
    // Una promesa se reconoce por su `then` (no por `Symbol.asyncIterator`, que no todos los motores de JS tienen).
    if (typeof (salida as Promise<string>).then === 'function') {
      texto = await (salida as Promise<string>);
      abortado(signal);
      lector?.push(texto);
    } else {
      for await (const trozo of salida as AsyncIterable<string>) {
        abortado(signal);
        texto += trozo;
        lector?.push(trozo);
      }
    }
    abortado(signal);
    return texto;
  }

  private async responder(options: TurnOptions): Promise<TurnResult> {
    const emitir = options.onEvent ?? (() => {});
    const lector = new Lector(this.screens, emitir);
    let texto: string;
    try {
      texto = await this.pedir(options, lector);
    } catch (exc) {
      if (options.signal?.aborted) emitir({ type: 'aborted' });
      throw exc;
    }
    lector.close();
    const applied = this.receiveAssistant(texto);
    avisar(applied, emitir, this.screens.compat);
    const resultado: TurnResult = { text: texto, applied };
    const request = this.retryRequest;
    if (request !== null) {
      emitir({ type: 'retry', request });
      this.prepareRetry();
      let otro: string;
      try {
        otro = await this.pedir(options, null);
      } catch (exc) {
        this.reintento = null;
        if (this.screens.compat !== '1.0') this.messages.pop();   // la petición se queda sin respuesta: fuera del historial
        if (options.signal?.aborted) emitir({ type: 'aborted' });
        if (options.signal?.aborted || this.screens.compat === '1.0') throw exc;
        // La primera respuesta ya está aplicada: el turno vale, sin la corrección.
        resultado.retry = { request, text: '', applied: [], error: exc };
        emitir({ type: 'done', text: texto, applied });
        return resultado;
      }
      const aplicados = this.receiveRetry(otro);
      avisar(aplicados, emitir, this.screens.compat);
      resultado.retry = { request, text: otro, applied: aplicados };
    }
    emitir({ type: 'done', text: texto, applied });
    return resultado;
  }

  // -- guardar y recuperar ----------------------------------------------------------------------------------------

  /** El historial (sin el mensaje de sistema) y las pantallas, para guardarlos. */
  toJSON(): ConversationJSON {
    return { version: 1, messages: copia(this.messages), screens: this.screens.toJSON() };
  }

  /** Una conversación guardada con `toJSON`. El catálogo, el modelo y las opciones se vuelven a dar. */
  static fromJSON(json: ConversationJSON, options: ConversationOptions): PacaiConversation {
    if (!isObj(json) || json.version !== 1) throw new Error('Conversación guardada desconocida.');
    const conversacion = new PacaiConversation(options);
    conversacion.messages = copia(json.messages);
    conversacion.screens = Screens.fromJSON(options.catalog, json.screens, options);
    return conversacion;
  }
}

function avisar(aplicados: AppliedBlock[], emitir: (e: ConversationEvent) => void, compat: ReaderCompatibility): void {
  for (const a of aplicados) {
    if (a.data === null) emitir({ type: 'rejected', view: a.view, errors: a.errors,
      ...(compat !== '1.0' && a.repairs.length && { repairs: a.repairs }) });
    else emitir({ type: 'screen', update: a.data, partial: false, errors: a.errors, repairs: a.repairs });
  }
}

/** `sinCerrar`: el texto se acabó sin la valla de cierre. */
interface Bloque { attrs: Attrs; lines: string[]; sinCerrar?: boolean }

/** Los bloques ```pacai-ui-lang de una respuesta (los ```pacai-ui con JSON no se aplican aquí). */
function splitMessageLang(text: string, screens: Screens): Bloque[] {
  const salida: Bloque[] = [];
  const { trozos, abierto } = partirConEstado(text, true, screens.language === '1.1', true, screens.catalog, screens.compat);
  for (const [k, t] of trozos.entries()) {
    if (t.type === 'ui' && t.attrs.lang) salida.push({ attrs: t.attrs, lines: t.lines, sinCerrar: abierto && k === trozos.length - 1 });
  }
  return salida;
}

/** 1.4: el aviso de una pantalla que no llegó a abrirse como bloque. 1.5: también el de una valla `pacai-ui`, que es la del JSON. */
function pantallaSinLeer(text: string, screens: Screens): string | null {
  if (!parciales(screens.compat)) return null;
  const vistas = vistasDe(screens);
  const trozos = partir(text, true, screens.language === '1.1', screens.catalog, screens.compat);
  if (trozos.some((t) => t.type === 'text'
    && apartarPerdidos(t.text, screens.catalog, (id) => vistas.conoce(id)).partes.some((p) => p.perdido))) return BLOQUE_PERDIDO;
  const deJson = ampliada(screens.compat) ? trozos.filter((t) => t.type === 'ui' && !t.attrs.lang && t.lines.length) : [];
  if (!deJson.length) return null;
  return deJson.some((t) => t.type === 'ui' && !esJson(t.lines.join('\n'))) ? BLOQUE_PERDIDO : BLOQUE_JSON;
}

/** Lo que se le pide al modelo: el mismo bloque con una cabecera que se lea. */
function pedirBloquePerdido(version: LanguageVersion, ultima: string | null): string {
  return 'The screen in your last answer was not shown because the first line of its block could not be read. Write the same block '
    + `again. Its first line must be exactly:\n\`\`\`${version === '1.1' ? FENCE_11 : VALLA_LANG} view=name\n`
    + 'where name is a short id in a-z, 0-9 and _'
    + (ultima === null ? '' : ` (use view=${ultima} if the block changes the current screen)`)
    + ', and its last line must be ```. Return only the block.';
}
