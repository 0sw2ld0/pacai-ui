import type { Screens } from '@pacai-ui/lang-core';
import { useMessageParts } from '@pacai-ui/react-shared';
import { PacaiScreen } from './PacaiScreen.tsx';
import type { PacaiScreenProps } from './PacaiScreen.tsx';
import { useTheme } from './PacaiScreen.tsx';

export { parseMessage } from '@pacai-ui/lang-core';
export type { RenderedMessagePart as MessagePart } from '@pacai-ui/lang-core';

export interface PacaiMessageProps extends Omit<PacaiScreenProps, 'nodes' | 'view' | 'rev' | 'state' | 'version' | 'catalog' | 'partial' | 'defaultState'> {
  /** The model's whole message. */
  text: string;
  /** The message's id in the conversation. Without it, two messages with the same text (for example, two `undo`) are applied as one. */
  messageId?: string | number;
  /** The conversation's screens (`new Screens(catalog)`, one per conversation). */
  screens: Screens;
}

/**
 * A rendered model message: its text and its screens, each with its state. Each message is applied to `screens`
 * only once, in the order the messages are rendered.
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
