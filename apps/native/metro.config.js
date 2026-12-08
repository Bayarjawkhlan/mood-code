// Do not add watchFolders, nodeModulesPaths, extraNodeModules or disableHierarchicalLookup: Expo's default config already
// handles the pnpm monorepo and pins autolinked native modules to one copy (react, react-native, reanimated).
const { getDefaultConfig } = require('expo/metro-config')
const { wrapWithReanimatedMetroConfig } = require('react-native-reanimated/metro-config')

const config = getDefaultConfig(__dirname)

config.transformer.babelTransformerPath = require.resolve('@lingui/metro-transformer/expo')
config.resolver.sourceExts = [...config.resolver.sourceExts, 'po', 'pot']

module.exports = wrapWithReanimatedMetroConfig(config)
