// What the status bar's card says about a document's text.
const READING = 230;
const SPEAKING = 150;

const sentences = new Intl.Segmenter("en", { granularity: "sentence" });
const minutes = (words, pace) => (words ? Math.max(1, Math.round(words / pace)) : 0);

export const countWords = (text) => (text.match(/[\p{L}\p{N}][\p{L}\p{N}'\u2019_-]*/gu) || []).length;

export function countAll(text) {
  const words = countWords(text);
  let count = 0;
  for (const { segment } of sentences.segment(text)) if (/[\p{L}\p{N}]/u.test(segment)) count++;
  return {
    words,
    characters: text.replace(/\n/g, "").length,
    sentences: count,
    reading: minutes(words, READING),
    speaking: minutes(words, SPEAKING),
  };
}
