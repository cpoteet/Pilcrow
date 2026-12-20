// Code block languages highlight.js knows: [what follows ``` in the Markdown, name, other spellings].
export const LANGUAGES = [
  ["arduino", "Arduino", ["ino"]],
  ["bash", "Bash", ["sh", "zsh"]],
  ["c", "C", ["h"]],
  ["cpp", "C++", ["c++", "cc", "cxx", "hpp"]],
  ["csharp", "C#", ["c#", "cs"]],
  ["css", "CSS", []],
  ["diff", "Diff", ["patch"]],
  ["go", "Go", ["golang"]],
  ["graphql", "GraphQL", ["gql"]],
  ["html", "HTML", ["xhtml"]],
  ["ini", "INI", []],
  ["java", "Java", []],
  ["javascript", "JavaScript", ["js", "jsx", "mjs", "cjs"]],
  ["json", "JSON", ["jsonc"]],
  ["kotlin", "Kotlin", ["kt", "kts"]],
  ["less", "Less", []],
  ["lua", "Lua", []],
  ["makefile", "Makefile", ["make", "mk"]],
  ["markdown", "Markdown", ["md"]],
  ["objectivec", "Objective-C", ["objc", "obj-c", "mm"]],
  ["perl", "Perl", ["pl"]],
  ["php", "PHP", []],
  ["python", "Python", ["py"]],
  ["pycon", "Python console", ["python-repl"]],
  ["r", "R", []],
  ["ruby", "Ruby", ["rb"]],
  ["rust", "Rust", ["rs"]],
  ["scss", "SCSS", []],
  ["console", "Shell session", ["shell", "shellsession"]],
  ["sql", "SQL", []],
  ["swift", "Swift", []],
  ["toml", "TOML", []],
  ["typescript", "TypeScript", ["ts", "tsx", "mts", "cts"]],
  ["vbnet", "Visual Basic .NET", ["vb"]],
  ["wasm", "WebAssembly", []],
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
