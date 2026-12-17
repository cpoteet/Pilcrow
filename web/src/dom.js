// Small DOM helpers.

export const $ = (sel) => document.querySelector(sel);

// h("button", { type: "button", aria: { label: "Close" }, data: {...}, html }, ...children)
export const h = (tag, props = {}, ...children) => {
  const { aria, data, html, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  for (const k in aria) node.setAttribute("aria-" + k, aria[k]);
  Object.assign(node.dataset, data);
  if (html) node.innerHTML = html;
  node.append(...children.filter((c) => c != null));
  return node;
};
