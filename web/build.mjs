// Bundles src/ into ../Resources/web/: app.js, which the app loads, and
// parser.js, its worker.
// Only needed after changing the JavaScript: the Swift build uses the
// committed bundle and doesn't need Node.
import { build } from "esbuild";

const bundle = (name, options) =>
  build({
    entryPoints: [`src/${name}.js`],
    outfile: `../Resources/web/${name}.js`,
    bundle: true,
    format: "iife",
    target: ["safari17"],
    minify: true,
    legalComments: "none",
    loader: { ".md": "text", ".css": "text" },
    logLevel: "info",
    ...options,
  });

await bundle("app");
// A worker has no document, which some libraries have another version for.
await bundle("parser", { conditions: ["worker"] });
