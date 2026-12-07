/**
 * Los vectores de conformidad (`conformance/vectores/*.json`, generados por `conformance/generar.py` con el motor de
 * referencia en Python). Cada vector se reproduce como lo hace el generador y se compara:
 *
 * - nodos, publicaciones de cada `push`, reparaciones, cambios y sesiones: igualdad profunda (el orden de las claves
 *   no cuenta, el de las listas sí). Como en el generador, todo se compara después de cerrar: las publicaciones
 *   comparten las props con los nodos y lo que se arregla al cerrar (`si`, filtros) también se ve en ellas.
 * - diagnósticos: el mismo número y, en orden, la misma línea y el mismo id; el mismo mensaje salvo si el de Python es
 *   un mensaje del validador de JSON Schema (heurística `esDelEsquema`).
 * - textos que incluyen diagnósticos (la petición de reintento y los errores de una sesión): línea a línea; una línea
 *   cuyo texto esperado lleva un mensaje del validador se compara sólo hasta su primer «: » (el «línea N (id)»).
 * - el prompt: el texto exacto.
 * - conversaciones: los mensajes que ve el modelo en cada paso, exactos; lo aplicado, como en las sesiones.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  LANGUAGE_REMINDER, PacaiConversation, Screens, StreamParser, actionMessage, applyChange, createCatalog, parse,
  screenContext, screenHeader, splitMessage, systemPrompt,
} from '../src/index';
import type { Catalog, Diagnostic, UINode } from '../src/index';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(AQUI, '..', '..', '..');
const VECTORES = join(RAIZ, 'conformance', 'vectores');

const MARCAS_DEL_ESQUEMA = ['is a required property', 'was unexpected', 'is not one of', 'is not of type', 'does not match',
  'is too short', 'is too long', 'should be non-empty', 'is not valid under', 'is valid under each of',
  'Additional properties', 'is less than the minimum', 'has non-unique elements', 'does not have enough properties',
  'expected'];

function esDelEsquema(mensaje: string): boolean {
  return MARCAS_DEL_ESQUEMA.some((m) => mensaje.includes(m));
}

type DiagVector = [number | null, string | null, string];

function compararDiagnosticos(reales: Diagnostic[], esperados: DiagVector[]): void {
  expect(reales.map((d) => [d.line, d.id])).toEqual(esperados.map(([l, i]) => [l, i]));
  reales.forEach((d, k) => {
    const motivo = esperados[k][2];
    if (!esDelEsquema(motivo)) expect(d.message).toBe(motivo);
  });
}

/** Un texto con diagnósticos dentro, línea a línea, tolerando los mensajes del validador. */
function compararTexto(real: string | null, esperado: string | null): void {
  if (real === null || esperado === null) {
    expect(real).toBe(esperado);
    return;
  }
  const a = real.split('\n');
  const b = esperado.split('\n');
  expect(a.length).toBe(b.length);
  b.forEach((linea, k) => {
    if (esDelEsquema(linea)) expect(a[k].split(': ')[0]).toBe(linea.split(': ')[0]);
    else expect(a[k]).toBe(linea);
  });
}

const METRIC = JSON.parse(readFileSync(join(RAIZ, 'spec', 'catalogos', 'metric.json'), 'utf-8'));

function catalogo(nombre = 'base+metric'): Catalog {
  if (nombre === 'base') return createCatalog();
  if (nombre === 'base+metric') return createCatalog({ components: METRIC });
  throw new Error(`catálogo desconocido: ${nombre}`);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Vector = Record<string, any>;

function alta(v: Vector): void {
  const e = v.esperado;
  const cat = catalogo(v.catalogo);
  const texto: string = v.texto;
  const conSalto = texto.endsWith('\n') ? texto : texto + '\n';

  const p = new StreamParser(cat);
  p.push(conSalto);
  const r = p.close();
  expect(r.nodes).toEqual(e.nodos);
  compararDiagnosticos(r.diagnostics, e.diagnosticos);
  expect([...p.repairs]).toEqual(e.reparaciones);
  compararTexto(r.diagnostics.length ? p.retryRequest(r.diagnostics) : null, e.peticion);

  for (const nombre of ['por_lineas', 'por_trozos_7']) {
    const esperado = e[nombre];
    const flujo = new StreamParser(cat);
    const publicaciones: UINode[][][] = esperado.trozos.map((t: string) => flujo.push(t));
    const final = flujo.close();
    expect(publicaciones, `${nombre}: publicaciones`).toEqual(esperado.publicaciones);
    expect(final.nodes, `${nombre}: nodos`).toEqual(esperado.nodos);
    compararDiagnosticos(final.diagnostics, esperado.diagnosticos);
  }

  if (v.reintento !== undefined && v.reintento !== null) {
    const flujo = new StreamParser(cat);
    flujo.push(conSalto);
    flujo.close();
    const rr = flujo.retry(v.reintento);
    expect(rr.nodes).toEqual(e.reintento.nodos);
    compararDiagnosticos(rr.diagnostics, e.reintento.diagnosticos);
  }
}

function cambio(v: Vector): void {
  const e = v.esperado;
  const cat = catalogo(v.catalogo);
  const base = parse(v.base, cat);
  expect(base.diagnostics).toEqual([]);
  expect(base.nodes).toEqual(e.base);
  const r = applyChange(Object.fromEntries(base.nodes.map((n) => [n.id, n])), v.texto, cat);
  expect(r.ok).toBe(e.ok);
  compararDiagnosticos(r.diagnostics, e.diagnosticos);
  if (r.ok) {
    expect(r.nodes).toEqual(e.nodos);
    expect(r.updated).toEqual(e.actualizados);
    expect(r.removed).toEqual(e.borrados);
    expect(r.notices).toEqual(e.avisos);
  }
}

function sesion(v: Vector): void {
  const cat = catalogo(v.catalogo);
  const pantallas = new Screens(cat);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const turnos: any[] = [];
  for (const texto of v.turnos as string[]) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const trozos: any[] = [];
    for (const trozo of splitMessage(texto)) {
      if (trozo.type === 'text') {
        trozos.push({ tipo: 'texto', texto: trozo.text });
        continue;
      }
      if (!trozo.attrs.lang) {
        trozos.push({ tipo: 'json', attrs: trozo.attrs, lineas: trozo.lines });
        continue;
      }
      const r = pantallas.apply(trozo.attrs, trozo.lines);
      trozos.push({ tipo: 'ui', attrs: trozo.attrs, lineas: trozo.lines, data: r.data, errores: r.errors,
        reparaciones: r.repairs });
    }
    turnos.push(trozos);
  }
  // Los errores, con la tolerancia de los mensajes del validador; el resto, igual.
  const esperados = v.esperado.turnos;
  expect(turnos.map((t) => t.length)).toEqual(esperados.map((t: unknown[]) => t.length));
  turnos.forEach((trozos, i) => trozos.forEach((trozo: Vector, j: number) => {
    const esperado = esperados[i][j];
    if (trozo.tipo === 'ui') {
      expect(trozo.errores.length).toBe(esperado.errores.length);
      trozo.errores.forEach((x: string, k: number) => compararTexto(x, esperado.errores[k]));
      expect({ ...trozo, errores: null }).toEqual({ ...esperado, errores: null });
    } else {
      expect(trozo).toEqual(esperado);
    }
  }));
}

function prompt(v: Vector): void {
  expect(systemPrompt(catalogo(v.catalogo))).toBe(v.esperado.prompt);
}

/** Un bloque aplicado: los errores con la tolerancia de los mensajes del validador; el resto, igual. */
function compararAplicado(reales: Vector[], esperados: Vector[]): void {
  expect(reales.length).toBe(esperados.length);
  reales.forEach((real, k) => {
    const esperado = esperados[k];
    expect(real.errores.length).toBe(esperado.errores.length);
    real.errores.forEach((x: string, i: number) => compararTexto(x, esperado.errores[i]));
    expect({ ...real, errores: null }).toEqual({ ...esperado, errores: null });
  });
}

function piezas_conversacion(v: Vector): void {
  const e = v.esperado;
  expect(LANGUAGE_REMINDER).toBe(e.linea_idioma);
  expect(screenHeader(v.vista, v.rev)).toBe(e.cabecera);
  expect(screenContext(v.vista, v.rev, v.lineas)).toBe(e.pantalla);
  expect(v.acciones.map((a: Vector) => actionMessage(a.textos ?? [], a.data, a.rev_actual ?? null, a.pantalla ?? '')))
    .toEqual(e.acciones);
}

function conversacion(v: Vector): void {
  const conv = new PacaiConversation({ catalog: catalogo(v.catalogo), model: () => Promise.resolve('') });
  const pasos: Vector[] = [];
  for (const evento of v.eventos as Vector[]) {
    const antes = conv.messages.length;
    let aplicado: Vector[] = [];
    if (evento.tipo === 'usuario') conv.prepareUser(evento.texto);
    else if (evento.tipo === 'accion') conv.prepareAction({ ...evento.data, texts: evento.textos ?? [] });
    else {
      aplicado = conv.receiveAssistant(evento.texto)
        .map((a) => ({ data: a.data, errores: a.errors, reparaciones: a.repairs }));
    }
    pasos.push({ mensajes: conv.messages.slice(antes), aplicado });
  }
  const esperados = v.esperado.pasos as Vector[];
  expect(pasos.length).toBe(esperados.length);
  pasos.forEach((paso, i) => {
    expect(paso.mensajes, `paso ${i}: mensajes`).toEqual(esperados[i].mensajes);
    compararAplicado(paso.aplicado, esperados[i].aplicado);
  });
}

const HACER: Record<string, (v: Vector) => void> = { alta, cambio, sesion, prompt, piezas_conversacion, conversacion };

for (const fichero of readdirSync(VECTORES).filter((f) => f.endsWith('.json')).sort()) {
  const datos = JSON.parse(readFileSync(join(VECTORES, fichero), 'utf-8'));
  describe(`${fichero} · ${datos.referencia}`, () => {
    for (const v of datos.vectores as Vector[]) {
      it(`${v.tipo} ${v.nombre}`, () => HACER[v.tipo](v));
    }
  });
}
