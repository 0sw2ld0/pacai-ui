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
