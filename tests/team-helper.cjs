const ts = require('typescript');
const fs = require('node:fs');
function load(name, mocks = {}) {
  const code = ts.transpileModule(
    fs.readFileSync('src/' + name + '.ts', 'utf8'),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
      },
    },
  ).outputText;
  const api = {};
  new Function('require', 'exports', code)(
    (id) => mocks[id] || require(id),
    api,
  );
  return api;
}
const team = load('lib/team');
const payment = load('lib/team-payment', { './team': team });
module.exports = { ...team, ...payment, load };
