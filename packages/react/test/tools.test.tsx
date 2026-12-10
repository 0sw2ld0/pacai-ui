import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createCatalog, parse } from '@pacai-ui/lang-core';
import type { Json, ToolProvider } from '@pacai-ui/lang-core';
import { PacaiScreen, ToolTransportError } from '../src/index.ts';

afterEach(cleanup);
const str = { type: 'string' };
const input = (name: string) => ({ type: 'object', properties: { [name]: str }, required: [name], additionalProperties: false });
const catalog = createCatalog({ tools: {
  tickets: { kind: 'query', description: 'Consulta', inputSchema: input('status'), outputSchema: { type: 'array' } },
  cerrar: { kind: 'mutation', description: 'Cierra', inputSchema: input('id'), outputSchema: true, invalidates: ['tickets'] },
} });
const nodes = parse([
  'root Stack',
  '  estado Select "Estado" name=status options=[{"value":"open","label":"Abiertos"},{"value":"closed","label":"Cerrados"}]',
  '  tabla Table columns=[{"key":"id","label":"Ticket"}] rows={"tool":"tickets","args":{"status":"$status"}} @row_press={"call":"cerrar","fromItem":{"id":"id"}}',
].join('\n'), catalog, '1.1').nodes;

it('consulta al finalizar la revisión, filtra por Select y refresca un cierre de resultado desconocido', async () => {
  let closed = false;
  const provider = vi.fn<ToolProvider>(async ({ name, args }): Promise<Json> => {
    if (name === 'cerrar') {
      closed = true;
      throw new ToolTransportError();
    }
    return args.status === 'closed' ? [{ id: 'T-2' }] : closed ? [] : [{ id: 'T-1' }];
  });
  const props = { nodes, catalog, version: '1.1' as const, toolProvider: provider, defaultState: { status: 'open' } };
  const { rerender } = render(<PacaiScreen {...props} partial />);
  expect(provider).not.toHaveBeenCalled();
  rerender(<PacaiScreen {...props} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Ticket: T-1' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Resultado desconocido');
  await waitFor(() => expect(provider).toHaveBeenCalledTimes(3));
  expect(provider.mock.calls[1][0]).toMatchObject({ kind: 'mutation', args: { id: 'T-1' }, callId: expect.any(String) });
  fireEvent.change(screen.getByRole('combobox', { name: 'Estado' }), { target: { value: '1' } });
  expect(await screen.findByRole('button', { name: 'Ticket: T-2' })).toBeTruthy();
  expect(provider.mock.calls[3][0].args).toEqual({ status: 'closed' });
});

it('muestra el error de consulta y permite reintentar', async () => {
  const provider = vi.fn<ToolProvider>().mockRejectedValueOnce(new Error('Sin conexión')).mockResolvedValueOnce([{ id: 'T-3' }]);
  render(<PacaiScreen nodes={nodes} catalog={catalog} version="1.1" defaultState={{ status: 'open' }} toolProvider={provider} />);
  expect((await screen.findByRole('alert')).textContent).toBe('Sin conexión');
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar consulta' }));
  expect(await screen.findByRole('button', { name: 'Ticket: T-3' })).toBeTruthy();
});

it('consulta sin el argumento cuando el Select vuelve a Todos', async () => {
  const optional = createCatalog({ tools: { tickets: { ...catalog.tools.tickets, inputSchema: {
    ...input('status'), properties: { status: { enum: ['open', 'closed'] } }, required: [],
  } } } });
  const parsed = parse([
    'root Stack',
    '  estado Select "Estado" name=status options=[{"value":"","label":"Todos"},{"value":"open","label":"Abiertos"}]',
    '  tabla Table columns=[{"key":"id","label":"Ticket"}] rows={"tool":"tickets","args":{"status":{"$":"status"}}}',
  ].join('\n'), optional, '1.1');
  expect(parsed.diagnostics).toEqual([]);
  const provider = vi.fn<ToolProvider>(async ({ args }) => [{ id: args.status === 'open' ? 'Abierto' : 'Todos los tickets' }]);
  render(<PacaiScreen nodes={parsed.nodes} catalog={optional} version="1.1" defaultState={{ status: 'open' }} toolProvider={provider} />);
  await screen.findByText('Abierto');
  fireEvent.change(screen.getByRole('combobox', { name: 'Estado' }), { target: { value: '0' } });
  await screen.findByText('Todos los tickets');
  expect(provider.mock.calls.map(([r]) => r.args)).toEqual([{ status: 'open' }, {}]);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('envía el nombre de argumento del proveedor al pulsar con un Select de nombre distinto', async () => {
  const mapped = parse([
    'root Stack',
    '  selected Select "Selección" name=asignado_a options=[{"value":"T-1"},{"value":"T-2"}]',
    '  close Button "Cerrar selección" @press={"call":"cerrar","with":{"id":"asignado_a"}}',
  ].join('\n'), catalog, '1.1');
  expect(mapped.diagnostics).toEqual([]);
  const provider = vi.fn<ToolProvider>().mockResolvedValue(true);
  render(<PacaiScreen nodes={mapped.nodes} catalog={catalog} version="1.1" toolProvider={provider} />);
  fireEvent.change(screen.getByRole('combobox', { name: 'Selección' }), { target: { value: '1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar selección' }));
  await waitFor(() => expect(provider).toHaveBeenCalledTimes(1));
  expect(provider.mock.calls[0][0]).toMatchObject({ name: 'cerrar', args: { id: 'T-2' } });
});

it('conserva consultas y mutación al cambiar un proveedor en línea y usa el último para refrescar', async () => {
  let close!: (value: Json) => void;
  const mutation = new Promise<Json>((resolve) => { close = resolve; });
  const first = vi.fn<ToolProvider>();
  first.mockResolvedValueOnce([{ id: 'T-1' }]).mockReturnValueOnce(mutation);
  const latest = vi.fn<ToolProvider>().mockResolvedValue([{ id: 'T-2' }]);
  const props = { nodes, catalog, version: '1.1' as const, defaultState: { status: 'open' } };
  const { rerender } = render(<PacaiScreen {...props} toolProvider={(req) => first(req)} />);
  const button = await screen.findByRole<HTMLButtonElement>('button', { name: 'Ticket: T-1' });
  rerender(<PacaiScreen {...props} toolProvider={(req) => first(req)} />);
  expect(first).toHaveBeenCalledTimes(1);
  fireEvent.click(button);
  const sent = first.mock.calls[1][0];
  rerender(<PacaiScreen {...props} toolProvider={(req) => latest(req)} />);
  expect(sent.signal.aborted).toBe(false);
  expect(button.disabled).toBe(true);
  fireEvent.click(button);
  expect(latest).not.toHaveBeenCalled();
  expect(first.mock.calls.filter(([request]) => request.kind === 'mutation')).toHaveLength(1);
  close(true);
  expect(await screen.findByRole('button', { name: 'Ticket: T-2' })).toBeTruthy();
  expect(latest.mock.calls.map(([request]) => request.kind)).toEqual(['query']);
});

it('mantiene un indicador durante la mutación anterior sin aplicar su error al nodo de la revisión nueva', async () => {
  let fail!: (error: Error) => void;
  const provider = vi.fn<ToolProvider>().mockResolvedValueOnce([{ id: 'T-1' }])
    .mockReturnValueOnce(new Promise<Json>((_, reject) => { fail = reject; }));
  const props = { nodes, catalog, version: '1.1' as const, toolProvider: provider, defaultState: { status: 'open' } };
  const { rerender } = render(<PacaiScreen {...props} rev={1} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Ticket: T-1' }));
  rerender(<PacaiScreen {...props} rev={2} />);
  const button = await screen.findByRole<HTMLButtonElement>('button', { name: 'Ticket: T-1' });
  expect(button.disabled).toBe(true);
  expect(screen.getByRole('status').textContent).toBe('Guardando…');
  fail(new Error('Error de la revisión anterior'));
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Ticket: T-1' }).disabled).toBe(false));
  expect(screen.queryByRole('alert')).toBeNull();
});

it('sólo vuelve a consultar resultados cacheados al cambiar toolSession', async () => {
  const provider = vi.fn<ToolProvider>().mockResolvedValueOnce([{ id: 'T-1' }]).mockResolvedValueOnce([{ id: 'T-2' }]);
  const props = { nodes, catalog, version: '1.1' as const, defaultState: { status: 'open' } };
  const { rerender } = render(<PacaiScreen {...props} toolProvider={(req) => provider(req)} toolSession="a" />);
  await screen.findByRole('button', { name: 'Ticket: T-1' });
  rerender(<PacaiScreen {...props} toolProvider={(req) => provider(req)} toolSession="a" rev={2} />);
  expect(provider).toHaveBeenCalledTimes(1);
  rerender(<PacaiScreen {...props} toolProvider={(req) => provider(req)} toolSession="b" rev={2} />);
  expect(await screen.findByRole('button', { name: 'Ticket: T-2' })).toBeTruthy();
  expect(provider).toHaveBeenCalledTimes(2);
});
