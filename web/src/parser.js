// The worker that parses long documents. Null for what can't be parsed.
import { parseMdast } from "./mdast.js";

onmessage = ({ data }) => {
  let tree = null;
  try {
    tree = parseMdast(data);
  } catch {}
  postMessage(tree);
};
