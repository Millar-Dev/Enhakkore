// Lets the app use the repository's shared packages straight from source,
// without adding them to the root npm workspaces (the website and API builds
// stay exactly as they are).
const fs = require('fs');
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const root = path.resolve(__dirname, '../..');
const config = getDefaultConfig(__dirname);

const local = {
  '@enhakkore/shared': path.join(root, 'packages/shared/src'),
  '@enhakkore/api-client': path.join(root, 'packages/api-client/src'),
  '@enhakkore/design-tokens': path.join(root, 'packages/design-tokens/src'),
  '@enhakkore/design-tokens/themes': path.join(root, 'packages/design-tokens/src/themes'),
  '@enhakkore/design-tokens/redesign': path.join(root, 'packages/design-tokens/src/redesign'),
};

config.watchFolders = Object.values(local).filter((dir) => fs.existsSync(dir));
config.resolver.nodeModulesPaths = [path.join(__dirname, 'node_modules')];
config.resolver.extraNodeModules = local;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (local[moduleName]) {
    // A folder's index, or a single file.
    const file = fs.existsSync(local[moduleName]) ? path.join(local[moduleName], 'index.ts') : `${local[moduleName]}.ts`;
    return context.resolveRequest(context, file, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

// expo-sqlite's web worker imports its .wasm file. The chat store is not used
// on web (src/core/storage/chatDb.ts returns early there), but web exports,
// used for screenshots and checks, cannot bundle without this.
config.resolver.assetExts.push('wasm');

module.exports = config;
