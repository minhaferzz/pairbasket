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

module.exports = config;
