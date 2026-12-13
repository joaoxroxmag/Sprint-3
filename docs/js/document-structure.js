import { normalizeKeywordCapitalization } from "./text-utils.js";

const PAGE_MARKER = /^\s*\[Página\s+\d+[^\]]*\]\s*$/i;
const REFERENCE_HEADING = /^(referências|referencias|references|bibliografia)$/i;
const ABSTRACT_HEADING = /^(resumo|abstract)$/i;
const CONTENTS_HEADING = /^(sumário|sumario|table of contents)$/i;
const KEYWORDS_HEADING = /^(palavras-chave|palavras chave|keywords)$/i;
const KEYWORDS_INLINE = /^(palavras-chave|palavras chave|keywords)\s*:\s*(.+)$/i;
const KNOWN_HEADINGS = /^(introdução|introducao|fundamentação teórica|fundamentacao teorica|referencial teórico|referencial teorico|revisão da literatura|revisao da literatura|metodologia|materiais e métodos|materiais e metodos|procedimentos metodológicos|procedimentos metodologicos|resultados|discussão|discussao|conclusão|conclusao|considerações finais|consideracoes finais|desenvolvimento|tema|delimitação do tema|delimitacao do tema|problema(?: de pesquisa)?|questão de pesquisa|questao de pesquisa|hipóteses?|hipoteses?|objetivos?|objetivo geral|objetivos gerais|objetivo específico|objetivo especifico|objetivos específicos|objetivos especificos|justificativa|recursos|recursos humanos|recursos materiais|recursos financeiros|orçamento|orcamento|cronograma|plano de trabalho|etapas da pesquisa|anexos?|apêndices?|apendices?)$/i;
const NUMBERED_HEADING = /^\d+(?:\.\d+){0,4}\s+[A-ZÁÀÂÃÉÊÍÓÔÕÚÜÇ0-9]/;
const LIST_PATTERN = /^(?:[-–•*]|\d+[.)]|[a-z][.)])\s+/i;
const CAPTION_PATTERN = /^(figura|quadro|tabela|gráfico|grafico|imagem)\s+\d+/i;

function cleanExtractedText(value) {
  return String(value || "")
    .replace(/\r/g, "\n")
    .split("\n")
    .filter((line) => !PAGE_MARKER.test(line))
    .join("\n")
    .replace(/[\t\u00a0]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function isLikelyTitle(line) {
  const value = line.trim();
  if (!value || value.length > 180 || value.split(/\s+/).length > 22) return false;
  if (/[.!?;:]$/.test(value)) return false;
  if (NUMBERED_HEADING.test(value) || KNOWN_HEADINGS.test(value) || ABSTRACT_HEADING.test(value) || CONTENTS_HEADING.test(value) || REFERENCE_HEADING.test(value) || CAPTION_PATTERN.test(value)) return false;
  return value === value.toUpperCase() || /^[A-ZÁÀÂÃÉÊÍÓÔÕÚÜÇ]/.test(value);
}

function isExplicitHeading(line) {
  const value = String(line || "").trim();
  return REFERENCE_HEADING.test(value)
    || ABSTRACT_HEADING.test(value)
    || CONTENTS_HEADING.test(value)
    || KEYWORDS_HEADING.test(value)
    || KEYWORDS_INLINE.test(value)
    || KNOWN_HEADINGS.test(value)
    || NUMBERED_HEADING.test(value);
}

function splitLogicalParagraphs(value) {
  const lines = String(value || "").split("\n");
  const paragraphs = [];
  let current = [];
  const flush = () => {
    const text = current.join(" ").replace(/\s+/g, " ").trim();
    if (text) paragraphs.push(text);
    current = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flush();
      continue;
    }
    if (isExplicitHeading(line)) {
      flush();
      paragraphs.push(line);
      continue;
    }
    current.push(line);
  }
  flush();
  return paragraphs;
}

function classifyParagraph(text, inReferences) {
  const value = text.trim();
  if (REFERENCE_HEADING.test(value)) return "references-heading";
  if (ABSTRACT_HEADING.test(value)) return "abstract-heading";
  if (CONTENTS_HEADING.test(value)) return "contents-heading";
  if (KEYWORDS_HEADING.test(value)) return "keywords-heading";
  if (KEYWORDS_INLINE.test(value)) return "keywords";
  if (CAPTION_PATTERN.test(value)) return "caption";
  if (LIST_PATTERN.test(value)) return "list-item";
  if (NUMBERED_HEADING.test(value)) return "heading";
  if (KNOWN_HEADINGS.test(value)) return "heading";
  if (inReferences) return "reference";
  if (/^[A-ZÁÀÂÃÉÊÍÓÔÕÚÜÇ][^.!?]{2,85}$/.test(value) && value.split(/\s+/).length <= 10) return "possible-heading";
  return "paragraph";
}

function extractAbstractSection(blocks, headingPattern) {
  const remaining = [...blocks];
  const headingIndex = remaining.findIndex((block) => block.type === "abstract-heading" && headingPattern.test(block.text));
  if (headingIndex < 0) return { abstract: "", keywords: "", blocks: remaining };

  const abstractParts = [];
  let keywords = "";
  let end = headingIndex + 1;
  while (end < remaining.length) {
    const block = remaining[end];
    if (["heading", "possible-heading", "references-heading", "abstract-heading", "contents-heading", "keywords-heading"].includes(block.type)) break;
    if (block.type === "keywords") {
      const match = block.text.match(KEYWORDS_INLINE);
      if (match) keywords = match[2].trim();
      else abstractParts.push(block.text);
      end += 1;
      break;
    }
    abstractParts.push(block.text);
    end += 1;
  }

  if (!keywords) {
    const next = remaining[end];
    if (next?.type === "keywords-heading") {
      const following = remaining[end + 1];
      if (following && !["heading", "abstract-heading", "contents-heading", "references-heading"].includes(following.type)) {
        keywords = following.text.trim();
        end += 2;
      } else end += 1;
    }
  }

  remaining.splice(headingIndex, end - headingIndex);
  return { abstract: abstractParts.join(" ").replace(/\s+/g, " ").trim(), keywords, blocks: remaining };
}

function extractDocumentAbstracts(blocks, language = "pt") {
  const primaryIsEnglish = language === "en";
  const primaryPattern = primaryIsEnglish ? /^abstract$/i : /^resumo$/i;
  const foreignPattern = primaryIsEnglish ? /^resumo$/i : /^abstract$/i;
  const primary = extractAbstractSection(blocks, primaryPattern);
  const foreign = extractAbstractSection(primary.blocks, foreignPattern);

  return {
    abstract: primary.abstract,
    keywords: primary.keywords,
    foreignAbstract: foreign.abstract,
    foreignKeywords: foreign.keywords,
    contentBlocks: foreign.blocks
  };
}

export function buildDocumentStructure(sourceText, metadata = {}, language = "pt") {
  const cleanText = cleanExtractedText(sourceText);
  if (!cleanText) throw new Error("Não há texto suficiente para montar o documento.");
  const paragraphs = splitLogicalParagraphs(cleanText);
  let title = String(metadata.title || "").trim();
  if (!title && paragraphs.length && isLikelyTitle(paragraphs[0])) title = paragraphs.shift();
  else if (title && paragraphs.length && paragraphs[0].trim().toLocaleLowerCase() === title.toLocaleLowerCase()) paragraphs.shift();
  let inReferences = false;
  const blocks = [];
  for (const paragraph of paragraphs) {
    const type = classifyParagraph(paragraph, inReferences);
    if (type === "references-heading") inReferences = true;
    if (type === "abstract-heading") inReferences = false;
    blocks.push({ type, text: paragraph });
  }
  const documentAbstracts = extractDocumentAbstracts(blocks, language);
  const bodyText = blocks.map((block) => block.text).join("\n\n");
  const metadataFields = ["author", "institution", "course", "advisor", "coAdvisor", "city", "state", "year", "title", "email", "authorBio", "submissionDate", "approvalDate", "keywords", "nature", "area"];
  const metadataValues = Object.fromEntries(metadataFields.map((field) => [field, String(metadata[field] || "").trim()]));
  metadataValues.keywords = normalizeKeywordCapitalization(metadataValues.keywords);
  return {
    title: title || "Trabalho acadêmico",
    blocks,
    contentBlocks: documentAbstracts.contentBlocks,
    abstract: documentAbstracts.abstract,
    keywords: normalizeKeywordCapitalization(documentAbstracts.keywords || metadataValues.keywords),
    foreignAbstract: documentAbstracts.foreignAbstract,
    foreignKeywords: normalizeKeywordCapitalization(documentAbstracts.foreignKeywords),
    metadata: { ...metadataValues, title: metadataValues.title || title },
    originalText: cleanText,
    bodyText
  };
}
