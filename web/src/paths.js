// File paths and the errors that come back with them.
import { home } from "./native.js";

export const dirname = (p) => p.replace(/\/[^/]*$/, "") || "/";
export const basename = (p) => p.split("/").pop();
export const tilde = (p) => (home && p.startsWith(home + "/") ? "~" + p.slice(home.length) : p);
export const stripExt = (name) => name.replace(/\.(md|markdown|mdown|mkd|txt)$/i, "");
export const errText = (e) => String(e?.message || e).replace(/^E[A-Z]+:\s*/, "");
export const errCode = (e) => (/\b(E[A-Z]{3,})\b/.exec(String(e?.message || e)) || [])[1] || "";

// An accented letter can be stored in two ways, and macOS treats them as one name.
export const samePath = (a, b) => !!a && !!b && (a === b || a.normalize() === b.normalize());

// The file name for a title typed over a document's old name. The extension
// stays as it was. Null when nothing was typed.
export function renamed(name, typed) {
  const ext = /[^.](\.[^.]+)$/.exec(name)?.[1] || "";
  typed = typed.trim();
  if (ext) typed = typed.toLowerCase().endsWith(ext.toLowerCase()) ? typed.slice(0, -ext.length) : stripExt(typed);
  typed = typed.trim();
  return typed ? typed + ext : null;
}
