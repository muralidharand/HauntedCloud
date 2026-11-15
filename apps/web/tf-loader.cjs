// Turbopack loader: a .tf file becomes a module that exports its text. Used for the built-in houses' main.tf.
module.exports = function tfLoader(source) {
  return `export default ${JSON.stringify(String(source))};`
};
