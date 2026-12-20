import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import objectivec from "highlight.js/lib/languages/objectivec";
import perl from "highlight.js/lib/languages/perl";
import php from "highlight.js/lib/languages/php";
import powershell from "highlight.js/lib/languages/powershell";
import python from "highlight.js/lib/languages/python";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import shell from "highlight.js/lib/languages/shell";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

// The highlight.js grammars the canvas and exports color code with.
export const GRAMMARS = {
  bash,
  c,
  cpp,
  csharp,
  css,
  go,
  java,
  javascript,
  json,
  markdown,
  objectivec,
  perl,
  php,
  powershell,
  python,
  ruby,
  rust,
  shell,
  sql,
  swift,
  typescript,
  xml,
  yaml,
};

// Code block languages those grammars know: [what follows ``` in the Markdown, name, other spellings].
export const LANGUAGES = [
  ["bash", "Bash", ["sh", "zsh"]],
  ["c", "C", ["h"]],
  ["cpp", "C++", ["c++", "cc", "cxx", "hpp"]],
  ["csharp", "C#", ["c#", "cs"]],
  ["css", "CSS", []],
  ["go", "Go", ["golang"]],
  ["html", "HTML", ["xhtml"]],
  ["java", "Java", []],
  ["javascript", "JavaScript", ["js", "jsx", "mjs", "cjs"]],
  ["json", "JSON", ["jsonc"]],
  ["markdown", "Markdown", ["md"]],
  ["objectivec", "Objective-C", ["objc", "obj-c", "mm"]],
  ["perl", "Perl", ["pl"]],
  ["php", "PHP", []],
  ["powershell", "PowerShell", ["pwsh", "ps1", "ps"]],
  ["python", "Python", ["py"]],
  ["ruby", "Ruby", ["rb"]],
  ["rust", "Rust", ["rs"]],
  ["console", "Shell session", ["shell", "shellsession"]],
  ["sql", "SQL", []],
  ["swift", "Swift", []],
  ["typescript", "TypeScript", ["ts", "tsx", "mts", "cts"]],
  ["xml", "XML", ["svg", "plist", "rss"]],
  ["yaml", "YAML", ["yml"]],
];

const byName = new Map(LANGUAGES.map(([id, name]) => [name.toLowerCase(), id]));
const names = new Map(LANGUAGES.flatMap(([id, name, also]) => [id, ...also].map((spelling) => [spelling, name])));

// What the field shows for a block's language: its name, or the word as written.
export const languageName = (lang) => names.get(lang.toLowerCase()) || lang;

// What goes in the Markdown for what was typed or picked in the field.
export function languageFor(typed) {
  const text = typed.trim();
  return byName.get(text.toLowerCase()) ?? text.split(/\s+/)[0] ?? "";
}
