// What the two examples share: the catalog, how events are printed and the test action.
import { createCatalog } from '@pacai-ui/lang-core';
import type { ConversationEvent, PacaiConversation } from '@pacai-ui/lang-core';

export const catalog = createCatalog();   // the 12 base components; add your app's custom components here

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

/** Presses the first button (or the first row of a table) on the last screen, as the app would. */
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
