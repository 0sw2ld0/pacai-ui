import { splitMessage, vistasDe } from '../lang/api.ts';
import type { MessagePart, Screens } from '../lang/api.ts';
import type { LanguageVersion, ScreenState, UINode } from '../types.ts';

export type RenderedMessagePart =
  | { type: 'text'; text: string }
  | {
    type: 'ui';
    version?: LanguageVersion;
    view: string;
    rev: number;
    /** La pantalla entera tras aplicar el bloque (un cambio se mezcla con lo que ya había en `screens`). */
    nodes: Record<string, UINode>;
    state: ScreenState;
    alt?: string;
    errors: string[];
    repairs: string[];
  }
  | { type: 'error'; errors: string[]; repairs: string[] };

/**
 * Un mensaje ya entero del modelo, en sus partes: el texto y cada pantalla. Pasa por `splitMessage` y `Screens`, que
 * guarda las pantallas de la conversación: con el mismo `screens` en cada mensaje, un bloque con un `view=` que ya
 * existe es un cambio sobre esa pantalla.
 */
export function parseMessage(text: string, screens: Screens): RenderedMessagePart[] {
  const parts: RenderedMessagePart[] = [];
  vistasDe(screens).empezarRespuesta();
  const suelto = vistasDe(screens).cambioSuelto(text);
  const trozos: MessagePart[] = suelto ? [{ type: 'ui', ...suelto }]
    : splitMessage(text, screens.catalog, { version: screens.language, compat: screens.compat });
  for (const part of trozos) {
    if (part.type === 'text') {
      if (part.text.trim()) parts.push({ type: 'text', text: part.text });
      continue;
    }
    const { data, errors, repairs } = screens.apply(part.attrs, part.lines);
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
  return parts;
}
