/**
 * Separa los bloques del modelo y aplica PACAI UI Lang a las vistas de una sesión.
 * Los bloques pacai-ui con JSON se separan como tales. La sesión de PACAI UI Lang aplica los bloques de lenguaje.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { LanguageVersion, ScreenState, UINode } from '../types.ts';
import { Catalogo } from './catalog.ts';
import { ESP, cpSlice, hasKey, rstrip, splitWs, splitlines, strip } from './py.ts';
import { FENCE_REPAIR_11 } from './tools.ts';
import {
  ErrorDeLinea, Flujo, aLang, aplicarCambio, estadoDeSi, fichas, lecturaDeCambio, leerLinea, textoDe,
} from './ui-lang.ts';

const VALLA = 'pacai-ui';
export const NOMBRE = /^[a-z][a-z0-9_]*(?=\n?$)/;
// `view=` solo, en la línea siguiente a la valla.
const VIEW_SUELTO = new RegExp(`^[${ESP}]*view=([a-z][a-z0-9_]*)[${ESP}]*(?=\\n?$)`, 'u');
// La valla de un bloque: ```, ~~~, ::: y *** (sólo pegada al nombre del perfil). `$` de Python: también antes de un
// salto de línea final.
const MARCA = '(?<marca>```|~~~|:::|\\*\\*\\*)';
const ATTRS = `(?:(?<lang>-lang(?<v11>-1[.]1)?)|(?<alias>-1[.]1))?(?<attrs>(?:[${ESP}]+[a-z_]+=[^${ESP}]+)*)[${ESP}]*(?=\\n?$)`;
const APERTURA = new RegExp(`^[${ESP}]*${MARCA}${VALLA}${ATTRS}`, 'u');
const APERTURA_A_MEDIA_LINEA = new RegExp(`${MARCA}${VALLA}${ATTRS}`, 'u');
const OTRA_VALLA = new RegExp(`^[${ESP}]*\`\`\``, 'u');

export type Attrs = Record<string, string | boolean>;
export type Trozo = { type: 'text'; text: string } | { type: 'ui'; attrs: Attrs; lines: string[] };

function attrsDe(m: RegExpExecArray): Attrs {
  const attrs: Attrs = {};
  for (const a of splitWs(m.groups!.attrs)) {
    const k = a.indexOf('=');
    attrs[a.slice(0, k)] = a.slice(k + 1);
  }
  if (m.groups!.lang || m.groups!.alias) attrs.lang = true;
  if (m.groups!.v11 || m.groups!.alias) attrs.lang11 = true;
  if (m.groups!.alias) attrs.alias11 = true;
  return attrs;
}

/** Los atributos y la marca de una valla del perfil dentro de un bloque todavía abierto, o null. */
function reapertura(linea: string, lang: boolean, v11: boolean): [Attrs, string] | null {
  const abre = APERTURA.exec(linea) ?? APERTURA_A_MEDIA_LINEA.exec(linea);
  if (abre === null || abre.groups!.alias || (abre.groups!.lang && !lang) || (abre.groups!.v11 && !v11)) return null;
  return [attrsDe(abre), abre.groups!.marca];
}

/** La línea que cierra un bloque abierto con `marca`. */
function cierra(linea: string, marca: string): boolean {
  const texto = strip(linea);
  if (marca === '***') return texto === '***' || texto === '```';
  return marca === '```' ? texto === marca : texto.startsWith(marca);
}

/** `ui.partir`: trozos del texto del modelo, `text` o `ui` (atributos y líneas). Una valla sin cerrar llega al
 * final. Con `lang`, una valla ```pacai-ui-lang lleva `lang: true` en sus atributos. */
export function partir(texto: string, lang = true, v11 = true): Trozo[] {
  return partirConEstado(texto, lang, v11, true).trozos;
}

/** `partir` y si el último trozo `ui` sigue abierto (su valla no se cerró): lo que necesita quien lee la respuesta
 * mientras llega. Mismo recorrido que `partir`, línea a línea y sin mirar adelante. */
export function partirConEstado(texto: string, lang = true, v11 = true, final = false):
  { trozos: Trozo[]; abierto: boolean; pendiente: boolean } {
  const trozos: Trozo[] = [];
  let textoActual: string[] = [];
  let ui: [Attrs, string[]] | null = null;
  let marca = '';
  let enCodigo = false;                      // dentro de otro bloque ``` (que no es pacai-ui)
  let alias: { abre: RegExpExecArray; lineas: string[]; delante: string } | null = null;
  let marcaJson = '';
  for (const linea of splitlines(texto, true)) {
    if (marcaJson) {
      textoActual.push(linea);
      if (cierra(linea, marcaJson)) marcaJson = '';
      continue;
    }
    if (alias) {
      const contenido = strip(linea);
      const marcaAlias = alias.abre.groups!.marca;
      if (!contenido) {
        alias.lineas.push(linea);
        continue;
      }
      const cerrado = cierra(linea, marcaAlias);
      if (cerrado || contenido.startsWith('{') || contenido.startsWith('[')) {
        textoActual.push(...alias.lineas, linea);
        alias = null;
        if (!cerrado) marcaJson = marcaAlias;
        continue;
      }
      if (alias.delante) textoActual.push(alias.delante);
      if (textoActual.length) {
        trozos.push({ type: 'text', text: textoActual.join('') });
        textoActual = [];
      }
      ui = [attrsDe(alias.abre), []];
      marca = marcaAlias;
      alias = null;
    }
    if (ui === null) {
      let abre = APERTURA.exec(linea);
      let delante = '';
      if (!abre && !enCodigo) {
        const media = APERTURA_A_MEDIA_LINEA.exec(linea);
        if (media && strip(linea.slice(0, media.index)) && !linea.slice(0, media.index).includes('`')) {
          abre = media;
          delante = rstrip(linea.slice(0, media.index)) + '\n';
        }
      }
      if (abre && ((!lang && (abre.groups!.lang || abre.groups!.alias)) ||
        (!v11 && (abre.groups!.v11 || abre.groups!.alias)))) {
        abre = null;                         // sin el flag, una valla pacai-ui-lang es texto
        delante = '';
      }
      if (abre?.groups!.alias) {
        alias = { abre, lineas: [linea], delante };
        continue;
      }
      if (abre) {
        if (delante) textoActual.push(delante);
        if (textoActual.length) {
          trozos.push({ type: 'text', text: textoActual.join('') });
          textoActual = [];
        }
        ui = [attrsDe(abre), []];
        marca = abre.groups!.marca;
      } else {
        if (OTRA_VALLA.test(linea)) enCodigo = !enCodigo;
        textoActual.push(linea);
      }
      continue;
    }
    const reabre = reapertura(linea, lang, v11);
    if (reabre !== null) {
      // Otra valla del perfil antes de cerrar ésta: si es la misma vista, gana el bloque nuevo; si es otra, éste se cierra.
      const [nuevos, otraMarca] = reabre;
      marca = otraMarca;
      if (nuevos.view === ui[0].view || !hasKey(ui[0], 'view')) nuevos.reabierto = true;
      else trozos.push({ type: 'ui', attrs: ui[0], lines: ui[1] });
      ui = [nuevos, []];
    } else if (cierra(linea, marca)) {
      trozos.push({ type: 'ui', attrs: ui[0], lines: ui[1] });
      ui = null;
    } else if (strip(linea)) {
      ui[1].push(rstrip(linea));             // la sangría se queda: dice de quién cuelga
    }
  }
  const abierto = ui !== null;
  if (ui !== null) trozos.push({ type: 'ui', attrs: ui[0], lines: ui[1] });
  if (final && alias) textoActual.push(...alias.lineas);
  if (textoActual.length) trozos.push({ type: 'text', text: textoActual.join('') });
  return { trozos, abierto, pendiente: alias !== null && !final };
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

export interface Vista {
  version?: LanguageVersion;
  rev: number;
  nodos: Map<string, UINode>;
  estado: ScreenState;
}

/** `ui.Vistas` con PACAI UI Lang: las pantallas de la sesión, su revisión, sus nodos y su estado de partida. */
export class Vistas {
  vistas = new Map<string, Vista>();
  ultima: string | null = null;              // la última vista que cambió
  reparaciones: string[] = [];               // lo que el motor arregló en el último bloque

  constructor(readonly catalogo: Catalogo) {}

  rev(nombre: string): number | null {
    return this.vistas.get(nombre)?.rev ?? null;
  }

  private nombreNuevo(): string {
    let nombre = 'pantalla';
    let n = 1;
    while (this.vistas.has(nombre) && this.vistas.get(nombre)!.nodos.size) {
      n++;
      nombre = `pantalla_${n}`;
    }
    return nombre;
  }

  /** La vista de un bloque con valla pero sin `view=`, o null si hay más de una lectura. */
  private sinNombre(lineas: string[]): string | null {
    const vivas = [...this.vistas].filter(([, v]) => v.nodos.size).map(([n]) => n);
    if (!vivas.length) return this.nombreNuevo();
    if (vivas.length > 1) return null;
    const escritos = new Set<string>();
    const hijos = new Set<string>();
    let legible = true;
    let bajas = false;
    for (const linea of lineas) {
      let leida;
      try {
        leida = leerLinea(linea);
      } catch (exc) {
        if (!(exc instanceof ErrorDeLinea)) throw exc;
        legible = false;
        if (exc.ident) escritos.add(exc.ident);
        continue;
      }
      bajas = bajas || leida.tipo === 'baja';
      escritos.add(leida.ident);
      for (const h of leida.hijos) hijos.add(h);
    }
    const entera = escritos.has('root') && !bajas && [...hijos].every((h) => escritos.has(h));
    const nodos = this.vistas.get(vivas[0])!.nodos;
    const conocidos = [...escritos, ...hijos].some((i) => i !== 'root' && nodos.has(i));
    if (conocidos && !entera) return vivas[0];
    return entera && legible && !conocidos ? this.nombreNuevo() : null;
  }

  /** `aplicar_lang`: un bloque ```pacai-ui-lang view=…: un cambio atómico si la vista ya existe; si no, un alta. */
  aplicarLang(attrsDados: Attrs, lineasDadas: string[]): [ScreenUpdate | null, string[]] {
    let attrs = attrsDados;
    let lineas = lineasDadas;
    this.reparaciones = [];
    if (attrs.alias11 === true && attrs.lang11 === true) this.reparaciones.push(FENCE_REPAIR_11);
    if (!hasKey(attrs, 'view')) {
      // Un modelo lo olvida o lo escribe en la línea siguiente a la valla.
      const suelto = lineas.length ? VIEW_SUELTO.exec(lineas[0]) : null;
      let sinNombre: string | null;
      if (suelto) {
        attrs = { ...attrs, view: suelto[1] };
        lineas = lineas.slice(1);
        this.reparaciones.push(`view=${attrs.view} iba debajo de la valla.`);
      } else if (lineas.length && (sinNombre = this.sinNombre(lineas))) {
        attrs = { ...attrs, view: sinNombre };
        this.reparaciones.push(`Faltaba view=: se lee como view=${sinNombre}.`);
      }
    }
    const nombre = hasKey(attrs, 'view') ? attrs.view : '';
    if (typeof nombre !== 'string' || !NOMBRE.test(nombre)) {
      const vivas = [...this.vistas].filter(([, v]) => v.nodos.size).map(([n]) => n);
      return [null, ['El bloque pacai-ui-lang necesita view=nombre ([a-z][a-z0-9_]*).'
        + (vivas.length ? ' Ya hay: ' + vivas.slice(-5).join(', ') + '.' : '')]];
    }
    if (hasKey(attrs, 'rev')) this.reparaciones.push(`rev=${String(attrs.rev)} ignorado: la revisión la pone el motor.`);
    if (attrs.sin_valla) this.reparaciones.push(`Pantalla sin valla: se lee como PACAI UI Lang (view=${nombre}).`);
    if (attrs.reabierto) this.reparaciones.push(`El bloque de ${nombre} se volvió a abrir sin cerrarse: vale el último.`);
    const texto = lineas.join('\n');
    const version: LanguageVersion = attrs.lang11 === true ? '1.1' : '1.0';
    const catalogo = this.catalogo.forVersion(version);
    const vista = this.vistas.get(nombre);
    if (vista && (vista.version ?? '1.0') !== version) {
      return [null, [`La vista ${nombre} conserva su versión de PACAI UI Lang.`]];
    }
    const forma = vista !== undefined && vista.nodos.size ? lecturaDeCambio(lineas) : 'plano';
    if (forma === 'ambiguo') {
      return [null, ['En un cambio la sangría no cuenta: escribe cada línea al margen y, para tocar los hijos de '
        + 'un nodo, su línea entera con > y la lista completa. Para rehacer la pantalla entera, '
        + 'empieza por root y escríbela toda con su sangría.']];
    }
    if (forma === 'pantalla') this.reparaciones.push(`${nombre} se escribió entera desde root con sangría: sustituye a la anterior.`);
    if (vista !== undefined && vista.nodos.size && forma === 'plano') {
      const [cambio, diagnosticos] = aplicarCambio(vista.nodos, texto, catalogo);
      if (cambio === null) return [null, diagnosticos.map(textoDe)];
      vista.nodos = cambio.nodos;
      vista.rev += 1;
      const data: ScreenUpdate = { view: nombre, op: 'patch', rev: vista.rev, nodes: cambio.actualizados,
        ...(version === '1.1' && { version }) };
      const estado = estadoDeSi(vista.nodos, vista.estado);
      if (Object.keys(estado).length) {
        Object.assign(vista.estado, estado);
        data.state = estado;
      }
      if (cambio.borrados.length) data.remove = cambio.borrados;
      this.reparaciones.push(...cambio.avisos);   // la última línea de un id ganó: no es un error
      this.ultima = nombre;
      return [data, []];
    }
    const flujo = new Flujo(catalogo);
    flujo.alimentar(texto + '\n');
    const [nodos, diagnosticos] = flujo.cerrar();
    if (!nodos.length) return [null, diagnosticos.map(textoDe)];
    this.reparaciones.push(...flujo.reparaciones);
    return [this.reemplazar(nombre, nodos, version), diagnosticos.map(textoDe)];
  }

  /** El final de un alta: los nodos (ya validados) pasan a ser la vista entera, con una revisión más. */
  reemplazar(nombre: string, nodos: UINode[], version: LanguageVersion = '1.0'): ScreenUpdate {
    let vista = this.vistas.get(nombre);
    if (vista === undefined) {
      vista = { rev: 0, nodos: new Map(), estado: {}, ...(version === '1.1' && { version }) };
      this.vistas.set(nombre, vista);
    }
    vista.nodos = new Map(nodos.map((n) => [n.id, n]));
    vista.rev += 1;
    this.ultima = nombre;
    const data: ScreenUpdate = { view: nombre, op: 'replace', rev: vista.rev, nodes: nodos, alt: Vistas.resumen(vista), ...(version === '1.1' && { version }) };
    const estado = estadoDeSi(vista.nodos, vista.estado);
    if (Object.keys(estado).length) {
      Object.assign(vista.estado, estado);
      data.state = estado;
    }
    return data;
  }

  get(nombre: string): Vista | undefined {
    return this.vistas.get(nombre);
  }

  /** `resumen_lang`: lo que lee el modelo para cambiar la vista, sus líneas enteras en PACAI UI Lang (sin revisión). */
  resumenLang(nombre: string): string {
    const vista = this.vistas.get(nombre);
    if (vista === undefined) throw new Error(`La vista ${nombre} no existe.`);
    return aLang([...vista.nodos.values()], fichas(this.catalogo));
  }

  /** `_resumen`: el `alt` de una pantalla, con los títulos, textos y etiquetas (300 puntos de código como mucho). */
  static resumen(vista: Vista): string {
    const textos: string[] = [];
    for (const nodo of vista.nodos.values()) {
      const p: any = nodo.props ?? {};
      for (const clave of ['title', 'text', 'label']) {
        if (typeof p[clave] === 'string') {
          textos.push(p[clave]);
          break;
        }
      }
    }
    return textos.length ? cpSlice('Pantalla: ' + textos.join(' · '), 0, 300) : 'Pantalla sin texto.';
  }
}
