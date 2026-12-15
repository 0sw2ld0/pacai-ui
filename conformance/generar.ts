import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  LANGUAGE_REMINDER, PacaiConversation, PacaiStream, Screens, StreamParser, actionMessage, applyChange, createCatalog, parse,
  screenContext, screenHeader, splitMessage, systemPrompt, toLang,
} from '../packages/lang-core/src/index.ts';
import type { Catalog, CatalogDeclaration, Diagnostic, LanguageVersion, ReaderCompatibility, ScreenActionData, ToolSpec } from '../packages/lang-core/src/index.ts';

import { runtimeVector } from './herramientas.ts';
import type { ToolRuntimeCase } from './herramientas.ts';

export const CASOS = fileURLToPath(new URL('./casos/', import.meta.url));
export const VECTORES = fileURLToPath(new URL('./vectores/', import.meta.url));
export const REFERENCIA_1_0 = 'AlfalfaCode 0.102.2 (71bded922d3f)';
export const ARCHIVOS_1_0 = [
  'altas.json', 'cambios.json', 'conversaciones.json', 'prompts.json', 'pruebas-del-motor.json', 'sesiones.json',
] as const;
const ARCHIVOS_1_1 = ['consultas-reactivas-1.1.json', 'lector-1.1.json', 'reparaciones-1.1.json', 'runtime-1.1.json'] as const;
export const ARCHIVOS_HISTORICOS: readonly string[] = [...ARCHIVOS_1_0, ...ARCHIVOS_1_1].sort();
export const ARCHIVOS_1_2: readonly string[] = [...ARCHIVOS_HISTORICOS, 'recuperacion-1.2.json'].sort();
export const ARCHIVOS_1_3: readonly string[] = [...ARCHIVOS_1_2, 'tolerancia-1.3.json'].sort();
export const ARCHIVOS_1_4: readonly string[] = [...ARCHIVOS_1_3, 'cabeceras-1.4.json', 'cambios-parciales-1.4.json', 'si-propios-1.4.json'].sort();
export const VECTORES_1_2 = join(VECTORES, '1.2');
export const VECTORES_1_3 = join(VECTORES, '1.3');
export const VECTORES_1_4 = join(VECTORES, '1.4');
export const VECTORES_1_5 = join(VECTORES, '1.5');
const REFERENCIA_TS = 'PACAI UI Lang · @pacai-ui/lang-core';
const REFERENCIA_1_2 = 'PACAI UI Lang 1.2 · @pacai-ui/lang-core';
const REFERENCIA_1_3 = 'PACAI UI Lang 1.3 · @pacai-ui/lang-core';
const REFERENCIA_1_4 = 'PACAI UI Lang 1.4 · @pacai-ui/lang-core';
const REFERENCIA_1_5 = 'PACAI UI Lang 1.5 · @pacai-ui/lang-core';
const METRIC = JSON.parse(readFileSync(new URL('../spec/catalogos/metric.json', import.meta.url), 'utf8')) as CatalogDeclaration['components'];

// `correccion`: lo que contesta el modelo a la petición que deja la respuesta anterior.
type ConversacionEvento = { tipo: 'usuario' | 'modelo' | 'correccion'; texto: string }
  | { tipo: 'accion'; data: ScreenActionData; textos?: string[] };

type Caso = { nombre: string; catalogo?: string; version?: LanguageVersion; tools?: Record<string, ToolSpec>;
  components?: CatalogDeclaration['components'] } & (
  | { tipo: 'alta'; texto: string; reintento?: string | null }
  | { tipo: 'cambio'; texto: string; base: string }
  | { tipo: 'sesion'; turnos: string[] }
  | { tipo: 'prompt'; ejemplos?: string[] }
  | { tipo: 'catalogo_herramientas' }
  | { tipo: 'compatibilidad'; texto: string }
  | { tipo: 'stream_con_valla'; trozos: string[] }
  | ({ tipo: 'runtime_herramientas' } & ToolRuntimeCase)
  | { tipo: 'conversacion'; eventos: ConversacionEvento[] }
  | { tipo: 'reintento_conversacion'; texto: string; reintento?: string; original?: string }
  | { tipo: 'piezas_conversacion'; vista: string; rev: number | null; lineas: string;
      acciones: { textos?: string[]; data: ScreenActionData; rev_actual?: number | null; pantalla?: string }[] }
);

export function ficherosJson(carpeta: string): string[] {
  return readdirSync(carpeta).filter((nombre) => nombre.endsWith('.json')).sort();
}

const HERRAMIENTAS: Record<string, ToolSpec> = JSON.parse(readFileSync(new URL('./catalogos/herramientas.json', import.meta.url), 'utf8'));

function catalogo({ catalogo: nombre = 'base+metric', tools, components }: Caso): Catalog {
  if (components) return createCatalog({ components, tools });
  if (nombre === 'base') return createCatalog({ tools });
  if (nombre === 'base+metric') return createCatalog({ components: METRIC, tools });
  if (nombre === 'herramientas') return createCatalog({ tools: HERRAMIENTAS });
  throw new Error(`catálogo desconocido: ${nombre}`);
}

function diag({ line, id, message }: Diagnostic): [number | null, string | null, string] {
  return [line, id, message];
}

function alta(caso: Extract<Caso, { tipo: 'alta' }>, cat: Catalog, compat: ReaderCompatibility) {
  const { texto, reintento } = caso;
  const flujo = new StreamParser(cat, { version: caso.version, compat });
  flujo.push(texto.endsWith('\n') ? texto : texto + '\n');
  const { nodes, diagnostics } = flujo.close();
  // El reintento puede añadir reparaciones. El vector conserva las del alta original.
  const reparaciones = [...flujo.repairs];
  const peticion = diagnostics.length ? flujo.retryRequest(diagnostics) || null : null;

  function porTrozos(trozos: string[]) {
    const lector = new StreamParser(cat, { version: caso.version, compat });
    const publicaciones = trozos.map((trozo) => lector.push(trozo));
    const final = lector.close();
    return { trozos, publicaciones, nodos: final.nodes, diagnosticos: final.diagnostics.map(diag) };
  }

  // El tamaño histórico se cuenta en puntos de código Unicode.
  const caracteres = [...texto];
  const trozosDeSiete: string[] = [];
  for (let n = 0; n < caracteres.length; n += 7) trozosDeSiete.push(caracteres.slice(n, n + 7).join(''));
  const por_lineas = porTrozos(texto.split('\n').map((linea) => linea + '\n'));
  const por_trozos_7 = porTrozos(trozosDeSiete);
  const repetido = reintento == null ? null : flujo.retry(reintento);
  return {
    nodos: nodes, diagnosticos: diagnostics.map(diag), reparaciones, peticion, por_lineas, por_trozos_7,
    ...(caso.version === '1.1' && { lang: toLang(nodes, cat, compat) }),
    ...(repetido && { reintento: { nodos: repetido.nodes, diagnosticos: repetido.diagnostics.map(diag) } }),
  };
}

function cambio(caso: Extract<Caso, { tipo: 'cambio' }>, cat: Catalog, compat: ReaderCompatibility) {
  const options = { version: caso.version, compat };
  const base = parse(caso.base, cat, options);
  if (!base.nodes.length || base.diagnostics.length) throw new Error(`base no válida: ${caso.nombre}`);
  const result = applyChange(Object.fromEntries(base.nodes.map((nodo) => [nodo.id, nodo])), caso.texto, cat, options);
  if (!result.ok) return { base: base.nodes, ok: false, diagnosticos: result.diagnostics.map(diag) };
  return { base: base.nodes, ok: true, nodos: result.nodes, actualizados: result.updated,
    borrados: result.removed, avisos: result.notices, diagnosticos: result.diagnostics.map(diag) };
}

function sesion(caso: Extract<Caso, { tipo: 'sesion' }>, cat: Catalog, compat: ReaderCompatibility) {
  const pantallas = new Screens(cat, { version: caso.version, compat });
  return { turnos: caso.turnos.map((texto) => splitMessage(texto, cat, { version: pantallas.language, compat }).map((trozo) => {
    if (trozo.type === 'text') return { tipo: 'texto', texto: trozo.text };
    const { attrs, lines: lineas } = trozo;
    if (!attrs.lang) return { tipo: 'json', attrs, lineas };
    const { data, errors: errores, repairs: reparaciones } = pantallas.apply(attrs, lineas);
    return { tipo: 'ui', attrs, lineas, data, errores, reparaciones };
  })) };
}

function conversacion(caso: Extract<Caso, { tipo: 'conversacion' }>, cat: Catalog, compat: ReaderCompatibility) {
  const conv = new PacaiConversation({ catalog: cat, version: caso.version, compat, model: async () => '' });
  return { pasos: caso.eventos.map((evento) => {
    const antes = conv.messages.length;
    if (evento.tipo === 'usuario') conv.prepareUser(evento.texto);
    if (evento.tipo === 'accion') conv.prepareAction({ ...evento.data, texts: evento.textos ?? [] });
    if (evento.tipo === 'correccion' && conv.prepareRetry() === null) throw new Error(`no hay nada que corregir: ${caso.nombre}`);
    const bloques = evento.tipo === 'modelo' ? conv.receiveAssistant(evento.texto)
      : evento.tipo === 'correccion' ? conv.receiveRetry(evento.texto) : [];
    const aplicado = bloques
      .map(({ data, errors: errores, repairs: reparaciones }) => ({ data, errores, reparaciones }));
    return { mensajes: conv.messages.slice(antes), aplicado };
  }) };
}

function generar(caso: Caso, compat: ReaderCompatibility) {
  if (caso.tipo === 'catalogo_herramientas') {
    try { return { tools: catalogo(caso).tools }; }
    catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
  }
  const cat = catalogo(caso);
  switch (caso.tipo) {
    case 'alta': return alta(caso, cat, compat);
    case 'cambio': return cambio(caso, cat, compat);
    case 'sesion': return sesion(caso, cat, compat);
    case 'prompt': return { prompt: systemPrompt(cat, { compat, ...(caso.ejemplos && { examples: caso.ejemplos }) }) };
    case 'conversacion': return conversacion(caso, cat, compat);
    case 'reintento_conversacion': {
      const conv = new PacaiConversation({ catalog: cat, version: caso.version, compat, model: async () => '' });
      const inicial = conv.receiveAssistant(caso.texto);
      const peticion = conv.prepareRetry()?.content ?? null;
      const aplicado = peticion === null || caso.reintento === undefined ? [] : conv.receiveRetry(caso.reintento);
      if (caso.original !== undefined && compat !== '1.0') {
        const original = parse(caso.original, cat, { version: caso.version, compat });
        const final = conv.screens.toJSON().views;
        if (original.diagnostics.length || !original.nodes.length || final.length !== 1 ||
          JSON.stringify(final[0].nodes) !== JSON.stringify(original.nodes) || (final[0].version ?? '1.0') !== caso.version) {
          throw new Error(`la vista final difiere del original: ${caso.nombre}`);
        }
        const errors = peticion === null ? inicial.flatMap((block) => block.errors) : aplicado.flatMap((block) => block.errors);
        if (errors.length || (peticion !== null) !== (caso.reintento !== undefined)) {
          throw new Error(`recuperación incompleta: ${caso.nombre}`);
        }
      }
      return { inicial, peticion, aplicado, pantallas: conv.screens.toJSON() };
    }
    case 'compatibilidad': return { lector10: splitMessage(caso.texto, '1.0', { compat }), lector11: splitMessage(caso.texto, '1.1', { compat }),
      catalogo: splitMessage(caso.texto, cat, { compat }), sinCatalogo: splitMessage(caso.texto, { compat }) };
    case 'stream_con_valla': {
      const stream = new PacaiStream(cat, { fenced: true, version: caso.version, compat });
      const pasos = caso.trozos.map((trozo) => {
        const publicados = stream.push(trozo);
        const { attrs, repairs, text } = stream.snapshot;
        return { publicados, attrs, reparaciones: repairs, texto: text };
      });
      stream.close();
      return { pasos, final: stream.snapshot };
    }
    case 'runtime_herramientas': return runtimeVector(caso, cat, compat);
    case 'piezas_conversacion': return {
      linea_idioma: LANGUAGE_REMINDER,
      cabecera: screenHeader(caso.vista, caso.rev),
      pantalla: screenContext(caso.vista, caso.rev, caso.lineas, '1.0', compat),
      acciones: caso.acciones.map((a) => actionMessage(a.textos ?? [], a.data, a.rev_actual ?? null, a.pantalla ?? '')),
    };
    default: throw new Error(`tipo de caso desconocido: ${JSON.stringify(caso)}`);
  }
}

export async function generarGrupo(archivo: string, compat: ReaderCompatibility = '1.5') {
  const referencia = compat === '1.5' ? REFERENCIA_1_5 : compat === '1.4' ? REFERENCIA_1_4 : compat === '1.3' ? REFERENCIA_1_3 : compat === '1.2' ? REFERENCIA_1_2
    : ARCHIVOS_1_0.some((nombre) => nombre === basename(archivo)) ? REFERENCIA_1_0 : REFERENCIA_TS;
  const casos: Caso[] = JSON.parse(readFileSync(archivo, 'utf8'));
  const vectores = await Promise.all(casos.map(async (caso) => ({ ...caso, esperado: await generar(caso, compat) })));
  return { referencia, vectores };
}

export function serializarGrupo(grupo: Awaited<ReturnType<typeof generarGrupo>>): string {
  return JSON.stringify(grupo, null, 1) + '\n';
}

async function main() {
  const { values } = parseArgs({ options: {
    casos: { type: 'string', default: CASOS },
    salida: { type: 'string' },
    historico: { type: 'boolean', default: false },
    compat: { type: 'string' },
  } });
  if (!values.salida) throw new Error('Indica --salida con una carpeta para los vectores generados.');
  const compat = values.compat ?? (values.historico ? '1.0' : '1.5');
  if (compat !== '1.0' && compat !== '1.2' && compat !== '1.3' && compat !== '1.4' && compat !== '1.5') throw new Error('Elige --compat 1.0, 1.2, 1.3, 1.4 o 1.5.');
  const propios = resolve(values.casos) === resolve(CASOS);
  const archivos = values.historico && values.compat === undefined ? ARCHIVOS_1_0
    : !propios || compat === '1.5' ? ficherosJson(values.casos) : compat === '1.0' ? ARCHIVOS_HISTORICOS
      : compat === '1.2' ? ARCHIVOS_1_2 : compat === '1.3' ? ARCHIVOS_1_3 : ARCHIVOS_1_4;
  const grupos = await Promise.all(archivos.map(async (nombre) => ({
    nombre, datos: await generarGrupo(join(values.casos, nombre), compat),
  })));
  mkdirSync(values.salida, { recursive: true });
  for (const { nombre, datos } of grupos) {
    writeFileSync(join(values.salida, nombre), serializarGrupo(datos), { flag: 'wx' });
    console.log(`${nombre}: ${datos.vectores.length}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
