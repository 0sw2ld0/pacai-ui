import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  LANGUAGE_REMINDER, PacaiConversation, PacaiStream, Screens, StreamParser, actionMessage, applyChange, createCatalog, parse,
  screenContext, screenHeader, splitMessage, systemPrompt, toLang,
} from '../packages/lang-core/src/index.ts';
import type { Catalog, CatalogDeclaration, Diagnostic, LanguageVersion, ReaderCompatibility, ScreenActionData, ToolSpec } from '../packages/lang-core/src/index.ts';

import { runtimeVector } from './tools.ts';
import type { ToolRuntimeCase } from './tools.ts';

export const CASES = fileURLToPath(new URL('./casos/', import.meta.url));
export const VECTOR_SETS = fileURLToPath(new URL('./vectores/', import.meta.url));
export const REFERENCE_1_0 = 'AlfalfaCode 0.102.2 (71bded922d3f)';
export const FILES_1_0 = [
  'altas.json', 'cambios.json', 'conversaciones.json', 'prompts.json', 'pruebas-del-motor.json', 'sesiones.json',
] as const;
const FILES_1_1 = ['consultas-reactivas-1.1.json', 'lector-1.1.json', 'reparaciones-1.1.json', 'runtime-1.1.json'] as const;
export const HISTORICAL_FILES: readonly string[] = [...FILES_1_0, ...FILES_1_1].sort();
export const FILES_1_2: readonly string[] = [...HISTORICAL_FILES, 'recuperacion-1.2.json'].sort();
export const FILES_1_3: readonly string[] = [...FILES_1_2, 'tolerancia-1.3.json'].sort();
export const FILES_1_4: readonly string[] = [...FILES_1_3, 'cabeceras-1.4.json', 'cambios-parciales-1.4.json', 'si-propios-1.4.json'].sort();
export const VECTORES_1_2 = join(VECTOR_SETS, '1.2');
export const VECTORES_1_3 = join(VECTOR_SETS, '1.3');
export const VECTORES_1_4 = join(VECTOR_SETS, '1.4');
export const VECTORES_1_5 = join(VECTOR_SETS, '1.5');
const REFERENCE_TS = 'PACAI UI Lang · @pacai-ui/lang-core';
const REFERENCE_1_2 = 'PACAI UI Lang 1.2 · @pacai-ui/lang-core';
const REFERENCE_1_3 = 'PACAI UI Lang 1.3 · @pacai-ui/lang-core';
const REFERENCE_1_4 = 'PACAI UI Lang 1.4 · @pacai-ui/lang-core';
const REFERENCE_1_5 = 'PACAI UI Lang 1.5 · @pacai-ui/lang-core';
const METRIC = JSON.parse(readFileSync(new URL('../spec/catalogos/metric.json', import.meta.url), 'utf8')) as CatalogDeclaration['components'];

// `correccion`: what the model answers to the request left by the previous reply.
type ConversationCaseEvent = { tipo: 'usuario' | 'modelo' | 'correccion'; texto: string }
  | { tipo: 'accion'; data: ScreenActionData; textos?: string[] };

type Case = { nombre: string; catalogo?: string; version?: LanguageVersion; tools?: Record<string, ToolSpec>;
  components?: CatalogDeclaration['components'] } & (
  | { tipo: 'alta'; texto: string; reintento?: string | null }
  | { tipo: 'cambio'; texto: string; base: string }
  | { tipo: 'sesion'; turnos: string[] }
  | { tipo: 'prompt'; ejemplos?: string[] }
  | { tipo: 'catalogo_herramientas' }
  | { tipo: 'compatibilidad'; texto: string }
  | { tipo: 'stream_con_valla'; trozos: string[] }
  | ({ tipo: 'runtime_herramientas' } & ToolRuntimeCase)
  | { tipo: 'conversacion'; eventos: ConversationCaseEvent[] }
  | { tipo: 'reintento_conversacion'; texto: string; reintento?: string; original?: string }
  | { tipo: 'piezas_conversacion'; vista: string; rev: number | null; lineas: string;
      acciones: { textos?: string[]; data: ScreenActionData; rev_actual?: number | null; pantalla?: string }[] }
);

export function jsonFiles(folder: string): string[] {
  return readdirSync(folder).filter((name) => name.endsWith('.json')).sort();
}

const TOOLS: Record<string, ToolSpec> = JSON.parse(readFileSync(new URL('./catalogos/herramientas.json', import.meta.url), 'utf8'));

function catalog({ catalogo: name = 'base+metric', tools, components }: Case): Catalog {
  if (components) return createCatalog({ components, tools });
  if (name === 'base') return createCatalog({ tools });
  if (name === 'base+metric') return createCatalog({ components: METRIC, tools });
  if (name === 'herramientas') return createCatalog({ tools: TOOLS });
  throw new Error(`catálogo desconocido: ${name}`);
}

function diag({ line, id, message }: Diagnostic): [number | null, string | null, string] {
  return [line, id, message];
}

function creation(testCase: Extract<Case, { tipo: 'alta' }>, cat: Catalog, compat: ReaderCompatibility) {
  const { texto: text, reintento: retryPlan } = testCase;
  const stream = new StreamParser(cat, { version: testCase.version, compat });
  stream.push(text.endsWith('\n') ? text : text + '\n');
  const { nodes, diagnostics } = stream.close();
  // The retry may add repairs. The vector keeps those of the original creation.
  const repairs = [...stream.repairs];
  const request = diagnostics.length ? stream.retryRequest(diagnostics) || null : null;

  function byChunks(chunks: string[]) {
    const reader = new StreamParser(cat, { version: testCase.version, compat });
    const publications = chunks.map((chunk) => reader.push(chunk));
    const final = reader.close();
    return { trozos: chunks, publicaciones: publications, nodos: final.nodes, diagnosticos: final.diagnostics.map(diag) };
  }

  // The historical size is counted in Unicode code points.
  const characters = [...text];
  const chunksOfSeven: string[] = [];
  for (let n = 0; n < characters.length; n += 7) chunksOfSeven.push(characters.slice(n, n + 7).join(''));
  const por_lineas = byChunks(text.split('\n').map((line) => line + '\n'));
  const por_trozos_7 = byChunks(chunksOfSeven);
  const repeated = retryPlan == null ? null : stream.retry(retryPlan);
  return {
    nodos: nodes, diagnosticos: diagnostics.map(diag), reparaciones: repairs, peticion: request, por_lineas, por_trozos_7,
    ...(testCase.version === '1.1' && { lang: toLang(nodes, cat, compat) }),
    ...(repeated && { reintento: { nodos: repeated.nodes, diagnosticos: repeated.diagnostics.map(diag) } }),
  };
}

function change(testCase: Extract<Case, { tipo: 'cambio' }>, cat: Catalog, compat: ReaderCompatibility) {
  const options = { version: testCase.version, compat };
  const base = parse(testCase.base, cat, options);
  if (!base.nodes.length || base.diagnostics.length) throw new Error(`base no válida: ${testCase.nombre}`);
  const result = applyChange(Object.fromEntries(base.nodes.map((node) => [node.id, node])), testCase.texto, cat, options);
  if (!result.ok) return { base: base.nodes, ok: false, diagnosticos: result.diagnostics.map(diag) };
  return { base: base.nodes, ok: true, nodos: result.nodes, actualizados: result.updated,
    borrados: result.removed, avisos: result.notices, diagnosticos: result.diagnostics.map(diag) };
}

function session(testCase: Extract<Case, { tipo: 'sesion' }>, cat: Catalog, compat: ReaderCompatibility) {
  const screens = new Screens(cat, { version: testCase.version, compat });
  return { turnos: testCase.turnos.map((text) => splitMessage(text, cat, { version: screens.language, compat }).map((chunk) => {
    if (chunk.type === 'text') return { tipo: 'texto', texto: chunk.text };
    const { attrs, lines } = chunk;
    if (!attrs.lang) return { tipo: 'json', attrs, lineas: lines };
    const { data, errors, repairs } = screens.apply(attrs, lines);
    return { tipo: 'ui', attrs, lineas: lines, data, errores: errors, reparaciones: repairs };
  })) };
}

function conversation(testCase: Extract<Case, { tipo: 'conversacion' }>, cat: Catalog, compat: ReaderCompatibility) {
  const conv = new PacaiConversation({ catalog: cat, version: testCase.version, compat, model: async () => '' });
  return { pasos: testCase.eventos.map((event) => {
    const before = conv.messages.length;
    if (event.tipo === 'usuario') conv.prepareUser(event.texto);
    if (event.tipo === 'accion') conv.prepareAction({ ...event.data, texts: event.textos ?? [] });
    if (event.tipo === 'correccion' && conv.prepareRetry() === null) throw new Error(`no hay nada que corregir: ${testCase.nombre}`);
    const blocks = event.tipo === 'modelo' ? conv.receiveAssistant(event.texto)
      : event.tipo === 'correccion' ? conv.receiveRetry(event.texto) : [];
    const applied = blocks
      .map(({ data, errors, repairs }) => ({ data, errores: errors, reparaciones: repairs }));
    return { mensajes: conv.messages.slice(before), aplicado: applied };
  }) };
}

function generate(testCase: Case, compat: ReaderCompatibility) {
  if (testCase.tipo === 'catalogo_herramientas') {
    try { return { tools: catalog(testCase).tools }; }
    catch (error) { return { error: error instanceof Error ? error.message : String(error) }; }
  }
  const cat = catalog(testCase);
  switch (testCase.tipo) {
    case 'alta': return creation(testCase, cat, compat);
    case 'cambio': return change(testCase, cat, compat);
    case 'sesion': return session(testCase, cat, compat);
    case 'prompt': return { prompt: systemPrompt(cat, { compat, ...(testCase.ejemplos && { examples: testCase.ejemplos }) }) };
    case 'conversacion': return conversation(testCase, cat, compat);
    case 'reintento_conversacion': {
      const conv = new PacaiConversation({ catalog: cat, version: testCase.version, compat, model: async () => '' });
      const initial = conv.receiveAssistant(testCase.texto);
      const request = conv.prepareRetry()?.content ?? null;
      const applied = request === null || testCase.reintento === undefined ? [] : conv.receiveRetry(testCase.reintento);
      if (testCase.original !== undefined && compat !== '1.0') {
        const original = parse(testCase.original, cat, { version: testCase.version, compat });
        const final = conv.screens.toJSON().views;
        if (original.diagnostics.length || !original.nodes.length || final.length !== 1 ||
          JSON.stringify(final[0].nodes) !== JSON.stringify(original.nodes) || (final[0].version ?? '1.0') !== testCase.version) {
          throw new Error(`la vista final difiere del original: ${testCase.nombre}`);
        }
        const errors = request === null ? initial.flatMap((block) => block.errors) : applied.flatMap((block) => block.errors);
        if (errors.length || (request !== null) !== (testCase.reintento !== undefined)) {
          throw new Error(`recuperación incompleta: ${testCase.nombre}`);
        }
      }
      return { inicial: initial, peticion: request, aplicado: applied, pantallas: conv.screens.toJSON() };
    }
    case 'compatibilidad': return { lector10: splitMessage(testCase.texto, '1.0', { compat }), lector11: splitMessage(testCase.texto, '1.1', { compat }),
      catalogo: splitMessage(testCase.texto, cat, { compat }), sinCatalogo: splitMessage(testCase.texto, { compat }) };
    case 'stream_con_valla': {
      const stream = new PacaiStream(cat, { fenced: true, version: testCase.version, compat });
      const steps = testCase.trozos.map((chunk) => {
        const publishedNodes = stream.push(chunk);
        const { attrs, repairs, text } = stream.snapshot;
        return { publicados: publishedNodes, attrs, reparaciones: repairs, texto: text };
      });
      stream.close();
      return { pasos: steps, final: stream.snapshot };
    }
    case 'runtime_herramientas': return runtimeVector(testCase, cat, compat);
    case 'piezas_conversacion': return {
      linea_idioma: LANGUAGE_REMINDER,
      cabecera: screenHeader(testCase.vista, testCase.rev),
      pantalla: screenContext(testCase.vista, testCase.rev, testCase.lineas, '1.0', compat),
      acciones: testCase.acciones.map((a) => actionMessage(a.textos ?? [], a.data, a.rev_actual ?? null, a.pantalla ?? '')),
    };
    default: throw new Error(`tipo de caso desconocido: ${JSON.stringify(testCase)}`);
  }
}

export async function generateGroup(file: string, compat: ReaderCompatibility = '1.5') {
  const reference = compat === '1.5' ? REFERENCE_1_5 : compat === '1.4' ? REFERENCE_1_4 : compat === '1.3' ? REFERENCE_1_3 : compat === '1.2' ? REFERENCE_1_2
    : FILES_1_0.some((name) => name === basename(file)) ? REFERENCE_1_0 : REFERENCE_TS;
  const testCases: Case[] = JSON.parse(readFileSync(file, 'utf8'));
  const vectors = await Promise.all(testCases.map(async (testCase) => ({ ...testCase, esperado: await generate(testCase, compat) })));
  return { referencia: reference, vectores: vectors };
}

export function serializeGroup(group: Awaited<ReturnType<typeof generateGroup>>): string {
  return JSON.stringify(group, null, 1) + '\n';
}

async function main() {
  // Options in English; the old Spanish ones (--casos, --salida, --historico) still work.
  const { values } = parseArgs({ options: {
    cases: { type: 'string' },
    casos: { type: 'string' },
    output: { type: 'string' },
    salida: { type: 'string' },
    historical: { type: 'boolean', default: false },
    historico: { type: 'boolean', default: false },
    compat: { type: 'string' },
  } });
  const testCases = values.cases ?? values.casos ?? CASES;
  const output = values.output ?? values.salida;
  const historical = values.historical || values.historico;
  if (!output) throw new Error('Pass --output with a folder for the generated vectors.');
  const compat = values.compat ?? (historical ? '1.0' : '1.5');
  if (compat !== '1.0' && compat !== '1.2' && compat !== '1.3' && compat !== '1.4' && compat !== '1.5') throw new Error('Choose --compat 1.0, 1.2, 1.3, 1.4 or 1.5.');
  const ownCases = resolve(testCases) === resolve(CASES);
  const files = historical && values.compat === undefined ? FILES_1_0
    : !ownCases || compat === '1.5' ? jsonFiles(testCases) : compat === '1.0' ? HISTORICAL_FILES
      : compat === '1.2' ? FILES_1_2 : compat === '1.3' ? FILES_1_3 : FILES_1_4;
  const groups = await Promise.all(files.map(async (name) => ({
    name, data: await generateGroup(join(testCases, name), compat),
  })));
  mkdirSync(output, { recursive: true });
  for (const { name, data } of groups) {
    writeFileSync(join(output, name), serializeGroup(data), { flag: 'wx' });
    console.log(`${name}: ${data.vectores.length}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
