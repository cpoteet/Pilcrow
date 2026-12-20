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
  worker.postMessage({ text: current.text, check: current.check });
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
  return isLong(text) ? enqueue({ text, purpose }) : Promise.resolve(null);
}

// What findProblems finds, or null: in the worker at any length, to keep parsing's garbage out of the page.
export const checkInBackground = (text, id) => enqueue({ text, purpose: "check " + id, check: true });

function enqueue(job) {
  return new Promise((resolve) => {
    const i = job.purpose ? queue.findIndex((x) => x.purpose === job.purpose) : -1;
    if (i >= 0) queue.splice(i, 1)[0].resolve(null);
    queue.push({ ...job, resolve });
    if (!current) next();
  });
}
