// Una cifra sin clave sobre una pieza con valor (spec/ui-lang-1.5.md, «Una cifra sin clave»).
import { expect, it } from 'vitest';
import { PacaiConversation, applyChange, createCatalog, parse } from '../src/index.ts';
import type { ReaderCompatibility } from '../src/index.ts';

const texto = { type: 'string' };
const catalog = createCatalog({ components: {
  Saldo: { positional: 'label', props: { type: 'object', required: ['label', 'value'], additionalProperties: false,
    properties: { label: texto, value: { type: 'number' }, tone: texto } } },
  Cifra: { positional: 'label', props: { type: 'object', required: ['label', 'value'], additionalProperties: false,
    properties: { label: texto, value: texto, detail: texto } } },
} });
const PANTALLA = `root Stack
  saldo Saldo "Saldo disponible" value=4820.5 tone=info
  ventas Cifra "Ventas" value="S/ 1,284" detail="12 % más"
  anio Saldo "2025" value=10
  nota Text "Hola"
  resumen Card "Resumen" subtitle="Hoy"
  monto Input "Monto" name=monto kind=number
`;
const base = () => Object.fromEntries(parse(PANTALLA, catalog).nodes.map((n) => [n.id, n]));
const cambia = (linea: string, compat?: ReaderCompatibility) => applyChange(base(), linea, catalog, { compat });

it.each([
  ['saldo 4345.5', 'saldo value=4345.5', 'saldo label="4345.5"'],
  ['saldo "4345.5"', 'saldo value=4345.5', 'saldo label="4345.5"'],
  ['saldo "4345.5" tone=warning', 'saldo value=4345.5', 'saldo label="4345.5"'],
  ['ventas "S/ 1,300"', 'ventas value="S/ 1,300"', 'ventas label="S/ 1,300"'],
  ['ventas 1,300', 'ventas value="1,300"', 'ventas label="1,300"'],
])('%s no pisa el nombre: se pide con las dos formas', (linea, valor, nombre) => {
  const cambio = cambia(linea);
  expect(cambio.ok).toBe(false);
  if (cambio.ok) return;
  expect(cambio.diagnostics).toHaveLength(1);
  expect(cambio.diagnostics[0]).toMatchObject({ line: 1, message: expect.stringContaining(valor) });
  expect(cambio.diagnostics[0]!.message).toContain(nombre);
  for (const buena of [valor, nombre]) expect(cambia(buena).ok).toBe(true);
});

it.each([
  ['anio "2026"', 'anio', { label: '2026', value: 10 }],                        // el nombre ya era una cifra
  ['saldo "Saldo 2026"', 'saldo', { label: 'Saldo 2026', value: 4820.5 }],
  ['saldo "2026" value=9', 'saldo', { label: '2026', value: 9 }],                // el valor va dicho
  ['saldo label="2026"', 'saldo', { label: '2026', value: 4820.5 }],
  ['nota "12"', 'nota', { text: '12' }],
  ['nota 12', 'nota', { text: '12' }],
  ['resumen "2026"', 'resumen', { title: '2026', subtitle: 'Hoy' }],             // no hay ningún valor que cambiar
  ['monto "20"', 'monto', { label: '20' }],
])('%s cambia el texto', (linea, id, props) => {
  const cambio = cambia(linea);
  expect(cambio.ok && cambio.nodes.find((n) => n.id === id)!.props).toMatchObject(props);
});

it('hasta la 1.4 se lee como antes', () => {
  for (const compat of ['1.0', '1.2', '1.3', '1.4'] as const) {
    const cambio = cambia('saldo 4345.5', compat);
    if (cambio.ok) expect(cambio.nodes.find((n) => n.id === 'saldo')!.props).toMatchObject({ label: 'Saldo disponible', value: 4820.5 });
  }
  const cambio = cambia('saldo "4345.5"', '1.4');
  expect(cambio.ok && cambio.nodes.find((n) => n.id === 'saldo')!.props).toMatchObject({ label: '4345.5', value: 4820.5 });
});

const bloque = (lineas: string) => '```pacai-ui-lang view=v\n' + lineas + '\n```';
it.each([
  ['la corrige', 'saldo value=4345.5', { label: 'Saldo disponible', value: 4345.5 }],
  ['insiste con el nombre', 'saldo label="4345.5"', { label: '4345.5', value: 4820.5 }],
  ['repite lo mismo', 'saldo 4345.5', { label: 'Saldo disponible', value: 4820.5 }],
  ['no contesta', '', { label: 'Saldo disponible', value: 4820.5 }],
])('la corrección: el modelo %s', async (_, respuesta, props) => {
  const respuestas = [bloque(PANTALLA), bloque('saldo 4345.5'), bloque(respuesta)];
  const conv = new PacaiConversation({ catalog, model: async () => respuestas.shift()! });
  await conv.say('Mi saldo.');
  const turno = await conv.say('Ahora es 4345.5.');
  expect(turno.retry?.request).toContain('saldo value=4345.5');
  expect(conv.screens.get('v')!.nodes.saldo!.props).toMatchObject(props);
});
