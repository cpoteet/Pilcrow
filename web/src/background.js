// Parses long documents in a worker, so that the window keeps responding.
const LONG = 300_000;
export const isLong = (text) => text.length > LONG;

let worker = null;
let current = null;
const queue = [];

function next() {
  current = queue.shift() || null;
  if (!current) return;
  worker ||= start();
  worker.postMessage(current.text);
}

function finish(tree) {
  current?.resolve(tree);
  next();
}

function start() {
  const made = new Worker("parser.js");
  made.onmessage = ({ data }) => finish(data);
  made.onerror = () => {
    made.terminate();
    worker = null;
    finish(null);
  };
  return made;
}

// A tree for parseMarkdown, or null to let it parse the text itself. Of the
// requests with the same purpose, only the last one that hasn't begun is kept.
export function parseInBackground(text, purpose = "") {
  if (!isLong(text)) return Promise.resolve(null);
  return new Promise((resolve) => {
    const i = purpose ? queue.findIndex((job) => job.purpose === purpose) : -1;
    if (i >= 0) queue.splice(i, 1)[0].resolve(null);
    queue.push({ text, purpose, resolve });
    if (!current) next();
  });
}
