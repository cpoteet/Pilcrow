// The bridge to the Swift app: files, dialogs, the clipboard and saved state.
//
// Each call posts to the "pilcrow" message handler and returns its reply as
// a promise. A failed call rejects with an Error whose message starts with an
// errno-style code (ENOENT, EACCES, EISDIR, EFBIG...).

const handler = window.webkit?.messageHandlers?.pilcrow;

export const isNative = !!handler;

export const call = (cmd, args = {}) =>
  handler ? handler.postMessage({ cmd, ...args }) : Promise.reject(new Error("ENOTSUP: not running in Pilcrow"));

// Saved state. The app hands everything over before the page loads, and keeps
// each key in its own file, so a backup of one tab never rewrites the others.
const initial = window.__pilcrow || {};
const store = new Map(Object.entries(initial.store || {}));

export const home = initial.home || "";

// Changes the app hasn't confirmed yet: each key's value, or null if dropped.
const unsent = new Map();
const send = (key, raw) => {
  const change = { raw };
  unsent.set(key, change);
  handler.postMessage(raw === null ? { cmd: "storeDrop", key } : { cmd: "storeSet", key, value: raw }).then(
    // Unless a later change to the same key has taken its place.
    () => unsent.get(key) === change && unsent.delete(key),
    // One that failed is handed over on quitting.
    () => {},
  );
};

export const storage = {
  unsent: () => Object.fromEntries([...unsent].map(([key, { raw }]) => [key, raw])),
  get(key, fallback) {
    try {
      const raw = store.get(key);
      return raw == null ? fallback : (JSON.parse(raw) ?? fallback);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    const raw = JSON.stringify(value);
    if (store.get(key) === raw) return true;
    store.set(key, raw);
    if (handler) send(key, raw);
    else
      try {
        localStorage.setItem("pilcrow." + key, raw);
      } catch {
        return false;
      }
    return true;
  },
  drop(key) {
    if (!store.has(key)) return;
    store.delete(key);
    if (handler) send(key, null);
    else
      try {
        localStorage.removeItem("pilcrow." + key);
      } catch {}
  },
};

// Outside the app (a plain browser, for development) fall back to localStorage.
if (!handler) {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k.startsWith("pilcrow.")) store.set(k.slice(8), localStorage.getItem(k));
    }
  } catch {}
}

const fromBase64 = (b64) => {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
};

const toBase64 = (bytes) => {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(bin);
};

// Saves and renames that are under way.
const changing = new Set();
const change = (cmd, args) => {
  const reply = call(cmd, args);
  const done = reply.then(
    () => {},
    () => {},
  );
  changing.add(done);
  done.then(() => changing.delete(done));
  return reply;
};

export const fs = {
  // Resolves when none are left and the page has taken in their results.
  settled: async () => {
    while (changing.size) {
      await Promise.all(changing);
      await new Promise((r) => setTimeout(r));
    }
  },
  // { bytes, mtime, size }
  read: async (path) => {
    const r = await call("read", { path });
    return { bytes: fromBase64(r.data), mtime: r.mtime, size: r.size };
  },
  // { mtime, size, isDirectory, id } where id is the same for every name of one file
  stat: (path) => call("stat", { path }),
  // Writes text as UTF-8, or as "utf-16le" or "utf-16be"; returns the new
  // modification time.
  write: (path, text, encoding = "utf-8") => change("write", { path, text, encoding }),
  writeBytes: (path, bytes) => change("write", { path, data: toBase64(bytes) }),
  // A picture as one Word can show: { bytes, type, width, height }. from is its
  // { path } or { url }.
  picture: async (from) => {
    const { data, ...rest } = await call("picture", from);
    return { bytes: fromBase64(data), ...rest };
  },
  // Renames a file within its folder; returns its new path.
  rename: (path, name) => change("rename", { path, name }),
  // A folder's subfolders and Markdown files: [{ name, path, folder }]
  list: (path) => call("listDir", { path }),
  // Report changes in this folder through pilcrow.folderChanged; "" stops.
  watch: (path) => call("watchDir", { path }),
  reveal: (path) => call("reveal", { path }),
};

export const dialogs = {
  // Paths, or null when cancelled.
  open: (dir) => call("openPanel", { dir: dir || "" }),
  image: (dir) => call("imagePanel", { dir: dir || "" }),
  folder: (dir) => call("folderPanel", { dir: dir || "" }),
  // A path, or null. The panel itself asks before replacing a file. type is
  // "pdf", "html" or "docx"; otherwise a Markdown or text file.
  save: (title, name, dir, type = "") => call("savePanel", { title, name, dir: dir || "", type }),
};

export const copyText = (text) =>
  handler ? call("copy", { text }) : navigator.clipboard.writeText(text);

// Rich text for word processors and mail, with plain text for everything else.
export const copyRich = (html, text) => call("copy", { html, text });

// The spelling window, at the next mistake, or closed if it is open.
export const showSpelling = () => call("showSpelling");

export const openURL = (url) => (handler ? call("openURL", { url }) : (window.open(url, "_blank"), Promise.resolve()));

// The address an image is loaded from: local files go through the app.
export const fileURL = (path) => "pilcrow://file" + path.split("/").map(encodeURIComponent).join("/");
