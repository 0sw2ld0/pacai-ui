// Metro in the monorepo: the app lives in examples/expo-demo and the packages in packages/*.
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

const config = getDefaultConfig(projectRoot);

// Watch the whole monorepo (the workspace packages and spec/catalogos) and look for node_modules in the app and at the
// root, where npm workspaces hoists the dependencies.
config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];

// The workspace packages are read from their TypeScript source, without compiling them first: that way a change in
// packages/*/src shows up at once, also on the web (which does not use the `react-native` condition of `exports`).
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
