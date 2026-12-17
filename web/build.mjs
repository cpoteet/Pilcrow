// Bundles src/ into ../Resources/web/: app.js, which the app loads,
// source-view.js, which that loads for the Markdown view, chunk.js, which both
// use, word.js, which app.js loads to export to Word, and parser.js, the worker.
// Only needed after changing the JavaScript: the Swift build uses the
// committed bundle and doesn't need Node.
import { build } from "esbuild";

const bundle = (name, options) =>
  build({
    entryPoints: [`src/${name}.js`],
    outdir: "../Resources/web",
    bundle: true,
    target: ["safari17"],
    minify: true,
    legalComments: "none",
    loader: { ".md": "text", ".css": "text" },
    logLevel: "info",
    ...options,
  });

await bundle("app", { format: "esm", splitting: true, chunkNames: "[name]", external: ["./word.js"] });
// On its own, so that it doesn't change what app.js shares with the others.
await bundle("word", { format: "esm" });
// A worker has no document, which some libraries have another version for.
await bundle("parser", { format: "iife", conditions: ["worker"] });
