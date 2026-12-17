const STOP_CHARS = new Set("的了和是在有与及或也都而把被对中上下之其这那个吗呢吧啊请问我你他她它们么为什怎哪些一不就都很太更最可以要会能没".split(""));
const STOP_BIGRAMS = new Set([
  "什么", "为什", "为何", "怎么", "怎样", "如何", "哪些", "这个", "那个", "一下", "一个",
  "可以", "请问", "是否", "能否", "可否", "以及", "我们", "你们", "他们", "需要", "应该"
]);

export function tokenize(text = "") {
  const normalized = String(text).normalize("NFKC").toLowerCase();
  const tokens = [];
  const pattern = /[\p{Script=Han}]+|[a-z0-9]+/gu;

  for (const match of normalized.matchAll(pattern)) {
    const run = match[0];
    if (/^\p{Script=Han}+$/u.test(run)) {
      for (let index = 0; index < run.length; index += 1) {
        const char = run[index];
        if (!STOP_CHARS.has(char)) tokens.push(char);
      }
      for (let index = 0; index < run.length - 1; index += 1) {
        const bigram = run.slice(index, index + 2);
        if (STOP_BIGRAMS.has(bigram)) continue;
        if (STOP_CHARS.has(bigram[0]) && STOP_CHARS.has(bigram[1])) continue;
        tokens.push(bigram);
      }
    } else {
      tokens.push(run);
    }
  }
  return tokens;
}

function countTokens(tokens) {
  const counts = new Map();
  for (const token of tokens) counts.set(token, (counts.get(token) || 0) + 1);
  return counts;
}

export class Bm25Index {
  constructor(chunks, { k1 = 1.5, b = 0.75 } = {}) {
    this.chunks = chunks;
    this.k1 = k1;
    this.b = b;
    this.documents = chunks.map((chunk) => countTokens(tokenize([chunk.noteTitle, chunk.section, chunk.text].filter(Boolean).join("\n"))));
    this.documentLengths = this.documents.map((termFrequency) => {
      let length = 0;
      for (const count of termFrequency.values()) length += count;
      return length;
    });
    this.averageLength = this.documentLengths.length
      ? this.documentLengths.reduce((total, length) => total + length, 0) / this.documentLengths.length
      : 1;
    this.documentFrequency = new Map();
    for (const termFrequency of this.documents) {
      for (const term of termFrequency.keys()) {
        this.documentFrequency.set(term, (this.documentFrequency.get(term) || 0) + 1);
      }
    }
  }

  search(query, { limit = 5, filter = null } = {}) {
    const queryTokens = Array.isArray(query) ? query : tokenize(query);
    if (!queryTokens.length || !this.chunks.length) return [];

    const queryFrequency = countTokens(queryTokens);
    const scored = [];
    for (let index = 0; index < this.chunks.length; index += 1) {
      const chunk = this.chunks[index];
      if (filter && !filter(chunk)) continue;

      const termFrequency = this.documents[index];
      let score = 0;
      for (const [term, queryCount] of queryFrequency) {
        const frequency = termFrequency.get(term) || 0;
        if (!frequency) continue;
        const documentFrequency = this.documentFrequency.get(term) || 0;
        const idf = Math.log(1 + (this.chunks.length - documentFrequency + 0.5) / (documentFrequency + 0.5));
        const denominator = frequency + this.k1 * (1 - this.b + this.b * (this.documentLengths[index] / this.averageLength));
        score += queryCount * idf * (frequency * (this.k1 + 1)) / denominator;
      }

      if (score > 0) scored.push({ chunk, score });
    }

    scored.sort((left, right) => right.score - left.score);
    return scored.slice(0, limit);
  }
}
