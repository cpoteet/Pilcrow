// Parses long documents in a worker, so that the window keeps responding.
const LONG = 100_000;
const IDLE = 5000; // milliseconds until the worker stops, and its garbage goes with it
export const isLong = (text) => text.length > LONG;

let worker = null;
let current = null;
let stopTimer = 0;
const queue = [];

function next() {
  clearTimeout(stopTimer);
  current = queue.shift() || null;
  if (!current) {
    if (worker) stopTimer = setTimeout(stop, IDLE);
    return;
  }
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
    stop();
    finish(null);
  };
  return made;
}

function stop() {
  worker?.terminate();
  worker = null;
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
