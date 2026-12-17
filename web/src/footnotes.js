// The links between a footnote's number in the text and its note, for the canvas,
// where a PDF keeps them too, and for exported HTML.

export const noteKey = (label) => label.toLowerCase();

const link = (page, id, text, title) => {
  const a = page.createElement("a");
  a.setAttribute("href", "#" + encodeURIComponent(id));
  a.textContent = text;
  if (title) a.title = title;
  return a;
};

export const noteId = (label) => "fn-" + noteKey(label);
export const markId = (label) => "fnref-" + noteKey(label);

export const toNote = (page, label) => link(page, noteId(label), label);

// The arrow after a note. The selector keeps it from being drawn as an emoji.
export function toText(page, label) {
  const a = link(page, markId(label), "↩︎", "Back to the text");
  a.className = "fnb";
  return a;
}

// Link the numbers and notes in a page made for export. A note used twice goes
// back to its first number.
export function linkFootnotes(page, main) {
  const marks = new Map();
  for (const mark of main.querySelectorAll(".fr")) {
    const key = noteKey(mark.dataset.fr);
    marks.set(key, [...(marks.get(key) || []), mark]);
  }
  for (const note of main.querySelectorAll(".fn")) {
    const label = note.dataset.fn;
    const used = marks.get(noteKey(label));
    if (!used) continue;
    marks.delete(noteKey(label));
    note.id = noteId(label);
    used[0].id = markId(label);
    for (const mark of used) mark.replaceChildren(toNote(page, mark.textContent));
    note.append(toText(page, label));
  }
}
