const { readFileSync } = require("node:fs");
const { transformSync } = require("@babel/core");
const plugin = require("../../scripts/babel/release-console.cjs");

const fixtures = JSON.parse(readFileSync(0, "utf8"));
const output = fixtures.map(
  ([code, filename = "app/routine-console.ts"]) =>
    transformSync(code, {
      filename,
      configFile: false,
      babelrc: false,
      parserOpts: { allowReturnOutsideFunction: true },
      plugins: [plugin],
    }).code,
);
process.stdout.write(JSON.stringify(output));
