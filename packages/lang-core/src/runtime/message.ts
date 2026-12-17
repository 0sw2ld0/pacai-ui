import { aplicarBloque, splitMessage, vistasDe } from '../lang/api.ts';
import type { MessagePart, Screens } from '../lang/api.ts';
import { BLOQUE_JSON, BLOQUE_PERDIDO, COPIA_PERDIDA, apartarPerdidos, esJson } from '../lang/perdidos.ts';
import { ampliada, parciales } from '../lang/parcial.ts';
import { partirConEstado } from '../lang/session.ts';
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
  const perdidas: RenderedMessagePart[] = [];
  vistasDe(screens).empezarRespuesta();
  const suelto = vistasDe(screens).cambioSuelto(text);
  const trozos: MessagePart[] = suelto ? [{ type: 'ui', ...suelto }]
    : splitMessage(text, screens.catalog, { version: screens.language, compat: screens.compat });
  // La valla del último bloque no se cerró: la respuesta se cortó y puede faltar parte de la pantalla.
  const abierto = !suelto && partirConEstado(text, true, screens.language === '1.1', true, screens.catalog, screens.compat).abierto;
  for (const part of trozos) {
    if (part.type === 'text') {
      const { partes } = parciales(screens.compat) ? apartarPerdidos(part.text, screens.catalog, (id) => vistasDe(screens).conoce(id))
        : { partes: [{ perdido: false, texto: part.text }] };
      for (const { perdido, texto } of partes) {
        if (perdido) {
          perdidas.push({ type: 'error', errors: [BLOQUE_PERDIDO], repairs: [] });
          parts.push(perdidas[perdidas.length - 1]);
        } else if (texto.trim()) parts.push({ type: 'text', text: texto });
      }
      continue;
    }
    if (!part.attrs.lang && ampliada(screens.compat) && esJson(part.lines.join('\n'))) {
      perdidas.push({ type: 'error', errors: [BLOQUE_JSON], repairs: [] });
      parts.push(perdidas[perdidas.length - 1]);
      continue;
    }
    const { data, errors, repairs } = aplicarBloque(screens, part.attrs, part.lines, false, abierto && part === trozos[trozos.length - 1]);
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
  const pantalla = parts.filter((p) => p.type === 'ui').pop();
  if (!perdidas.length || pantalla?.type !== 'ui') return parts;
  pantalla.repairs.push(COPIA_PERDIDA);
  return parts.filter((p) => !perdidas.includes(p));
}
