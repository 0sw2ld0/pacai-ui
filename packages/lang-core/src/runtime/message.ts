import { applyBlock, splitMessage, vistasDe } from '../lang/api.ts';
import type { MessagePart, Screens } from '../lang/api.ts';
import { JSON_BLOCK, LOST_BLOCK, LOST_COPY, separateLost, isJson } from '../lang/perdidos.ts';
import { extended, partials } from '../lang/parcial.ts';
import { splitWithState } from '../lang/session.ts';
import type { LanguageVersion, ScreenState, UINode } from '../types.ts';

export type RenderedMessagePart =
  | { type: 'text'; text: string }
  | {
    type: 'ui';
    version?: LanguageVersion;
    view: string;
    rev: number;
    /** The whole screen after applying the block (a change is merged with what was already in `screens`). */
    nodes: Record<string, UINode>;
    state: ScreenState;
    alt?: string;
    errors: string[];
    repairs: string[];
  }
  | { type: 'error'; errors: string[]; repairs: string[] };

/**
 * A complete model message, split into its parts: the text and each screen. It goes through `splitMessage` and
 * `Screens`, which keeps the screens of the conversation: with the same `screens` for every message, a block with a
 * `view=` that already exists is a change to that screen.
 */
export function parseMessage(text: string, screens: Screens): RenderedMessagePart[] {
  const parts: RenderedMessagePart[] = [];
  const lostParts: RenderedMessagePart[] = [];
  vistasDe(screens).startReply();
  const stray = vistasDe(screens).strayChange(text);
  const chunks: MessagePart[] = stray ? [{ type: 'ui', ...stray }]
    : splitMessage(text, screens.catalog, { version: screens.language, compat: screens.compat });
  // The fence of the last block was not closed: the reply was cut and part of the screen may be missing.
  const open = !stray && splitWithState(text, true, screens.language === '1.1', true, screens.catalog, screens.compat).abierto;
  for (const part of chunks) {
    if (part.type === 'text') {
      const { parts: partes } = partials(screens.compat) ? separateLost(part.text, screens.catalog, (id) => vistasDe(screens).knows(id))
        : { parts: [{ lost: false, texto: part.text }] };
      for (const { lost: lost, texto: text } of partes) {
        if (lost) {
          lostParts.push({ type: 'error', errors: [LOST_BLOCK], repairs: [] });
          parts.push(lostParts[lostParts.length - 1]);
        } else if (text.trim()) parts.push({ type: 'text', text: text });
      }
      continue;
    }
    if (!part.attrs.lang && extended(screens.compat) && isJson(part.lines.join('\n'))) {
      lostParts.push({ type: 'error', errors: [JSON_BLOCK], repairs: [] });
      parts.push(lostParts[lostParts.length - 1]);
      continue;
    }
    const { data, errors, repairs } = applyBlock(screens, part.attrs, part.lines, false, open && part === chunks[chunks.length - 1]);
    const current = data ? screens.get(data.view) : undefined;
    if (!data || !current) {
      parts.push({ type: 'error', errors, repairs });
      continue;
    }
    parts.push({
      type: 'ui', view: data.view, rev: current.rev, nodes: { ...current.nodes }, state: { ...current.state },
      ...(data.version && { version: data.version }), ...(data.alt !== undefined && { alt: data.alt }), errors, repairs,
    });
  }
  const screen = parts.filter((p) => p.type === 'ui').pop();
  if (!lostParts.length || screen?.type !== 'ui') return parts;
  screen.repairs.push(LOST_COPY);
  return parts.filter((p) => !lostParts.includes(p));
}
