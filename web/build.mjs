// Bundles src/ into ../Resources/web/app.js, which the app loads.
// Only needed after changing the JavaScript: the Swift build uses the
// committed bundle and doesn't need Node.
import { build } from "esbuild";

await build({
  entryPoints: ["src/app.js"],
  outfile: "../Resources/web/app.js",
  bundle: true,
  format: "iife",
  target: ["safari17"],
  minify: true,
  legalComments: "none",
  loader: { ".md": "text", ".css": "text" },
  logLevel: "info",
});
