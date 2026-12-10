// Metro en el monorepo: la app vive en examples/rn-cli-demo y los paquetes en packages/*.
const path = require('path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

// Los paquetes del workspace se leen desde su código TypeScript, sin compilarlos antes.
const SOURCES = {
  '@pacai-ui/lang-core': path.resolve(workspaceRoot, 'packages/lang-core/src/index.ts'),
  '@pacai-ui/react-shared': path.resolve(workspaceRoot, 'packages/react-shared/src/index.ts'),
  '@pacai-ui/react-native': path.resolve(workspaceRoot, 'packages/react-native/src/index.ts'),
};

const config = {
  // Vigilar todo el monorepo y buscar node_modules en la app y en la raíz, donde npm workspaces sube las dependencias.
  watchFolders: [workspaceRoot],
  resolver: {
    nodeModulesPaths: [path.resolve(projectRoot, 'node_modules'), path.resolve(workspaceRoot, 'node_modules')],
    resolveRequest: (context, moduleName, platform) => {
      if (SOURCES[moduleName]) return { type: 'sourceFile', filePath: SOURCES[moduleName] };
      return context.resolveRequest(context, moduleName, platform);
    },
  },
};

module.exports = mergeConfig(getDefaultConfig(projectRoot), config);
