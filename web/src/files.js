// The sidebar's Files tab: a folder's Markdown files, with subfolders that
// load when they are opened. The app watches the folder while it is on show
// and calls changed() with the folders to look at again.
import { h } from "./dom.js";
import { icons } from "./icons.js";
import { storage, fs } from "./native.js";
import { basename, dirname, errCode, samePath, tilde } from "./paths.js";

// onOpen(path): a file was clicked. currentPath(): the document on show.
// onChoose(): pick another folder. onClose(): stop showing it.
// menu(rect, items): a popover menu.
// tip(element, text): a tooltip beside it, unless text() is empty.
export function createFiles(mount, { onOpen, currentPath, onChoose, onClose, menu, tip }) {
  const saved = storage.get("folder", {});
  let root = saved.root || "";
  const open = new Set(saved.open || []);
  const lists = new Map(); // folder -> its entries
  const loads = new Map(); // folder -> number of its latest load
  let problem = ""; // the error code when the root can't be read
  let shown = false;
  let painted = "";
  let marked = null;

  const save = () => storage.set("folder", { root, open: [...open] });

  async function load(path) {
    const id = (loads.get(path) || 0) + 1;
    loads.set(path, id);
    let list;
    let code = "";
    try {
      list = await fs.list(path);
    } catch (e) {
      code = errCode(e) || "EIO";
    }
    // A newer look at the folder, or another root, replaces this one.
    if (loads.get(path) !== id) return;
    if (path === root) problem = code;
    if (!list) return lists.delete(path);
    lists.set(path, list);
    // Forget open folders that have gone. Their parent says so: a folder that
    // can't be found itself may only be missing because the root is.
    const gone = [...open].filter((p) => dirname(p) === path && !list.some((entry) => entry.path === p));
    for (const p of gone) open.delete(p);
    if (gone.length) save();
  }

  async function reload(paths) {
    const from = root;
    // The root first: when it has gone, what was open in it is kept for its return.
    if (paths.includes(root)) {
      const back = !!problem;
      await load(root);
      if (from !== root) return;
      if (problem) lists.clear();
      else if (back) paths = [root, ...open];
    }
    if (!problem) await Promise.all(paths.filter((p) => p !== root && open.has(p)).map(load));
    if (from === root) paint();
  }

  async function toggle(path, on = !open.has(path)) {
    if (on) {
      open.add(path);
      save();
      await load(path);
    } else {
      open.delete(path);
      lists.delete(path);
      save();
    }
    paint();
  }

  const message = (text) =>
    h("div", { className: "nofolder" }, h("p", { textContent: text }), h("button", { type: "button", className: "btn", textContent: "Choose Folder\u2026", onclick: onChoose }));

  function emptyState() {
    const name = `\u201C${basename(root)}\u201D`;
    if (!root) return message("Choose a folder to see its Markdown files here.");
    if (/^(ENOENT|ENOTDIR)$/.test(problem)) return message(`${name} isn\u2019t there any more. It may have been moved, renamed or deleted.`);
    if (/^(EPERM|EACCES)$/.test(problem))
      return message(`macOS didn\u2019t let Pilcrow look in ${name}. You can allow it in System Settings \u203A Privacy & Security \u203A Files & Folders.`);
    return problem ? message(`${name} couldn\u2019t be read.`) : null;
  }

  const rows = () => [...mount.querySelectorAll("[role=treeitem]")];

  function row(entry, depth) {
    const expanded = entry.folder && open.has(entry.path);
    const b = h(
      "button",
      {
        type: "button",
        tabIndex: -1,
        data: { path: entry.path },
        aria: { level: depth + 1, ...(entry.folder ? { expanded } : {}) },
        onclick: () => (entry.folder ? toggle(entry.path) : onOpen(entry.path)),
        oncontextmenu: (e) => {
          e.preventDefault();
          menu({ left: e.clientX, top: e.clientY, bottom: e.clientY }, [["Reveal in Finder", () => fs.reveal(entry.path).catch(() => {})]]);
        },
      },
      h("i", { html: entry.folder ? icons["chevron-right"] : "" }),
      h("span", { textContent: entry.name }),
    );
    b.setAttribute("role", "treeitem");
    // Only a name that doesn't fit needs spelling out.
    tip(b, () => (b.lastChild.scrollWidth > b.lastChild.clientWidth ? entry.name : ""));
    b.style.setProperty("--d", depth);
    return b;
  }

  function paint() {
    const entries = [];
    const walk = (folder, depth) => {
      for (const entry of lists.get(folder) || []) {
        entries.push([entry, depth]);
        if (entry.folder && open.has(entry.path)) walk(entry.path, depth + 1);
      }
    };
    if (root && !problem) walk(root, 0);
    const key = JSON.stringify([root, problem, lists.has(root), entries.map(([e, d]) => [e.path, e.folder && open.has(e.path), d])]);
    if (key === painted) return mark();
    painted = key;
    const focused = mount.contains(document.activeElement) ? document.activeElement.dataset.path : null;
    const empty = emptyState();
    if (empty) mount.replaceChildren(empty);
    else {
      const name = h("b", { textContent: basename(root) || "/" });
      tip(name, () => tilde(root));
      // The folder on show: another may be loading in its place.
      const at = root;
      const tree = h("div", { className: "tree", aria: { label: basename(root) } }, ...entries.map(([e, d]) => row(e, d)));
      tree.setAttribute("role", "tree");
      mount.replaceChildren(
        h(
          "div",
          {
            className: "folder",
            oncontextmenu: (e) => {
              e.preventDefault();
              menu({ left: e.clientX, top: e.clientY, bottom: e.clientY }, [
                ["Reveal in Finder", () => fs.reveal(at).catch(() => {})],
                "-",
                ["Close Folder", onClose],
              ]);
            },
          },
          name,
          h("button", { type: "button", html: icons["folder-open"], title: "Choose another folder", aria: { label: "Choose another folder" }, onclick: onChoose }),
        ),
        lists.has(root) && !entries.length ? h("p", { textContent: "No Markdown files in this folder." }) : tree,
      );
    }
    marked = null;
    mark();
    if (focused) rows().find((b) => b.dataset.path === focused)?.focus();
  }

  // Highlight the document on show.
  function mark() {
    const path = currentPath();
    let current = null;
    const all = rows();
    for (const b of all) {
      const on = samePath(b.dataset.path, path);
      if (on) current = b;
      b.setAttribute("aria-current", on);
      b.tabIndex = -1;
    }
    if (all.length) (current || all[0]).tabIndex = 0;
    if (current && marked !== path) current.scrollIntoView({ block: "nearest" });
    marked = path;
  }

  // Arrow keys move through the list, and open and close folders.
  mount.addEventListener("keydown", (e) => {
    const all = rows();
    const i = all.indexOf(document.activeElement);
    if (i < 0 || e.metaKey || e.ctrlKey || e.altKey) return;
    const b = all[i];
    const { path } = b.dataset;
    const level = +b.getAttribute("aria-level");
    const expanded = b.getAttribute("aria-expanded");
    let next;
    if (e.key === "ArrowDown") next = all[i + 1];
    else if (e.key === "ArrowUp") next = all[i - 1];
    else if (e.key === "ArrowRight" && expanded === "false") toggle(path, true);
    else if (e.key === "ArrowRight" && expanded === "true") next = all[i + 1];
    else if (e.key === "ArrowLeft" && expanded === "true") toggle(path, false);
    else if (e.key === "ArrowLeft") next = all.slice(0, i).findLast((x) => +x.getAttribute("aria-level") < level);
    else return;
    e.preventDefault();
    next?.focus();
  });

  return {
    // Called on every edit, so only a change of document is worth the work.
    mark: () => shown && marked !== currentPath() && mark(),
    root: () => root,
    setRoot(path) {
      root = path;
      open.clear();
      lists.clear();
      loads.clear();
      problem = "";
      save();
      if (shown) {
        shown = false;
        this.show(true);
      }
    },
    // Only a list on show is loaded and watched.
    async show(on) {
      if (on === shown) return;
      shown = on;
      // The app only reports folders listed after it has started watching.
      await fs.watch(on ? root : "").catch(() => {});
      if (!on || !shown) return;
      if (root) reload([root, ...open]);
      else paint();
    },
    changed: (paths) => shown && reload(paths),
  };
}
