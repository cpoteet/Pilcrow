// The worker that parses long documents or checks one for problems, answering null for what can't be parsed.
import { parseMdast } from "./mdast.js";
import { findProblems } from "./problems.js";

onmessage = ({ data: { text, check } }) => {
  let answer = null;
  try {
    const tree = parseMdast(text);
    answer = check ? findProblems(tree, text) : tree;
  } catch {}
  postMessage(answer);
};
