import { mkdir, readFile, writeFile } from "node:fs/promises";
import { build, transform } from "esbuild";

// Build the *same* bootstrap as the hosted game, including the asynchronous
// save lock before importing main. No file:// module requests or remote fonts.
const { outputFiles } = await build({
  entryPoints: ["src/bootstrap.ts"],
  platform: "browser",
  format: "iife",
  target: "es2020",
  bundle: true,
  minify: true,
  write: false,
});
const read = (file) => readFile(file, "utf8");
let html = await read("index.html");
html = html.replace(/<link [^>]*(?:fonts\.|manifest\.webmanifest)[^>]*>\n/g, "");
for (const [, file] of html.matchAll(/<link rel="stylesheet" href="\/(src\/[^"?]+\.css)">/g)) {
  const { code } = await transform(await read(file), { loader: "css", minify: true });
  html = html.replace(`<link rel="stylesheet" href="/${file}">`, () => `<style>${code}</style>`);
}
for (const name of ["icon.svg", "wordmark.svg"]) {
  const base64 = (await readFile(`public/${name}`)).toString("base64");
  html = html.replaceAll(`./${name}`, `data:image/svg+xml;base64,${base64}`);
}
const entry = '<script type="module" src="/src/bootstrap.ts"></script>';
if (!html.includes(entry) || /<(script|link|img) [^>]*(src|href)="(?!data:)(?!\/src\/bootstrap\.ts)/.test(html)) {
  throw new Error("Offline build has an unbundled asset or missing entry");
}
const code = outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
html = html.replace(entry, () => `<script>${code}</script>`);
await mkdir(".artifacts", { recursive: true });
await writeFile(".artifacts/Ridge-Run.html", html);
console.log(`.artifacts/Ridge-Run.html · ${Math.ceil(Buffer.byteLength(html) / 1024)} KiB`);
