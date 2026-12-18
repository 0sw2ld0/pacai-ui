// Metro in the monorepo: the app lives in examples/rn-cli-demo and the packages in packages/*.
const path = require('path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

// Workspace packages are read from their TypeScript source, without building them first.
const SOURCES = {
  '@pacai-ui/lang-core': path.resolve(workspaceRoot, 'packages/lang-core/src/index.ts'),
  '@pacai-ui/react-shared': path.resolve(workspaceRoot, 'packages/react-shared/src/index.ts'),
  '@pacai-ui/react-native': path.resolve(workspaceRoot, 'packages/react-native/src/index.ts'),
};

const config = {
  // Watch the whole monorepo and look for node_modules in the app and at the root, where npm workspaces hoists deps.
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
