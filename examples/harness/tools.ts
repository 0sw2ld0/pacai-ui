import { PacaiConversation, ToolRuntime } from '@pacai-ui/lang-core';
import type { ToolCall } from '@pacai-ui/lang-core';
import { createTicketDemo, ticketCatalog, ticketMessage } from '../demo-content/tools.ts';

const demo = createTicketDemo();
const conversation = new PacaiConversation({ catalog: ticketCatalog, model: async () => ticketMessage });
const { applied } = await conversation.say('Muestra los tickets abiertos.');
const update = applied[0]?.data;
if (update?.version !== '1.1') throw new Error('No se aplicó una vista 1.1.');
const node = update.nodes.find((entry) => entry.id === 'tickets')!;
const state = { estado: 'abierto' };
const runtime = new ToolRuntime(ticketCatalog.tools, demo.provider);

function nextResult(waitForRefresh = false) {
  let requested = !waitForRefresh;
  return new Promise<unknown>((resolve, reject) => {
    const stop = runtime.subscribe(() => {
      const query = runtime.getSnapshot().queries[node.id];
      if (query?.status === 'loading') requested = true;
      if (!requested) return;
      if (query?.status === 'ready') {
        stop();
        resolve(query.value);
      } else if (query?.status === 'error') {
        stop();
        reject(new Error(query.message));
      }
    });
  });
}

try {
  const first = nextResult();
  runtime.update(update.nodes, state, { view: update.view, rev: update.rev });
  console.log('Antes:', await first);
  const refreshed = nextResult(true);
  await runtime.call(node, 'row_press', node.events!.row_press as ToolCall, state, { id: 'T-301' });
  console.log('Después:', await refreshed);
  console.log(conversation.prepareUser('¿Cómo actualiza sus datos esta vista?')[0].content);
} finally {
  runtime.dispose();
}
