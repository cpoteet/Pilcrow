// Edits from the Markdown view in the canvas's undo history: text, not nodes. See CLAUDE.md.
import { Step, StepResult, StepMap } from "prosemirror-transform";
import { parseMarkdown } from "./markdown.js";

// The Markdown each document was parsed from: a string, or CodeMirror's Text.
const texts = new WeakMap();
export const sourceText = (doc) => texts.get(doc);
export const keepText = (doc, text) => void (text != null && texts.set(doc, text));

const version = (doc) => ({ size: doc.content.size, text: texts.get(doc), doc });

export class SourceStep extends Step {
  constructor(from, to) {
    super();
    this.from = from;
    this.to = to;
  }

  static between(from, to) {
    return new SourceStep(version(from), version(to));
  }

  // Let go of documents that can be parsed again, also in the history's inverted step.
  settle() {
    for (const v of [this.from, this.to]) if (v.text != null) v.doc = null;
  }

  apply() {
    const { text, doc } = this.to;
    if (doc) return StepResult.ok(doc);
    const made = parseMarkdown(text.toString()).doc;
    keepText(made, text);
    return StepResult.ok(made);
  }

  getMap() {
    return new StepMap([0, this.from.size, this.to.size]);
  }

  invert() {
    return new SourceStep(this.to, this.from);
  }

  merge(next) {
    return next instanceof SourceStep ? new SourceStep(this.from, next.to) : null;
  }

  map() {
    return this;
  }

  toJSON() {
    throw new Error("Steps from the Markdown view stay in this window");
  }
}
