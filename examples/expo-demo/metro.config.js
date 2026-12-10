// Metro en el monorepo: la app vive en examples/expo-demo y los paquetes en packages/*.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

// Vigilar todo el monorepo (los paquetes del workspace y spec/catalogos) y buscar node_modules en la app y en la raíz,
// donde npm workspaces sube las dependencias.
config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];

// Los paquetes del workspace se leen desde su código TypeScript, sin compilarlos antes: así un cambio en
// packages/*/src se ve al momento, también en la web (que no usa la condición `react-native` de `exports`).
const SOURCES = {
  '@pacai-ui/lang-core': path.resolve(workspaceRoot, 'packages/lang-core/src/index.ts'),
  '@pacai-ui/react-shared': path.resolve(workspaceRoot, 'packages/react-shared/src/index.ts'),
  '@pacai-ui/react-native': path.resolve(workspaceRoot, 'packages/react-native/src/index.ts'),
};
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (SOURCES[moduleName]) return { type: 'sourceFile', filePath: SOURCES[moduleName] };
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
