import { Platform } from 'react-native';
import { createTheme as sharedTheme, darkTheme as sharedDark, lightTheme as sharedLight } from '@pacai-ui/react-shared';
import type { PacaiTheme, PacaiThemeOverride } from '@pacai-ui/react-shared';

export { defaultStrings, englishStrings, withAlpha } from '@pacai-ui/react-shared';
export type { PacaiStrings, PacaiTheme, PacaiThemeOverride } from '@pacai-ui/react-shared';

const monoFontFamily = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }) ?? 'monospace';
export const lightTheme = sharedTheme({ monoFontFamily }, sharedLight);
export const darkTheme = sharedTheme({ monoFontFamily }, sharedDark);

export function createTheme(override: PacaiThemeOverride = {}, from: PacaiTheme = lightTheme): PacaiTheme {
  return sharedTheme(override, from);
}
