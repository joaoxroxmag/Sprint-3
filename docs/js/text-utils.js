
const PROTECTED_KEYWORD_STARTS = new Set([
  "brasil", "brazil", "portugal", "belo", "horizonte", "são", "santo", "santa", "rio", "minas",
  "google", "gemini", "chatgpt", "openai", "microsoft", "amazon", "puc", "ufmg", "unesco", "unicef"
]);

/** Counts whitespace-separated words consistently across formatting and review. */
export function countWords(value) {
  const text = String(value || "").trim();
  return text ? text.split(/\s+/u).filter(Boolean).length : 0;
}

/** Corrects one common OCR error in bracketed reference instructions only. */
export function normalizeOcrReferencePlaceholder(value) {
  return String(value || "").replace(
    /(\[\s*(?:inserir|insira)\b[^\]\r\n]{10,220}?)\s*\)/giu,
    "$1]"
  );
}

/** Lowercases the initial of each keyword item, preserving acronyms and common proper names. */
export function normalizeKeywordCapitalization(value) {
  return String(value || "").split(";").map((rawItem) => {
    const leading = rawItem.match(/^\s*/u)?.[0] || "";
    const item = rawItem.slice(leading.length);
    const firstWord = item.match(/^[\p{L}\p{M}]+/u)?.[0] || "";
    if (!firstWord || firstWord === firstWord.toLocaleUpperCase("pt-BR") || PROTECTED_KEYWORD_STARTS.has(firstWord.toLocaleLowerCase("pt-BR"))) {
      return rawItem.trim();
    }
    const lowered = firstWord.slice(0, 1).toLocaleLowerCase("pt-BR") + firstWord.slice(1);
    return `${leading}${lowered}${item.slice(firstWord.length)}`.trim();
  }).filter(Boolean).join("; ");
}

export function detectLanguage(text) {
  const sample = String(text || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, " ");
  const tokens = sample.match(/[a-z]+/g) || [];
  const ptWords = new Set(["que", "de", "da", "do", "uma", "para", "com", "nao", "sao", "por", "em", "como", "este", "esta", "dos", "das", "pesquisa", "trabalho", "objetivo", "resultados", "referencias"]);
  const enWords = new Set(["the", "and", "of", "to", "in", "is", "are", "for", "with", "this", "that", "from", "research", "study", "results", "references", "objective", "work"]);
  let pt = 0;
  let en = 0;
  for (const token of tokens) {
    if (ptWords.has(token)) pt += 1;
    if (enWords.has(token)) en += 1;
  }
  return en > pt ? "en" : "pt";
}

export function splitIntoChunks(text, maxLength = 850) {
  const paragraphs = String(text || "").split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
  const chunks = [];
  let current = "";
  for (const paragraph of paragraphs) {
    if (paragraph.length > maxLength) {
      if (current) chunks.push(current);
      current = "";
      for (let index = 0; index < paragraph.length; index += maxLength) chunks.push(paragraph.slice(index, index + maxLength));
    } else if ((current + "\n\n" + paragraph).length > maxLength && current) {
      chunks.push(current);
      current = paragraph;
    } else {
      current = current ? `${current}\n\n${paragraph}` : paragraph;
    }
  }
  if (current) chunks.push(current);
  return chunks.slice(0, 35);
}

export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return 0;
  let product = 0;
  let normA = 0;
  let normB = 0;
  for (let index = 0; index < a.length; index += 1) {
    product += a[index] * b[index];
    normA += a[index] * a[index];
    normB += b[index] * b[index];
  }
  if (!normA || !normB) return 0;
  return product / (Math.sqrt(normA) * Math.sqrt(normB));
}
