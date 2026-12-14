/**
 * Separa los bloques del modelo y aplica PACAI UI Lang a las vistas de una sesión.
 * Los bloques pacai-ui con JSON se separan como tales. La sesión de PACAI UI Lang aplica los bloques de lenguaje.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
import type { LanguageVersion, ReaderCompatibility, ScreenState, UINode } from '../types.ts';
import { Catalogo } from './catalog.ts';
import { ESP, cpSlice, hasKey, pyEq, rstrip, splitWs, splitlines, strip } from './py.ts';
import { fenceRepairs, isFenceNode, repairedFence } from './fence-repair.ts';
import type { RepairedFence } from './fence-repair.ts';
import {
  ErrorDeLinea, Flujo, aLang, aplicarCambio, estadoDeSi, fichas, lecturaDeCambio, leerLinea, looksLikeProse, reintentoDeCambio, textoDe,
} from './ui-lang.ts';
import { unirLineas } from './partidas.ts';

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
export function partir(texto: string, lang = true, v11 = true, catalogo?: Catalogo, compat: ReaderCompatibility = '1.3'): Trozo[] {
  return partirConEstado(texto, lang, v11, true, catalogo, compat).trozos;
}

/** `partir` y si el último trozo `ui` sigue abierto (su valla no se cerró): lo que necesita quien lee la respuesta
 * mientras llega. Mismo recorrido que `partir`, línea a línea y sin mirar adelante. */
export function partirConEstado(texto: string, lang = true, v11 = true, final = false, catalogo?: Catalogo, compat: ReaderCompatibility = '1.3'):
  { trozos: Trozo[]; abierto: boolean; pendiente: boolean } {
  const trozos: Trozo[] = [];
  let textoActual: string[] = [];
  let ui: [Attrs, string[]] | null = null;
  let marca = '';
  let enCodigo = false;                      // dentro de otro bloque ``` (que no es pacai-ui)
  let reparable: { valla: RepairedFence; original: string[]; delante: string } | null = null;
  let marcaJson = '';
  // Una apertura canónica manda siempre: lo ignorado antes no puede tragarse la pantalla que viene después.
  const canonica = (linea: string): boolean => {
    const abre = compat !== '1.0' ? APERTURA.exec(linea) : null;
    return abre !== null && !abre.groups!.alias && (lang || !abre.groups!.lang) && (v11 || !abre.groups!.v11);
  };
  for (const linea of splitlines(texto, true)) {
    if (marcaJson && canonica(linea)) marcaJson = '';
    if (reparable && canonica(linea)) {
      textoActual.push(...reparable.original);
      reparable = null;
    }
    if (marcaJson) {
      textoActual.push(linea);
      if (cierra(linea, marcaJson)) marcaJson = '';
      continue;
    }
    if (reparable) {
      if (!strip(linea)) {
        reparable.original.push(linea);
        continue;
      }
      const { valla, original, delante } = reparable;
      reparable = null;
      const contenido = strip(linea);
      const cerrado = cierra(linea, valla.marker);
      const valido = compat !== '1.0' ? isFenceNode(linea, valla.version, catalogo)
        : !cerrado && !contenido.startsWith('{') && !contenido.startsWith('[');
      if (!valido) {
        textoActual.push(...original, linea);
        if (!cerrado) marcaJson = valla.marker;
        continue;
      }
      if (delante) textoActual.push(delante);
      if (textoActual.length) trozos.push({ type: 'text', text: textoActual.join('') });
      textoActual = [];
      ui = [valla.attrs, []];
      marca = valla.marker;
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
      if (abre?.groups!.alias && compat === '1.0') {
        reparable = { valla: { marker: abre.groups!.marca, attrs: attrsDe(abre), version: '1.1', inline: '' },
          original: [linea], delante };
        continue;
      }
      if (abre && !abre.groups!.alias) {
        if (delante) textoActual.push(delante);
        if (textoActual.length) {
          trozos.push({ type: 'text', text: textoActual.join('') });
          textoActual = [];
        }
        ui = [attrsDe(abre), []];
        marca = abre.groups!.marca;
      } else {
        const valla = compat !== '1.0' && lang && !enCodigo ? repairedFence(linea, catalogo, v11) : null;
        if (valla && !valla.inline) {
          reparable = { valla, original: [linea], delante: '' };
          continue;
        }
        if (valla && isFenceNode(valla.inline, valla.version, catalogo)) {
          if (textoActual.length) trozos.push({ type: 'text', text: textoActual.join('') });
          textoActual = [];
          ui = [valla.attrs, [valla.inline]];
          marca = valla.marker;
          continue;
        }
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
  if (final && reparable) textoActual.push(...reparable.original);
  if (textoActual.length) trozos.push({ type: 'text', text: textoActual.join('') });
  return { trozos, abierto, pendiente: reparable !== null && !final };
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

export interface ReintentoDeVista {
  view: string;
  request: string;
  apply(text: string): { data: ScreenUpdate | null; errors: string[]; repairs: string[] };
}

/** `ui.Vistas` con PACAI UI Lang: las pantallas de la sesión, su revisión, sus nodos y su estado de partida. */
export class Vistas {
  vistas = new Map<string, Vista>();
  ultima: string | null = null;              // la última vista que cambió
  reparaciones: string[] = [];               // lo que el motor arregló en el último bloque
  reintento: ReintentoDeVista | null = null;

  constructor(readonly catalogo: Catalogo, readonly compat: ReaderCompatibility) {}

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
    const tabla = this.compat !== '1.0' ? fichas(this.catalogo) : null;
    for (const linea of tabla ? unirLineas(lineas.join('\n'), this.catalogo, tabla, true).lineas : lineas) {
      let leida;
      try {
        leida = leerLinea(linea);
      } catch (exc) {
        if (!(exc instanceof ErrorDeLinea)) throw exc;
        if (tabla && looksLikeProse(linea, tabla)) continue;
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
  aplicarLang(attrsDados: Attrs, lineasDadas: string[], prepararReintento = false): [ScreenUpdate | null, string[]] {
    let attrs = attrsDados;
    let lineas = lineasDadas;
    this.reparaciones = fenceRepairs(attrs, this.compat);
    this.reintento = null;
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
    const forma = vista?.nodos.size ? lecturaDeCambio(lineas, catalogo, this.compat) : { tipo: 'plano' as const };
    if (forma.tipo === 'ambiguo') {
      const lugar = this.compat !== '1.0' ? `Línea ${forma.line}${forma.id ? ` (${forma.id})` : ''}: ` : '';
      if (lugar) this.reparaciones.push(lugar + 'sangría ambigua en el cambio.');
      return [null, [lugar + 'En un cambio la sangría no cuenta: escribe cada línea al margen y, para tocar los hijos de '
        + 'un nodo, su línea entera con > y la lista completa. Para rehacer la pantalla entera, '
        + 'empieza por root y escríbela toda con su sangría.']];
    }
    if (forma.tipo === 'pantalla' && forma.rota) return this.pantallaRota(nombre, texto, catalogo, version, prepararReintento);
    if (forma.tipo === 'pantalla') this.reparaciones.push(`${nombre} se escribió entera desde root con sangría: sustituye a la anterior.`);
    if (vista !== undefined && vista.nodos.size && forma.tipo === 'plano') {
      const [cambio, diagnosticos] = aplicarCambio(vista.nodos, texto, catalogo, this.compat);
      if (cambio === null) {
        if (prepararReintento && this.compat !== '1.0') {
          const { request, completar } = reintentoDeCambio(vista.nodos, texto, diagnosticos, catalogo, this.compat);
          this.prepararReintento(nombre, request, (respuesta) => {
            const [corregido, errores] = aplicarCambio(vista.nodos, completar(respuesta), catalogo, this.compat);
            if (!corregido) return { data: null, errors: errores.map(textoDe), repairs: [] };
            const data = this.publicarParche(nombre, vista, corregido.nodos, corregido.actualizados, corregido.borrados);
            return { data, errors: [], repairs: corregido.avisos };
          });
        }
        return [null, diagnosticos.map(textoDe)];
      }
      this.reparaciones.push(...cambio.avisos);   // la última línea de un id ganó: no es un error
      return [this.publicarParche(nombre, vista, cambio.nodos, cambio.actualizados, cambio.borrados), []];
    }
    const flujo = new Flujo(catalogo, this.compat);
    flujo.alimentar(texto + '\n');
    const [nodos, diagnosticos] = flujo.cerrar();
    if (nodos.length || this.compat !== '1.0') this.reparaciones.push(...flujo.reparaciones);
    const data = nodos.length ? this.reemplazar(nombre, nodos, version) : null;
    if (prepararReintento && this.compat !== '1.0' && diagnosticos.length) {
      const reparadas = flujo.reparaciones.length;
      this.prepararReintento(nombre, flujo.peticion(diagnosticos), (respuesta) => {
        const [recuperados, errores] = flujo.reintentar(respuesta);
        const actual = this.vistas.get(nombre);
        const nodes = recuperados.filter((nodo) => !pyEq(actual?.nodos.get(nodo.id) ?? null, nodo));
        const data = !nodes.length ? null : actual === undefined ? this.reemplazar(nombre, recuperados, version)
          : this.publicarParche(nombre, actual, new Map(recuperados.map((nodo) => [nodo.id, nodo])), nodes,
            [...actual.nodos.keys()].filter((id) => !recuperados.some((nodo) => nodo.id === id)));
        return { data, errors: errores.map(textoDe), repairs: flujo.reparaciones.slice(reparadas) };
      });
    }
    return [data, diagnosticos.map(textoDe)];
  }

  /** Una pantalla escrita entera sobre otra, con líneas que no se leen: la anterior se queda hasta que la corrección la
   * completa. */
  private pantallaRota(nombre: string, texto: string, catalogo: Catalogo, version: LanguageVersion,
    prepararReintento: boolean): [ScreenUpdate | null, string[]] {
    const flujo = new Flujo(catalogo, this.compat);
    flujo.alimentar(texto + '\n');
    const [, diagnosticos] = flujo.cerrar();
    this.reparaciones.push(...flujo.reparaciones);
    const reparadas = flujo.reparaciones.length;
    if (prepararReintento) {
      this.prepararReintento(nombre, flujo.peticion(diagnosticos), (respuesta) => {
        const [nodos, errores] = flujo.reintentar(respuesta);
        const data = errores.length || !nodos.length ? null : this.reemplazar(nombre, nodos, version);
        return { data, errors: errores.map(textoDe), repairs: flujo.reparaciones.slice(reparadas) };
      });
    }
    return [null, diagnosticos.map(textoDe)];
  }

  private prepararReintento(view: string, request: string, apply: ReintentoDeVista['apply']): void {
    if (!request) return;
    const rev = this.rev(view);
    this.reintento = { view, request, apply: (text) => this.rev(view) === rev ? apply(text)
      : { data: null, errors: [`La vista ${view} cambió mientras se esperaba el reintento.`], repairs: [] } };
  }

  private publicarParche(nombre: string, vista: Vista, nodos: Map<string, UINode>, actualizados: UINode[], borrados: string[]): ScreenUpdate {
    vista.nodos = nodos;
    vista.rev += 1;
    const data: ScreenUpdate = { view: nombre, op: 'patch', rev: vista.rev, nodes: actualizados,
      ...(vista.version === '1.1' && { version: vista.version }) };
    const estado = estadoDeSi(vista.nodos, vista.estado);
    if (Object.keys(estado).length) {
      Object.assign(vista.estado, estado);
      data.state = estado;
    }
    if (borrados.length) data.remove = borrados;
    this.ultima = nombre;
    return data;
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
