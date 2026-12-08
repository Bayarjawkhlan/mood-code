// The Lingui macro must run before the React Compiler, which babel-preset-expo adds when
// `experiments.reactCompiler` is on; Babel runs plugins before presets.
module.exports = (api) => {
  api.cache(true)
  return {
    presets: ['babel-preset-expo'],
    plugins: ['@lingui/babel-plugin-lingui-macro']
  }
}
