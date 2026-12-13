import { buildDocumentStructure } from "./document-structure.js";
import { countWords, normalizeKeywordCapitalization } from "./text-utils.js";
import { FORMATTING_STANDARD, normalizeDocumentType, getDocumentProfile, isAcademicWork } from "./document-types.js";

const ESCAPE_MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ESCAPE_MAP[character]);
}

export function getFormatProfile(_standard = FORMATTING_STANDARD, documentType = "") {
  const documentProfile = getDocumentProfile(documentType);
  if (documentProfile === "article") {
    return {
      name: "ABNT NBR 6022:2018",
      marginTop: "2.5cm", marginRight: "2.5cm", marginBottom: "2.5cm", marginLeft: "2.5cm",
      fontFamily: "Helvetica", fontSize: "12pt", lineHeight: "1", alignment: "justify",
      indent: "1.25cm", spacing: "0", referenceLineHeight: "1"
    };
  }
  if (documentProfile === "research-project") {
    return {
      name: "ABNT NBR 15287:2025",
      marginTop: "3cm", marginRight: "2cm", marginBottom: "2cm", marginLeft: "3cm",
      fontFamily: "Helvetica", fontSize: "12pt", lineHeight: "1.5", alignment: "justify",
      indent: "1.25cm", spacing: "0", referenceLineHeight: "1"
    };
  }
  return {
    name: "ABNT NBR 14724:2024 (versão corrigida em 2025)",
    marginTop: "3cm", marginRight: "2cm", marginBottom: "2cm", marginLeft: "3cm",
    fontFamily: "Helvetica", fontSize: "12pt", lineHeight: "1.5", alignment: "justify",
    indent: "1.25cm", spacing: "0", referenceLineHeight: "1"
  };
}

function placeholderIfMissing(value, placeholder) {
  return String(value || "").trim() || placeholder;
}

function containsSection(blocks, patterns) {
  return blocks.some((block) => ["heading", "possible-heading"].includes(block.type) && patterns.test(block.text));
}

function normalizeReferencePlaceholder(blocks) {
  return blocks.map((block) => {
    if (block.type !== "reference") return block;
    if (/^\[?\s*(?:inserir aqui (?:os dados completos das fontes|as referências|as referencias)|inserir referências completas|inserir referencias completas|insira as referências|insira as referencias)/i.test(block.text)) {
      return { ...block, text: "[INSERIR REFERÊNCIAS COMPLETAS DAS FONTES EFETIVAMENTE CONSULTADAS, CONFORME ABNT NBR 6023:2025.]", placeholder: true };
    }
    return block;
  });
}

function removeExistingContentsSection(sourceBlocks) {
  const blocks = [...(sourceBlocks || [])];
  const contentsIndex = blocks.findIndex((block) => block.type === "contents-heading" || /^(sumário|sumario|table of contents)$/i.test(String(block.text || "").trim()));
  if (contentsIndex < 0) return blocks;

  // The PDF generator creates a fresh contents page with editable page markers.
  // Remove the old contents list only when the beginning of the body can be identified.
  const introductionCandidates = [];
  for (let index = contentsIndex + 1; index < blocks.length; index += 1) {
    const block = blocks[index];
    if (!["heading", "section-heading", "possible-heading"].includes(block.type)) continue;
    const heading = String(block.text || "").replace(/^\d+(?:\.\d+)*\s+/, "").trim();
    if (/^(introdução|introducao|introduction)$/i.test(heading)) introductionCandidates.push(index);
  }
  const bodyIntroductionIndex = [...introductionCandidates].reverse().find((index) => {
    const following = blocks[index + 1];
    return following && !["heading", "section-heading", "possible-heading", "contents-heading", "references-heading"].includes(following.type);
  });
  if (bodyIntroductionIndex === undefined) return blocks;
  return [...blocks.slice(0, contentsIndex), ...blocks.slice(bodyIntroductionIndex)];
}

function prepareBlocksWithReferences(sourceBlocks) {
  const blocks = normalizeReferencePlaceholder([...(sourceBlocks || [])]);
  const referenceIndex = blocks.findIndex((block) => block.type === "references-heading");
  const references = referenceIndex >= 0 ? blocks.slice(referenceIndex) : [{ type: "references-heading", text: "Referências" }];
  if (!references.some((block) => block.type === "reference")) {
    references.push({ type: "reference", text: "[INSERIR REFERÊNCIAS COMPLETAS DAS FONTES EFETIVAMENTE CONSULTADAS, CONFORME ABNT NBR 6023:2025.]", placeholder: true });
  }
  const body = referenceIndex >= 0 ? blocks.slice(0, referenceIndex) : blocks;
  return [...body, ...references];
}

function buildArticleMetadata(structure, language = "pt") {
  const metadata = structure.metadata || {};
  const affiliationParts = [metadata.institution || "[VINCULAÇÃO INSTITUCIONAL DE CADA AUTOR(A)]", metadata.course, metadata.area].filter(Boolean);
  const affiliation = affiliationParts.join(" — ");
  const authorBio = placeholderIfMissing(metadata.authorBio, "[CURRÍCULO SUCINTO DE CADA AUTOR(A)]");
  const email = placeholderIfMissing(metadata.email, "[ENDEREÇO DE CONTATO DE CADA AUTOR(A)]");
  return {
    author: placeholderIfMissing(metadata.author, "[NOME(S) COMPLETO(S) DO(S) AUTOR(ES)]"),
    affiliation,
    authorBio,
    email,
    authorNote: `* Currículo sucinto de cada autor(a): ${authorBio}. Vinculação institucional de cada autor(a): ${affiliation}. Contato de cada autor(a): ${email}.`,
    submissionDate: placeholderIfMissing(metadata.submissionDate, "[DIA/MÊS/ANO DA SUBMISSÃO]"),
    approvalDate: placeholderIfMissing(metadata.approvalDate, "[DIA/MÊS/ANO DA APROVAÇÃO]"),
    abstract: placeholderIfMissing(structure.abstract, language === "en" ? "[INSERT ABSTRACT IN A SINGLE PARAGRAPH]" : "[INSERIR RESUMO INFORMATIVO EM PARÁGRAFO ÚNICO]"),
    keywords: placeholderIfMissing(structure.keywords, language === "en" ? "[INSERT KEYWORDS SEPARATED BY SEMICOLONS]" : "[INSERIR PALAVRAS-CHAVE SEPARADAS POR PONTO E VÍRGULA]"),
    foreignAbstract: structure.foreignAbstract || "",
    foreignKeywords: structure.foreignKeywords || "",
    abstractLabel: language === "en" ? "Abstract" : "Resumo",
    keywordsLabel: language === "en" ? "Keywords" : "Palavras-chave",
    foreignAbstractLabel: language === "en" ? "Resumo" : "Abstract",
    foreignKeywordsLabel: language === "en" ? "Palavras-chave" : "Keywords",
    title: placeholderIfMissing(metadata.title || (structure.title !== "Trabalho acadêmico" ? structure.title : ""), "[INSERIR TÍTULO DO ARTIGO]")
  };
}

function missingContentSectionAdvisories(blocks, language = "pt") {
  const isEnglish = language === "en";
  const sections = [
    {
      pattern: /^(?:\d+(?:\.\d+)*\s*)?(introdução|introducao|introduction)$/i,
      guidance: isEnglish
        ? "No introduction section was identified. Review whether the document needs one and write it manually based on the author's actual scope and objectives. Lumen did not create body text."
        : "Não foi identificada uma seção de Introdução. Confira se ela é necessária para o tipo de trabalho e desenvolva-a manualmente com base no tema e nos objetivos reais do autor. O Lumen não criou texto para essa seção."
    },
    {
      pattern: /^(?:\d+(?:\.\d+)*\s*)?(desenvolvimento|metodologia|materiais e métodos|materiais e metodos|resultados|discussão|discussao|discussion|methodology)$/i,
      guidance: isEnglish
        ? "No development, methodology or results section was identified. If required, the author should add the actual discussion, method or results manually. Lumen did not invent or expand content."
        : "Não foi identificada uma seção de Desenvolvimento, Metodologia ou Resultados. Se necessária, o autor deverá incluir manualmente a discussão, o método ou os resultados reais. O Lumen não inventou nem ampliou conteúdo."
    },
    {
      pattern: /^(?:\d+(?:\.\d+)*\s*)?(considerações finais|consideracoes finais|conclusão|conclusao|conclusion)$/i,
      guidance: isEnglish
        ? "No conclusion or final considerations section was identified. If required, the author should write a conclusion grounded in the document's actual objectives and findings. Lumen did not create body text."
        : "Não foi identificada uma seção de Conclusão ou Considerações finais. Se necessária, o autor deverá redigi-la com base nos objetivos e resultados efetivamente apresentados. O Lumen não criou texto para essa seção."
    }
  ];
  return sections.filter((section) => !containsSection(blocks, section.pattern)).map((section) => section.guidance);
}

function researchProjectAdvisories() {
  return [
    "Confira se a parte introdutória apresenta o tema, o problema de pesquisa, as hipóteses quando couberem, os objetivos e a justificativa. Esses elementos podem estar distribuídos em subseções; o Lumen não cria conteúdo ausente.",
    "Confira se o projeto indica o referencial teórico, a metodologia prevista, os recursos necessários e o cronograma de execução, conforme a ABNT NBR 15287:2025.",
    "A folha de rosto e o sumário são elementos obrigatórios do projeto de pesquisa. A capa e as listas de ilustrações, tabelas, abreviaturas, siglas e símbolos são opcionais; não foram inventadas listas nem dados ausentes."
  ];
}

export function buildFormattedDocument(sourceText, options = {}) {
  const standard = FORMATTING_STANDARD;
  const documentType = normalizeDocumentType(options.documentType);
  const documentProfile = getDocumentProfile(documentType);
  const language = options.language === "en" ? "en" : "pt";
  const structure = buildDocumentStructure(sourceText, options.metadata || {}, language);
  const summaryWordCount = countWords(structure.abstract);
  structure.keywords = normalizeKeywordCapitalization(structure.keywords);
  structure.foreignKeywords = normalizeKeywordCapitalization(structure.foreignKeywords);
  const profile = getFormatProfile(standard, documentType);
  const isArticle = documentProfile === "article";
  const isResearchProject = documentProfile === "research-project";
  const isAcademic = isAcademicWork(documentType);
  const template = isArticle ? "abnt-article" : isResearchProject ? "abnt-research-project" : "abnt-academic";
  const advisories = [];
  let article = null;
  let contentBlocks = [...(structure.contentBlocks || structure.blocks || [])];

  if (isArticle) {
    article = buildArticleMetadata(structure, language);
    contentBlocks = prepareBlocksWithReferences(removeExistingContentsSection(structure.contentBlocks || structure.blocks));
    advisories.push(...missingContentSectionAdvisories(contentBlocks, language));
    const summaryWords = summaryWordCount;
    if (!structure.abstract) advisories.push("O resumo é obrigatório no perfil de artigo. Foi inserido um campo identificável para preenchimento pelo autor.");
    else if (summaryWords < 100 || summaryWords > 250) advisories.push(`O resumo contém ${summaryWords} palavras. A ABNT NBR 6028:2021 indica como conveniente a extensão de 100 a 250 palavras para artigos de periódicos; o conteúdo foi preservado e não foi ampliado automaticamente.`);
    if (!structure.keywords) advisories.push("As palavras-chave são obrigatórias e foram representadas por um campo de preenchimento logo abaixo do resumo.");
    
    if (language === "en" && structure.foreignAbstract) advisories.push("O resumo em português foi extraído como resumo em outro idioma; confira a versão no idioma principal do artigo.");
    if (!structure.metadata.author) advisories.push("Os nomes dos autores não foram informados; foi inserido um campo de preenchimento na abertura do artigo.");
    if (!structure.metadata.email || !structure.metadata.authorBio || !structure.metadata.institution) advisories.push("Confira a identificação de cada autor, incluindo currículo sucinto, vinculação institucional e contato, conforme a apresentação adotada pelo periódico.");
    if (!structure.metadata.submissionDate || !structure.metadata.approvalDate) advisories.push("As datas de submissão e aprovação foram deixadas como campos de preenchimento.");
    if (contentBlocks.some((block) => block.placeholder)) advisories.push("Não foram identificadas referências bibliográficas reais. O PDF contém um campo para o autor inserir somente as fontes efetivamente consultadas.");
  } else if (isResearchProject) {
    // Preserve every extracted block in a proposal, including a summary if the source already contains one.
    contentBlocks = prepareBlocksWithReferences(removeExistingContentsSection(structure.blocks || structure.contentBlocks));
    advisories.push(...researchProjectAdvisories());
    if (contentBlocks.some((block) => block.placeholder)) advisories.push("Não foram identificadas referências bibliográficas reais. O PDF contém um campo para o autor inserir somente as fontes efetivamente consultadas.");
  } else if (isAcademic) {
    contentBlocks = prepareBlocksWithReferences(removeExistingContentsSection(structure.contentBlocks || structure.blocks));
    advisories.push(...missingContentSectionAdvisories(contentBlocks, language));
    const summaryWords = summaryWordCount;
    if (!structure.abstract) advisories.push("O resumo em língua portuguesa está ausente; foi inserido campo de preenchimento.");
    else if (summaryWords < 150 || summaryWords > 500) advisories.push(`O resumo contém ${summaryWords} palavras. A ABNT NBR 6028:2021 indica como conveniente a extensão de 150 a 500 palavras para trabalhos acadêmicos; o conteúdo foi preservado e não foi ampliado automaticamente.`);
    if (!structure.keywords) advisories.push("As palavras-chave foram deixadas como campo de preenchimento.");
    if (!structure.foreignAbstract) advisories.push("O resumo em língua estrangeira foi deixado como campo de preenchimento. O Lumen não fará tradução automática.");
    
    advisories.push("A ficha catalográfica e os elementos institucionais específicos devem ser conferidos ou preenchidos conforme a biblioteca e o manual da instituição.");
    if (contentBlocks.some((block) => block.placeholder)) advisories.push("Não foram identificadas referências bibliográficas reais. O PDF contém um campo para o autor inserir somente as fontes efetivamente consultadas.");
  }

  const warningParts = [];
  if (isArticle) {
    warningParts.push("Perfil de artigo científico baseado na ABNT NBR 6022:2018. O projeto gráfico pode ser definido pelo editor ou periódico; o Lumen utiliza margens uniformes de 2,5 cm e espaçamento simples como configuração inicial, que devem ser ajustados se houver modelo editorial específico.");
  } else if (isResearchProject) {
    warningParts.push("Perfil de projeto de pesquisa baseado na ABNT NBR 15287:2025: folha de rosto e sumário, margens de 3 cm (superior/esquerda) e 2 cm (inferior/direita), fonte 12 como recomendação e espaçamento 1,5 no corpo, com exceções previstas.");
  } else {
    warningParts.push("Perfil de trabalho acadêmico baseado na ABNT NBR 14724:2024 (versão corrigida em 2025): papel A4, margens de 3 cm (superior/esquerda) e 2 cm (inferior/direita), fonte 12 como recomendação e espaçamento 1,5 no corpo, com exceções normativas.");
  }
  warningParts.push(options.sourceType === "PDF"
    ? "A reconstrução aplica regras de apresentação ao texto extraído do PDF. Figuras incorporadas, tabelas complexas, colunas, elementos gráficos e paginação original podem não ser preservados. Confira o documento e reinsira manualmente elementos ausentes, mantendo a posição original salvo exigência normativa expressa."
    : "O conteúdo original foi preservado. A formatação não aplica sugestões gramaticais. Confira os campos entre colchetes, a classificação dos títulos e os elementos específicos exigidos pela instituição ou periódico.");
  warningParts.push("Política de conteúdo: o Lumen não amplia resumos, não desenvolve seções, não cria argumentos nem acrescenta informações para atingir extensões recomendadas. Insuficiências são apresentadas como orientações no relatório; o autor decide e redige manualmente qualquer complemento.");
  const warning = warningParts.join(" ");

  const missingLabels = {
    author: "nome(s) do(s) autor(es)", institution: "instituição ou entidade a que o trabalho será submetido", course: "curso", advisor: "nome do(a) orientador(a)", coAdvisor: "nome do(a) coorientador(a), quando houver", city: "cidade", state: "UF (quando necessária)", year: "ano de entrega ou depósito", email: "endereço de contato dos autores", authorBio: "currículos sucintos dos autores", submissionDate: "data de submissão", approvalDate: "data de aprovação", keywords: "palavras-chave", nature: "natureza e objetivo do trabalho", area: "área de concentração", affiliation: "vinculação institucional dos autores", title: "título do documento", areaOrCourse: "área de concentração ou curso"
  };
  const metadata = structure.metadata || {};
  const extractedTitle = structure.title && structure.title !== "Trabalho acadêmico" ? structure.title : "";
  let missing = [];
  if (isArticle) {
    if (!metadata.author) missing.push("author");
    if (!metadata.institution) missing.push("affiliation");
    if (!metadata.authorBio) missing.push("authorBio");
    if (!metadata.email) missing.push("email");
    if (!metadata.submissionDate) missing.push("submissionDate");
    if (!metadata.approvalDate) missing.push("approvalDate");
    if (!(metadata.title || extractedTitle)) missing.push("title");
  } else if (isResearchProject) {
    if (!metadata.author) missing.push("author");
    if (!metadata.institution) missing.push("institution");
    if (!metadata.city) missing.push("city");
    if (!metadata.year) missing.push("year");
    if (!(metadata.title || extractedTitle)) missing.push("title");
  } else {
    if (!metadata.author) missing.push("author");
    if (!metadata.institution) missing.push("institution");
    if (!metadata.city) missing.push("city");
    if (!metadata.year) missing.push("year");
    if (!metadata.nature) missing.push("nature");
    if (!metadata.area && !metadata.course) missing.push("areaOrCourse");
    if (!metadata.approvalDate) missing.push("approvalDate");
    if (!metadata.advisor) missing.push("advisor");
    if (!(metadata.title || extractedTitle)) missing.push("title");
  }
  const metadataWarning = missing.length
    ? `Campos de identificação não informados e deixados no documento para edição: ${missing.map((field) => missingLabels[field] || field).join(", ")}.`
    : "";

  return {
    structure, standard, documentType, documentProfile, language, warning, metadataWarning,
    advisories, profile, template, isArticle, isResearchProject, isAcademic, article, contentBlocks, summaryWordCount
  };
}
