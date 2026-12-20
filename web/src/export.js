// The document as ordinary HTML: a page of its own, or rich text to paste.
import { DOMSerializer } from "prosemirror-model";
import { schema } from "./schema.js";
import { lowlight } from "./editor.js";
import { linkFootnotes } from "./footnotes.js";
import CSS from "./export.css";

const serializer = DOMSerializer.fromSchema(schema);

const unwrap = (node) => node.replaceWith(...node.childNodes);

// Web, mail and relative addresses work outside Pilcrow; scripts must not.
export const safeLink = (href) => {
  try {
    return /^(https?|mailto|file):$/.test(new URL(href, "https://relative.invalid/").protocol);
  } catch {
    return false;
  }
};

// Build the document in a page of its own, where nothing loads or runs.
function render(doc) {
  const page = document.implementation.createHTMLDocument("");
  const main = page.createElement("main");
  main.append(serializer.serializeFragment(doc.content, { document: page }));
  const all = (sel) => [...main.querySelectorAll(sel)];

  for (const a of all("a")) {
    const href = a.dataset.href;
    a.removeAttribute("href");
    if (safeLink(href)) a.setAttribute("href", href);
    a.removeAttribute("data-href");
  }
  for (const img of all("img")) img.removeAttribute("data-src");
  for (const space of all("[data-sb]")) unwrap(space);
  for (const rule of all(".rule")) unwrap(rule);
  for (const label of all("[contenteditable]")) label.removeAttribute("contenteditable");
  for (const p of all("td>p,th>p,.tight>li>p")) unwrap(p);
  for (const list of all(".tight")) list.removeAttribute("class");
  for (const br of all("br[data-spaces]")) br.removeAttribute("data-spaces");
  for (const row of all("tr[data-extra]")) row.removeAttribute("data-extra");
  for (const pre of all("pre[data-kind]")) pre.removeAttribute("data-kind");
  for (const pre of all("pre[data-lang]")) {
    const lang = pre.dataset.lang;
    pre.removeAttribute("data-lang");
    if (lang) pre.firstChild.className = "language-" + lang;
  }
  return { page, main };
}

function highlight(page, code) {
  const lang = code.className.slice("language-".length).toLowerCase();
  if (!lowlight.registered(lang)) return;
  const build = (nodes) =>
    nodes.map((node) => {
      if (node.type === "text") return node.value;
      const span = page.createElement("span");
      span.className = node.properties.className.join(" ");
      span.append(...build(node.children));
      return span;
    });
  code.replaceChildren(...build(lowlight.highlight(lang, code.textContent).children));
}

// A complete .html file. font: sans, serif or mono. local.image and local.link
// give the address to use for one on this Mac, or null.
export async function toPage(doc, title, font, local) {
  const { page, main } = render(doc);
  for (const img of main.querySelectorAll("img")) {
    const src = await local.image(img.getAttribute("src"));
    if (src) img.setAttribute("src", src);
  }
  for (const a of main.querySelectorAll("a[href]")) {
    const href = await local.link(a.getAttribute("href"));
    if (href) a.setAttribute("href", href);
  }
  for (const code of main.querySelectorAll("code[class^=language-]")) highlight(page, code);
  for (const item of main.querySelectorAll("li[data-checked]")) {
    const box = page.createElement("input");
    box.type = "checkbox";
    box.toggleAttribute("checked", item.dataset.checked === "true");
    box.toggleAttribute("disabled", true);
    item.className = "task";
    item.removeAttribute("data-checked");
    item.prepend(box);
  }
  linkFootnotes(page, main);
  page.title = title;
  const meta = (attributes) => {
    const node = page.createElement("meta");
    for (const name in attributes) node.setAttribute(name, attributes[name]);
    return node;
  };
  const style = page.createElement("style");
  style.textContent = "\n" + CSS;
  page.head.prepend(meta({ charset: "utf-8" }), meta({ name: "viewport", content: "width=device-width,initial-scale=1" }));
  page.head.append(style);
  page.body.className = font;
  page.body.append(main);
  return "<!DOCTYPE html>\n" + page.documentElement.outerHTML + "\n";
}

// HTML for the clipboard. Mail and word processors ignore style sheets, so
// tables and code carry the little styling they need.
export function toRichText(doc) {
  const { main } = render(doc);
  for (const item of main.querySelectorAll("li[data-checked]")) {
    const box = item.dataset.checked === "true" ? "\u2611 " : "\u2610 ";
    (item.firstElementChild?.tagName === "P" ? item.firstElementChild : item).prepend(box);
    item.removeAttribute("data-checked");
  }
  for (const table of main.querySelectorAll("table")) table.style.borderCollapse = "collapse";
  for (const cell of main.querySelectorAll("th,td")) cell.style.cssText += "border:1px solid #bbb;padding:5px 9px";
  for (const code of main.querySelectorAll("pre,code")) code.style.fontFamily = "Menlo,monospace";
  return '<meta charset="utf-8">' + main.innerHTML;
}
