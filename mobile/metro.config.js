// Metro bundles ../shared (the decoders and schemas the server and web app use) straight
// from the repo. Its imports, such as zod, must resolve from this app's node_modules only:
// with the usual folder-by-folder lookup, shared/dist would find the repo root's
// node_modules, which Metro doesn't watch, and the bundle would fail. That's why
// disableHierarchicalLookup is on (expo-doctor flags it as unusual; it's deliberate).
const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const projectRoot = __dirname;
const sharedRoot = path.resolve(projectRoot, '../shared');

const config = getDefaultConfig(projectRoot);
config.watchFolders = [sharedRoot];
config.resolver.nodeModulesPaths = [path.resolve(projectRoot, 'node_modules')];
config.resolver.disableHierarchicalLookup = true;
// src/generated/google-notices.txt: about 1 MB of notices, read from a file when the screen
// that shows them opens, rather than parsed with the app's JavaScript at every start.
config.resolver.assetExts.push('txt');

// With that lookup off, a package can't find a dependency npm nested under it because the
// app needs another version at the top (Reanimated's semver 7, beside Babel's semver 6). When
// an import isn't found at the top, look in the node_modules folders above the importing file,
// stopping at this app's own node_modules (never the repo root's).
const appModules = path.resolve(projectRoot, 'node_modules');
config.resolver.resolveRequest = (context, moduleName, platform) => {
  try {
    return context.resolveRequest(context, moduleName, platform);
  } catch (err) {
    const nested = [];
    for (
      let dir = path.dirname(context.originModulePath);
      dir.startsWith(`${appModules}${path.sep}`);
      dir = path.dirname(dir)
    ) {
      nested.push(path.join(dir, 'node_modules'));
    }
    if (!nested.length) throw err;
    return context.resolveRequest(
      { ...context, nodeModulesPaths: [...nested, ...context.nodeModulesPaths] },
      moduleName,
      platform
    );
  }
};

module.exports = config;
