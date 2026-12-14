import type { Screens } from '@pacai-ui/lang-core';
import { useMessageParts } from '@pacai-ui/react-shared';
import { PacaiScreen } from './PacaiScreen.tsx';
import type { PacaiScreenProps } from './PacaiScreen.tsx';
import { useTheme } from './PacaiScreen.tsx';

export { parseMessage } from '@pacai-ui/lang-core';
export type { RenderedMessagePart as MessagePart } from '@pacai-ui/lang-core';

export interface PacaiMessageProps extends Omit<PacaiScreenProps, 'nodes' | 'view' | 'rev' | 'state' | 'version' | 'catalog' | 'partial' | 'defaultState'> {
  /** El mensaje entero del modelo. */
  text: string;
  /** El id del mensaje en la conversación. Sin él, dos mensajes con el mismo texto (por ejemplo, dos `undo`) se aplican como uno. */
  messageId?: string | number;
  /** Las pantallas de la conversación (`new Screens(catalog)`, una por conversación). */
  screens: Screens;
}

/**
 * Un mensaje del modelo dibujado: su texto y sus pantallas, cada una con su estado. Cada mensaje se aplica a `screens`
 * una sola vez, en el orden en que se dibujan los mensajes.
 */
export function PacaiMessage({ text, messageId, screens, ...screenProps }: PacaiMessageProps) {
  const parts = useMessageParts(text, screens, messageId);
  const { colors } = useTheme(screenProps.theme);
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      {parts.map((part, i) => {
        if (part.type === 'text') return <p key={i} style={{ color: colors.text, fontSize: 15, margin: 0, whiteSpace: 'pre-wrap' }}>{part.text.trim()}</p>;
        if (part.type === 'error') {
          return <p key={i} role="alert" style={{ color: colors.danger, fontSize: 13, whiteSpace: 'pre-wrap' }}>{part.errors.join('\n')}</p>;
        }
        return (
          <PacaiScreen key={`${part.view}-${i}`} {...screenProps} nodes={part.nodes} defaultState={part.state} version={part.version}
            catalog={screens.catalog}
            view={part.view} rev={part.rev} accessibilityLabel={part.alt} />
        );
      })}
    </div>
  );
}
