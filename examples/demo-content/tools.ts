import { createCatalog, Screens } from '@pacai-ui/lang-core';
import type { Json, ToolProvider } from '@pacai-ui/lang-core';

const string = { type: 'string' };
const object = (properties: Record<string, unknown>) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});

export const ticketCatalog = createCatalog({ tools: {
  listar_tickets: {
    kind: 'query', description: 'Consulta los tickets por estado.',
    inputSchema: object({ estado: { enum: ['abierto', 'cerrado', 'todos'] } }),
    outputSchema: { type: 'array', items: object({ id: string, titulo: string, estado: string }) },
  },
  cerrar_ticket: {
    kind: 'mutation', description: 'Cierra el ticket seleccionado.',
    inputSchema: object({ id: string }), outputSchema: object({ cerrado: { const: true } }),
    invalidates: ['listar_tickets'],
  },
} });

export const ticketMessage = [
  '```pacai-ui-lang-1.1 view=tickets',
  'root Stack gap=medium',
  '  estado Select "Estado de los tickets" name=estado options=[{"value":"abierto","label":"Abiertos"},{"value":"cerrado","label":"Cerrados"},{"value":"todos","label":"Todos"}]',
  '  nota Text "Pulsa el id de una fila para cerrar el ticket." style=caption',
  '  tickets Table columns=[{"key":"id","label":"Ticket"},{"key":"titulo","label":"Título"},{"key":"estado","label":"Estado"}] rows={"tool":"listar_tickets","args":{"estado":"$estado"}} @row_press={"call":"cerrar_ticket","fromItem":{"id":"id"}}',
  '```',
].join('\n');

export function createTicketDemo() {
  const records = [
    { id: 'T-301', titulo: 'Actualizar dirección', estado: 'abierto' },
    { id: 'T-302', titulo: 'Restablecer contraseña', estado: 'abierto' },
    { id: 'T-303', titulo: 'Consultar factura', estado: 'cerrado' },
  ];
  const receipts = new Map<string, Json>();
  let fail = false;
  const provider: ToolProvider = async ({ name, args, signal, callId }) => {
    await new Promise<void>((resolve, reject) => {
      const abort = () => {
        clearTimeout(timer);
        reject(new Error('Consulta cancelada'));
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', abort);
        resolve();
      }, 180);
      if (signal.aborted) abort();
      else signal.addEventListener('abort', abort, { once: true });
    });
    if (name === 'listar_tickets') {
      if (fail) {
        fail = false;
        throw new Error('Error simulado al consultar tickets.');
      }
      return records.filter(({ estado: state }) => args.estado === 'todos' || args.estado === state).map((record) => ({ ...record }));
    }
    if (name !== 'cerrar_ticket') throw new Error('Herramienta desconocida.');
    const result = receipts.get(callId);
    if (result) return result;
    const ticket = records.find(({ id }) => id === args.id);
    if (!ticket) throw new Error('El ticket no existe.');
    ticket.estado = 'cerrado';
    const receipt = { cerrado: true };
    receipts.set(callId, receipt);
    return receipt;
  };
  const screens = new Screens(ticketCatalog);
  const { data, errors } = screens.apply({ lang: true, lang11: true, view: 'tickets' }, ticketMessage.split('\n').slice(1, -1));
  if (!data || errors.length) throw new Error(errors.join('\n'));
  return { provider, update: data, failNext: () => { fail = true; } };
}
