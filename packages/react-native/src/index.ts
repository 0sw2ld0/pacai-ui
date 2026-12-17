export { PacaiScreen, resolveProps, MAX_DEPTH } from './PacaiScreen.tsx';
export type { PacaiScreenProps } from './PacaiScreen.tsx';
export { usePacaiStream, PacaiStream } from './usePacaiStream.ts';
export type { PacaiStreamOptions, PacaiStreamSnapshot } from './usePacaiStream.ts';
export { FenceSplitter } from './fence.ts';
export type { FenceEvent } from './fence.ts';
export { PacaiMessage, parseMessage } from './message.tsx';
export type { MessagePart, PacaiMessageProps } from './message.tsx';
export { BASE_COMPONENTS, CONTAINERS } from './components/index.ts';
// Sin `export * as`: el preset de Babel del CLI de React Native no lo transforma (el de Expo sí).
import * as PacaiComponentsBase from './components/index.ts';
export { PacaiComponentsBase };
export { actionSummary, cellText, isSafeImage, isSafeUrl, labelOf } from './actions.ts';
export { createTheme, darkTheme, defaultStrings, englishStrings, lightTheme, withAlpha } from './theme.ts';
export type { PacaiStrings, PacaiTheme, PacaiThemeOverride } from './theme.ts';
export type { PacaiAction, PacaiComponent, PacaiComponentProps, PacaiComponents, PacaiScreenApi } from './types.ts';

export { ToolTransportError } from '@pacai-ui/react-shared';
export type { PacaiRenderError, ToolCacheOptions, ToolProvider, ToolRequest } from '@pacai-ui/react-shared';
