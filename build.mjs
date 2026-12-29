import * as esbuild from "esbuild";
import { componentize } from "componentize-qjs";
import fs from "node:fs";
import { execFileSync } from "node:child_process";

const [entry = "src/plugin.ts", out = "build/lanterncord.wasm", custom] = process.argv.slice(2);
let witPath = custom;

if (!witPath) {
  witPath = "build/wit";
  fs.rmSync(witPath, { recursive: true, force: true });
  fs.cpSync("node_modules/@pumpkinmc/pumpkin-api-ts/wit/v0.2", witPath, { recursive: true });
  fs.cpSync("wit-deps", `${witPath}/deps`, { recursive: true });
  const file = `${witPath}/plugin.wit`;
  fs.writeFileSync(file, fs.readFileSync(file, "utf8")
    .replace("import attributes;", "import wasi:http/client@0.3.0;\n    import wasi:filesystem/preopens@0.3.0;\n    import wasi:clocks/system-clock@0.3.0;\n    import attributes;"));
}

const js = await esbuild.build({
  entryPoints: [entry], bundle: true, write: false, format: "esm", target: "es2022",
  external: ["pumpkin:*", "wasi:*"],
});
const { component } = await componentize({
  worldName: "plugin", witPath, jsSource: js.outputFiles[0].text,
  optSize: true, sync: false, minify: true,
});
fs.mkdirSync("build", { recursive: true });
const raw = "build/raw.wasm";
fs.writeFileSync(raw, component);
execFileSync(process.env.WASM_TOOLS || "wasm-tools",
  ["compose", "-d", "wasi-stub.wasm", raw, "-o", out], { stdio: ["ignore", "ignore", "inherit"] });
fs.rmSync(raw);
console.log(`Built ${out}`);
