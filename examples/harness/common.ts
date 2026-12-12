// Lo que comparten los dos ejemplos: el catálogo, cómo se imprimen los eventos y la acción de prueba.
import { createCatalog } from '@pacai-ui/lang-core';
import type { ConversationEvent, PacaiConversation } from '@pacai-ui/lang-core';

export const catalog = createCatalog();   // los 12 componentes base; añade aquí los propios de tu app

export function print(event: ConversationEvent): void {
  if (event.type === 'text') process.stdout.write(event.delta);
  else if (event.type === 'retry') console.log('\n[solicitando una corrección de la pantalla]');
  else if (event.type === 'screen' && !event.partial) {
    console.log(`\n[pantalla ${event.update.view} rev ${event.update.rev}: ${event.update.op}]`);
    for (const error of event.errors) console.log(`[línea rechazada] ${error}`);
    for (const repair of event.repairs) console.log(`[reparación] ${repair}`);
  } else if (event.type === 'rejected') {
    console.log(`\n[pantalla rechazada: ${event.errors.join(' | ')}]`);
    for (const repair of event.repairs ?? []) console.log(`[reparación] ${repair}`);
  }
}

/** Pulsa el primer botón (o la primera fila de una tabla) de la última pantalla, como lo haría la app. */
export async function pressFirst(conv: PacaiConversation): Promise<void> {
  const view = conv.screens.last;
  const screen = view ? conv.screens.get(view) : undefined;
  if (!view || !screen) return;
  for (const node of Object.values(screen.nodes)) {
    for (const [event, spec] of Object.entries(node.events ?? {})) {
      const send = [spec].flat().find((a): a is { send: string } => 'send' in a);
      if (!send) continue;
      console.log(`\n> pulsa ${node.id} (${event} → ${send.send})`);
      await conv.act({ view, rev: screen.rev, node: node.id, event, name: send.send, values: {} }, { onEvent: print });
      return;
    }
  }
}
