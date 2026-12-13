const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const SPECIAL_ANSI = new Map([
  [0x20ac, 0x80], [0x201a, 0x82], [0x0192, 0x83], [0x201e, 0x84], [0x2026, 0x85],
  [0x2020, 0x86], [0x2021, 0x87], [0x02c6, 0x88], [0x2030, 0x89], [0x0160, 0x8a],
  [0x2039, 0x8b], [0x0152, 0x8c], [0x017d, 0x8e], [0x2018, 0x91], [0x2019, 0x92],
  [0x201c, 0x93], [0x201d, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97],
  [0x02dc, 0x98], [0x2122, 0x99], [0x0161, 0x9a], [0x203a, 0x9b], [0x0153, 0x9c],
  [0x017e, 0x9e], [0x0178, 0x9f]
]);

function encodeWinAnsi(value, unsupported) {
  const bytes = [];
  for (const character of String(value ?? "")) {
    const point = character.codePointAt(0);
    if (point <= 0x7f || (point >= 0xa0 && point <= 0xff)) bytes.push(point);
    else if (SPECIAL_ANSI.has(point)) bytes.push(SPECIAL_ANSI.get(point));
    else {
      const normalized = character.normalize("NFD").replace(/\p{M}/gu, "");
      if (normalized.length === 1 && normalized.codePointAt(0) <= 0x7f) bytes.push(normalized.codePointAt(0));
      else {
        bytes.push(0x3f);
        unsupported.add(character);
      }
    }
  }
  return bytes;
}

function hexString(value, unsupported) {
  return `<${encodeWinAnsi(value, unsupported).map((byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase()}>`;
}

function utf16Hex(value) {
  const units = [];
  for (let index = 0; index < String(value).length; index += 1) {
    const unit = String(value).charCodeAt(index);
    units.push(unit.toString(16).padStart(4, "0"));
  }
  return `<FEFF${units.join("").toUpperCase()}>`;
}

function fontWidth(character, font) {
  const value = character.normalize("NFD").replace(/\p{M}/gu, "");
  if (!value) return 0;
  const char = value[0];
  const bold = font === "bold";
  if (char === " ") return 278;
  if (/[.,:;]/.test(char)) return 278;
  if (/[ilI'`:!|]/.test(char)) return bold ? 278 : 222;
  if (/[MW@%&]/.test(char)) return bold ? 889 : 833;
  if (/[A-Z]/.test(char)) return bold ? 667 : 667;
  if (/[a-z]/.test(char)) return bold ? 556 : 500;
  if (/[0-9]/.test(char)) return 556;
  if (/[()\[\]{}]/.test(char)) return 333;
  if (/[-–—]/.test(char)) return 333;
  return 500;
}

function measure(value, font, size) {
  return [...String(value)].reduce((total, character) => total + fontWidth(character, font), 0) * size / 1000;
}

function splitLongWord(word, availableWidth, font, size) {
  const fragments = [];
  let fragment = "";
  for (const character of word) {
    if (fragment && measure(fragment + character, font, size) > availableWidth) {
      fragments.push(fragment);
      fragment = character;
    } else fragment += character;
  }
  if (fragment) fragments.push(fragment);
  return fragments;
}

function wrapParagraph(value, width, font, size, firstIndent = 0, hangingIndent = 0) {
  const words = String(value ?? "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [""];
  const lines = [];
  let line = "";
  for (const word of words) {
    const lineNumber = lines.length;
    const available = width - (lineNumber === 0 ? firstIndent : hangingIndent);
    if (measure(word, font, size) > available) {
      if (line) {
        lines.push(line);
        line = "";
      }
      const fragments = splitLongWord(word, width - hangingIndent, font, size);
      for (let index = 0; index < fragments.length - 1; index += 1) lines.push(fragments[index]);
      line = fragments.at(-1) || "";
      continue;
    }
    const candidate = line ? `${line} ${word}` : word;
    if (line && measure(candidate, font, size) > available) {
      lines.push(line);
      line = word;
    } else line = candidate;
  }
  if (line) lines.push(line);
  return lines;
}

function centimeters(value) {
  return Number.parseFloat(String(value).replace("cm", "")) * 72 / 2.54;
}

function stripSupportedExtension(value) {
  return String(value || "").replace(/\.(?:pdf|txt)$/i, "");
}

function sanitizeFilenameBase(value) {
  return String(value || "")
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/[. ]+$/g, "")
    .trim()
    .replace(/_padronizado$/i, "")
    .slice(0, 120);
}

export function buildDocumentPdfFilename(sourceFileName = "", documentTitle = "") {
  const sourceBase = sourceFileName ? stripSupportedExtension(sourceFileName) : "";
  const preferredBase = sourceBase || documentTitle || "trabalho";
  const safeBase = sanitizeFilenameBase(preferredBase) || "trabalho";
  return `${safeBase}_padronizado.pdf`;
}

function formatKeywordLine(label, value) {
  const raw = String(value || "").trim();
  const withoutTrailingMarks = raw.replace(/[\s.;,]+$/u, "");
  return `${label}: ${withoutTrailingMarks}.`;
}

function isNumberedSectionHeading(value) {
  return /^\d+(?:\.\d+)*\s+\S/u.test(String(value || "").trim());
}

function assemblePdf(pageCommands, title) {
  const objects = [];
  const addObject = (content) => {
    objects.push(content);
    return objects.length;
  };
  const catalogId = addObject("");
  const pagesId = addObject("");
  const regularFontId = addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const boldFontId = addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const italicFontId = addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>");
  const pageIds = [];

  for (const commands of pageCommands) {
    const stream = commands.join("\n");
    const length = new TextEncoder().encode(stream).length;
    const contentId = addObject(`<< /Length ${length} >>\nstream\n${stream}\nendstream`);
    const pageId = addObject(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 ${regularFontId} 0 R /F2 ${boldFontId} 0 R /F3 ${italicFontId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
  const infoId = addObject(`<< /Title ${utf16Hex(title)} >>`);

  let output = "%PDF-1.4\n%0000\n";
  const offsets = [0];
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(new TextEncoder().encode(output).length);
    output += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = new TextEncoder().encode(output).length;
  output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let index = 1; index < offsets.length; index += 1) output += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
  output += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new TextEncoder().encode(output);
}

export function createFormattedPdf(formatted, options = {}) {
  if (!formatted?.structure?.blocks || !formatted?.profile) throw new Error("Não foi possível preparar a estrutura do documento para exportação.");

  const unsupported = new Set();
  const pages = [];
  const profile = formatted.profile;
  const standard = formatted.standard;
  const metadata = formatted.structure.metadata || {};
  const marginTop = centimeters(profile.marginTop);
  const marginRight = centimeters(profile.marginRight);
  const marginBottom = centimeters(profile.marginBottom);
  const marginLeft = centimeters(profile.marginLeft);
  const fontSize = Number.parseFloat(profile.fontSize) || 12;
  const lineHeight = fontSize * (Number.parseFloat(profile.lineHeight) || 1.5);
  const contentWidth = PAGE_WIDTH - marginLeft - marginRight;
  const articleNoteText = formatted.template === "abnt-article" ? String(formatted.article?.authorNote || "") : "";
  const articleNoteSize = 9;
  const articleNoteLeading = 10;
  const articleNoteLines = articleNoteText ? wrapParagraph(articleNoteText, contentWidth, "regular", articleNoteSize) : [];
  const articleNoteReserve = articleNoteLines.length ? 20 + articleNoteLines.length * articleNoteLeading : 0;
  const tocPlaceholderLines = [];
  const tocPageNumbers = [];
  let pageBottomLimit = marginBottom;
  let commands = [];
  let y = PAGE_HEIGHT - marginTop;

  const newPage = () => {
    commands = [];
    pages.push(commands);
    pageBottomLimit = formatted.template === "abnt-article" && pages.length === 1 ? marginBottom + articleNoteReserve : marginBottom;
    y = PAGE_HEIGHT - marginTop;
  };
  const ensureSpace = (height) => {
    if (y - height < pageBottomLimit) newPage();
  };
  const drawLine = (text, options = {}) => {
    const font = options.font || "regular";
    const size = options.size || fontSize;
    const indent = options.indent || 0;
    const width = options.width || contentWidth;
    const textWidth = measure(text, font, size);
    let x = marginLeft + indent;
    if (options.align === "center") x = marginLeft + (contentWidth - textWidth) / 2;
    if (options.align === "right") x = marginLeft + contentWidth - textWidth;
    const spaces = (String(text).match(/ /g) || []).length;
    const wordSpacing = options.justify && spaces ? Math.max(0, Math.min(2.4, (width - textWidth) / spaces)) : 0;
    const fontName = font === "bold" ? "F2" : font === "italic" ? "F3" : "F1";
    commands.push(`BT /${fontName} ${size} Tf ${wordSpacing.toFixed(3)} Tw 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm ${hexString(text, unsupported)} Tj ET`);
    y -= options.leading || lineHeight;
  };
  const drawLineAt = (text, x, baseline, options = {}) => {
    const font = options.font || "regular";
    const size = options.size || fontSize;
    const fontName = font === "bold" ? "F2" : font === "italic" ? "F3" : "F1";
    commands.push(`BT /${fontName} ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${baseline.toFixed(2)} Tm ${hexString(text, unsupported)} Tj ET`);
  };
  const drawArticleAuthor = (author) => {
    const value = String(author || "[NOME(S) COMPLETO(S) DO(S) AUTOR(ES)]");
    const size = 11;
    const lines = wrapParagraph(value, contentWidth - 12, "regular", size);
    lines.forEach((line, index) => {
      const isLast = index === lines.length - 1;
      const markerWidth = isLast ? measure("*", "regular", 7) + 1 : 0;
      const lineWidth = measure(line, "regular", size);
      const x = marginLeft + (contentWidth - lineWidth - markerWidth) / 2;
      drawLineAt(line, x, y, { font: "regular", size });
      if (isLast) drawLineAt("*", x + lineWidth + 1, y + 3, { font: "regular", size: 7 });
      y -= 14;
    });
    y -= 2;
  };
  const drawArticleAuthorFootnote = () => {
    if (!articleNoteLines.length || !pages.length) return;
    const firstPage = pages[0];
    const currentCommands = commands;
    commands = firstPage;
    const baseline = marginBottom + 10 + (articleNoteLines.length - 1) * articleNoteLeading;
    const ruleY = baseline + 8;
    firstPage.push(`q 0.5 w ${marginLeft.toFixed(2)} ${ruleY.toFixed(2)} m ${(marginLeft + Math.min(110, contentWidth * 0.28)).toFixed(2)} ${ruleY.toFixed(2)} l S Q`);
    articleNoteLines.forEach((line, index) => {
      const lineY = baseline - index * articleNoteLeading;
      drawLineAt(line, marginLeft, lineY, { font: "regular", size: articleNoteSize });
    });
    commands = currentCommands;
  };

  const drawParagraph = (text, options = {}) => {
    const font = options.font || "regular";
    const size = options.size || fontSize;
    const indent = options.indent || 0;
    const hangingIndent = options.hangingIndent || 0;
    const leading = options.leading || lineHeight;
    const lines = wrapParagraph(text, contentWidth, font, size, indent, hangingIndent);
    for (let index = 0; index < lines.length; index += 1) {
      ensureSpace(leading);
      const firstLine = index === 0;
      const lineIndent = firstLine ? indent : hangingIndent;
      const availableWidth = contentWidth - lineIndent;
      const justify = options.justify && index < lines.length - 1;
      drawLine(lines[index], { font, size, indent: lineIndent, width: availableWidth, justify, leading });
    }
    y -= options.after ?? leading * 0.45;
  };
  const drawCenteredParagraph = (text, options = {}) => {
    const font = options.font || "regular";
    const size = options.size || fontSize;
    const leading = options.leading || lineHeight;
    const lines = wrapParagraph(text, contentWidth, font, size);
    for (const line of lines) {
      ensureSpace(leading);
      drawLine(line, { font, size, align: "center", leading });
    }
    y -= options.after ?? leading * 0.35;
  };
  const drawArticleFrontMatter = () => {
    const article = formatted.article || {};
    drawCenteredParagraph(article.title || "[INSERIR TÍTULO DO ARTIGO]", { font: "bold", size: 14, leading: 16, after: 15 });
    drawArticleAuthor(article.author);
    y -= 4;
    drawCenteredParagraph(article.abstractLabel || "Resumo", { font: "bold", size: 12, leading: 14, after: 6 });
    drawParagraph(article.abstract || "[INSERIR RESUMO INFORMATIVO EM PARÁGRAFO ÚNICO]", { font: "regular", size: 12, indent: 0, justify: true, leading: 12, after: 7 });
    drawParagraph(formatKeywordLine(article.keywordsLabel || "Palavras-chave", article.keywords || "[INSERIR PALAVRAS-CHAVE SEPARADAS POR PONTO E VÍRGULA]"), { font: "regular", size: 12, indent: 0, justify: false, leading: 12, after: 9 });
    if (article.foreignAbstract) {
      drawCenteredParagraph(article.foreignAbstractLabel || "Abstract", { font: "bold", size: 12, leading: 14, after: 6 });
      drawParagraph(article.foreignAbstract, { font: "regular", size: 12, indent: 0, justify: true, leading: 12, after: 7 });
      if (article.foreignKeywords) drawParagraph(formatKeywordLine(article.foreignKeywordsLabel || "Keywords", article.foreignKeywords), { font: "regular", size: 12, indent: 0, justify: false, leading: 12, after: 9 });
    }
    drawParagraph(`Data de submissão: ${article.submissionDate || "[DIA/MÊS/ANO DA SUBMISSÃO]"}`, { font: "regular", size: 12, indent: 0, justify: false, leading: 12, after: 2 });
    drawParagraph(`Data de aprovação: ${article.approvalDate || "[DIA/MÊS/ANO DA APROVAÇÃO]"}`, { font: "regular", size: 12, indent: 0, justify: false, leading: 12, after: 14 });
  };
  const drawCataloguingPlaceholder = () => {
    newPage();
    drawCenteredParagraph("DADOS INTERNACIONAIS DE CATALOGAÇÃO NA PUBLICAÇÃO", { font: "bold", size: 10, leading: 14, after: 28 });
    drawParagraph("[INSERIR A FICHA CATALOGRÁFICA FORNECIDA PELA BIBLIOTECA DA INSTITUIÇÃO. PARA DOCUMENTO ELETRÔNICO, POSICIONAR IMEDIATAMENTE APÓS A FOLHA DE ROSTO.]", { font: "regular", size: 10, indent: 0, justify: false, leading: 13, after: 0 });
  };
  const drawAcademicAbstractPage = (heading, abstract, keywordLabel, keywords) => {
    newPage();
    drawCenteredParagraph(heading, { font: "bold", size: 12, leading: 18, after: 18 });
    drawParagraph(abstract, { indent: 0, justify: true, leading: 18, after: 10 });
    drawParagraph(formatKeywordLine(keywordLabel, keywords), { indent: 0, size: 12, leading: 18, after: 0 });
  };
  const drawContentsEntry = (heading) => {
    const value = String(heading.text || "").trim();
    const suffix = "[PÁGINA]";
    const drawTocLine = (text, options = {}) => {
      drawLine(text, options);
      tocPlaceholderLines.push({ pageCommands: commands, commandIndex: commands.length - 1 });
    };
    const indentLevel = Math.max(0, (value.match(/\./g) || []).length);
    const indent = Math.min(36, indentLevel * 12);
    const suffixWidth = measure(suffix, "regular", 12);
    const dotWidth = Math.max(1, measure(".", "regular", 12));
    const labelWidth = Math.max(72, contentWidth - indent - suffixWidth - dotWidth * 4 - 14);
    const labelLines = wrapParagraph(value, labelWidth, "regular", 12);
    for (const line of labelLines.slice(0, -1)) {
      drawLine(line, { font: "regular", size: 12, indent, leading: 18 });
    }
    const lastLine = labelLines.at(-1) || value;
    const remainingWidth = contentWidth - indent - measure(lastLine, "regular", 12) - suffixWidth - 12;
    if (remainingWidth >= dotWidth * 2) {
      const dotCount = Math.max(2, Math.floor(remainingWidth / dotWidth));
      drawTocLine(`${lastLine} ${".".repeat(dotCount)} ${suffix}`, { font: "regular", size: 12, indent, leading: 18 });
    } else {
      drawLine(lastLine, { font: "regular", size: 12, indent, leading: 18 });
      const leaderWidth = Math.max(dotWidth * 3, contentWidth - indent - 12 - suffixWidth);
      const dotCount = Math.max(3, Math.floor(leaderWidth / dotWidth));
      drawTocLine(`${".".repeat(dotCount)} ${suffix}`, { font: "regular", size: 12, indent: indent + 10, leading: 18 });
    }
    y -= 3;
  };

  const recordContentsPage = (block) => {
    if (!["abnt-academic", "abnt-research-project"].includes(formatted.template)) return;
    if (!["heading", "section-heading", "possible-heading", "references-heading"].includes(block.type)) return;
    const physicalPageIndex = pages.length - 1;
    const displayedPage = formatted.template === "abnt-research-project"
      ? physicalPageIndex + 1
      : physicalPageIndex;
    tocPageNumbers.push(String(displayedPage));
  };
  const drawResearchProjectFrontMatter = () => {
    const author = metadata.author || "[NOME(S) COMPLETO(S) DO(S) AUTOR(ES)]";
    const title = metadata.title || (formatted.structure.title !== "Trabalho acadêmico" ? formatted.structure.title : "[TÍTULO DO PROJETO DE PESQUISA]");
    const entity = metadata.institution || "[NOME DA ENTIDADE A QUE O PROJETO SERÁ SUBMETIDO]";
    const projectType = metadata.nature || "Projeto de pesquisa";
    const city = metadata.city || "[CIDADE]";
    const cityState = metadata.state ? `${city}/${metadata.state}` : city;
    const year = metadata.year || "[ANO DE ENTREGA]";

    // A capa é opcional na NBR 15287; o Lumen gera diretamente a folha de rosto obrigatória.
    newPage();
    drawCenteredParagraph(author.toLocaleUpperCase("pt-BR"), { font: "bold", size: 12, leading: 18, after: 0 });
    y = PAGE_HEIGHT * 0.58;
    drawCenteredParagraph(title.toLocaleUpperCase("pt-BR"), { font: "bold", size: 12, leading: 18, after: 18 });
    const descriptionIndent = contentWidth * 0.43;
    drawParagraph(`${projectType}. ${entity}.`, { font: "regular", size: 12, indent: descriptionIndent, hangingIndent: descriptionIndent, justify: false, leading: 12, after: metadata.advisor || metadata.coAdvisor ? 10 : 0 });
    if (metadata.advisor) drawParagraph(`Orientador(a): ${metadata.advisor}`, { font: "regular", size: 12, indent: descriptionIndent, hangingIndent: descriptionIndent, justify: false, leading: 12, after: metadata.coAdvisor ? 5 : 0 });
    if (metadata.coAdvisor) drawParagraph(`Coorientador(a): ${metadata.coAdvisor}`, { font: "regular", size: 12, indent: descriptionIndent, hangingIndent: descriptionIndent, justify: false, leading: 12, after: 0 });
    y = marginBottom + 38;
    drawCenteredParagraph(cityState.toLocaleUpperCase("pt-BR"), { font: "regular", size: 12, leading: 18, after: 0 });
    drawCenteredParagraph(year, { font: "regular", size: 12, leading: 18 });

    newPage();
    drawCenteredParagraph("SUMÁRIO", { font: "bold", size: 12, leading: 18, after: 20 });
    const headings = (formatted.contentBlocks || []).filter((block) => ["heading", "section-heading", "possible-heading", "references-heading"].includes(block.type));
    if (headings.length) {
      for (const heading of headings) drawContentsEntry(heading);
    } else {
      drawParagraph("[INSERIR OU ATUALIZAR O SUMÁRIO COM AS SEÇÕES E A PAGINAÇÃO DO PROJETO.]", { indent: 0, justify: false, after: 0 });
    }
    newPage();
  };

  const drawAcademicFrontMatter = () => {
    const institution = metadata.institution || "";
    const author = metadata.author || "[NOME(S) COMPLETO(S) DO(S) AUTOR(ES)]";
    const title = metadata.title || (formatted.structure.title !== "Trabalho acadêmico" ? formatted.structure.title : "[TÍTULO DO TRABALHO]");
    const city = metadata.city || "[CIDADE]";
    const cityState = metadata.state ? `${city}/${metadata.state}` : city;
    const year = metadata.year || "[ANO DE DEPÓSITO]";

    newPage();
    if (institution) drawCenteredParagraph(institution.toLocaleUpperCase("pt-BR"), { font: "bold", size: 12, leading: 18, after: 15 });
    drawCenteredParagraph(author.toLocaleUpperCase("pt-BR"), { font: "bold", size: 12, leading: 18, after: 0 });
    y = PAGE_HEIGHT * 0.56;
    drawCenteredParagraph(title.toLocaleUpperCase("pt-BR"), { font: "bold", size: 12, leading: 18, after: 0 });
    y = marginBottom + 45;
    drawCenteredParagraph(cityState.toLocaleUpperCase("pt-BR"), { font: "bold", size: 12, leading: 18, after: 0 });
    drawCenteredParagraph(year, { font: "bold", size: 12, leading: 18, after: 0 });

    newPage();
    drawCenteredParagraph(author.toLocaleUpperCase("pt-BR"), { font: "bold", size: 12, leading: 18, after: 0 });
    y = PAGE_HEIGHT * 0.62;
    drawCenteredParagraph(title.toLocaleUpperCase("pt-BR"), { font: "bold", size: 12, leading: 18, after: 18 });
    const isGraduateWork = formatted.documentType === "Dissertação/Tese";
    const defaultNature = isGraduateWork
      ? "[INFORMAR SE É DISSERTAÇÃO OU TESE E SUA FINALIDADE ACADÊMICA]"
      : "[NATUREZA E OBJETIVO DO TRABALHO — TIPO E FINALIDADE ACADÊMICA]";
    const descriptive = metadata.nature || defaultNature;
    const institutionLine = metadata.institution || "[NOME DA INSTITUIÇÃO A QUE O TRABALHO SERÁ SUBMETIDO]";
    const areaLine = metadata.area || metadata.course || "[ÁREA DE CONCENTRAÇÃO / CURSO]";
    drawParagraph(`${descriptive}. ${institutionLine}. ${areaLine}.`, { font: "regular", size: 12, indent: contentWidth * 0.43, hangingIndent: contentWidth * 0.43, justify: false, leading: 12, after: 14 });
    drawParagraph(`Orientador(a): ${metadata.advisor || "[NOME DO(A) ORIENTADOR(A)]"}`, { font: "regular", size: 12, indent: contentWidth * 0.43, hangingIndent: contentWidth * 0.43, justify: false, leading: 12, after: metadata.coAdvisor ? 5 : 0 });
    if (metadata.coAdvisor) drawParagraph(`Coorientador(a): ${metadata.coAdvisor}`, { font: "regular", size: 12, indent: contentWidth * 0.43, hangingIndent: contentWidth * 0.43, justify: false, leading: 12, after: 0 });
    y = marginBottom + 38;
    drawCenteredParagraph(cityState.toLocaleUpperCase("pt-BR"), { font: "regular", size: 12, leading: 18, after: 0 });
    drawCenteredParagraph(year, { font: "regular", size: 12, leading: 18 });

    drawCataloguingPlaceholder();

    newPage();
    drawCenteredParagraph("FOLHA DE APROVAÇÃO", { font: "bold", size: 12, leading: 18, after: 18 });
    drawParagraph(title, { font: "bold", size: 12, indent: 0, after: 14 });
    drawParagraph(`Autor(es): ${author}`, { indent: 0, after: 14 });
    drawParagraph(`Data de aprovação: ${metadata.approvalDate || "[DIA/MÊS/ANO DA APROVAÇÃO]"}`, { indent: 0, after: 14 });
    const approvalNature = metadata.nature || defaultNature;
    const approvalInstitution = metadata.institution || "[INSTITUIÇÃO]";
    const approvalArea = metadata.area || metadata.course || "[ÁREA]";
    const approvalIndent = contentWidth * 0.43;
    drawParagraph(`Natureza e objetivo: ${approvalNature}`, { font: "regular", size: 12, indent: approvalIndent, hangingIndent: approvalIndent, justify: false, leading: 12, after: 5 });
    drawParagraph(`Instituição: ${approvalInstitution}`, { font: "regular", size: 12, indent: approvalIndent, hangingIndent: approvalIndent, justify: false, leading: 12, after: 5 });
    drawParagraph(`Área: ${approvalArea}`, { font: "regular", size: 12, indent: approvalIndent, hangingIndent: approvalIndent, justify: false, leading: 12, after: 12 });
    drawParagraph("[INSERIR TEXTO DE APROVAÇÃO CONFORME MODELO DA INSTITUIÇÃO.]", { indent: 0, after: 20 });
    for (let index = 1; index <= 3; index += 1) {
      drawCenteredParagraph("____________________________________________", { size: 12, leading: 18, after: 0 });
      drawCenteredParagraph(`[NOME DO(A) EXAMINADOR(A) ${index} — TITULAÇÃO / INSTITUIÇÃO]`, { size: 12, leading: 18, after: 16 });
    }
    drawParagraph("[AJUSTAR A QUANTIDADE DE LINHAS À COMPOSIÇÃO DA BANCA E AO MODELO DA INSTITUIÇÃO.]", { font: "italic", size: 8, indent: 0, justify: false, leading: 10, after: 0 });

    const primaryHeading = formatted.language === "en" ? "ABSTRACT" : "RESUMO";
    const primaryKeywordsLabel = formatted.language === "en" ? "Keywords" : "Palavras-chave";
    const foreignHeading = formatted.language === "en" ? "RESUMO" : "ABSTRACT";
    const foreignKeywordsLabel = formatted.language === "en" ? "Palavras-chave" : "Keywords";
    drawAcademicAbstractPage(primaryHeading, formatted.structure.abstract || (formatted.language === "en" ? "[INSERT ABSTRACT IN A SINGLE PARAGRAPH]" : "[INSERIR RESUMO INFORMATIVO EM PARÁGRAFO ÚNICO]"), primaryKeywordsLabel, formatted.structure.keywords || (formatted.language === "en" ? "[INSERT KEYWORDS SEPARATED BY SEMICOLONS]" : "[INSERIR PALAVRAS-CHAVE SEPARADAS POR PONTO E VÍRGULA]"));
    drawAcademicAbstractPage(foreignHeading, formatted.structure.foreignAbstract || (formatted.language === "en" ? "[INSERIR RESUMO EM PORTUGUÊS; NÃO GERADO AUTOMATICAMENTE]" : "[INSERT ABSTRACT IN A FOREIGN LANGUAGE; NOT GENERATED AUTOMATICALLY]"), foreignKeywordsLabel, formatted.structure.foreignKeywords || (formatted.language === "en" ? "[INSERIR PALAVRAS-CHAVE EM PORTUGUÊS]" : "[INSERT FOREIGN-LANGUAGE KEYWORDS]") );

    newPage();
    drawCenteredParagraph("SUMÁRIO", { font: "bold", size: 12, leading: 18, after: 20 });
    const headings = (formatted.contentBlocks || []).filter((block) => ["heading", "section-heading", "possible-heading", "references-heading"].includes(block.type));
    if (headings.length) {
      for (const heading of headings) drawContentsEntry(heading);
    } else {
      drawParagraph("[INSERIR OU ATUALIZAR O SUMÁRIO COM AS SEÇÕES E A PAGINAÇÃO DO DOCUMENTO.]", { indent: 0, justify: false, after: 0 });
    }
    newPage();
  };

  if (formatted.template === "abnt-article") {
    newPage();
    drawArticleFrontMatter();
  } else if (formatted.template === "abnt-research-project") {
    drawResearchProjectFrontMatter();
  } else if (formatted.template === "abnt-academic") {
    drawAcademicFrontMatter();
  } else {
    newPage();
    const coverFields = [metadata.author, metadata.institution, metadata.course, metadata.advisor].filter(Boolean);
    y = PAGE_HEIGHT - 112;
    for (const value of coverFields) drawCenteredParagraph(value, { font: "regular", size: 11, leading: 19, after: 0 });
    y = PAGE_HEIGHT * 0.56;
    const title = metadata.title || formatted.structure.title || "[DOCUMENT TITLE]";
    drawCenteredParagraph(title, { font: "bold", size: 14, leading: 20, after: 16 });
    drawCenteredParagraph(formatted.documentType || "Academic work", { font: "regular", size: 11, leading: 18 });
    const location = [metadata.city, metadata.year].filter(Boolean).join(" — ");
    if (location) {
      y = marginBottom + 45;
      drawCenteredParagraph(location, { font: "regular", size: 12, leading: 18 });
    }
    newPage();
  }

  const bodyStartPage = formatted.template === "abnt-academic" ? pages.length - 1 : formatted.template === "abnt-research-project" ? 2 : 0;
  const blocks = formatted.contentBlocks || formatted.structure.blocks;
  const referenceLineHeight = fontSize * (Number.parseFloat(profile.referenceLineHeight) || 1);
  for (const block of blocks) {
    const value = String(block.text || "").trim();
    if (!value) continue;
    if (["heading", "section-heading", "abstract-heading", "keywords-heading", "references-heading"].includes(block.type)) {
      const numbered = isNumberedSectionHeading(value);
      const centerHeading = block.type === "references-heading" || !numbered;
      y -= lineHeight * (formatted.template === "abnt-article" ? 0.45 : 0.9);
      ensureSpace(lineHeight * 1.5);
      recordContentsPage(block);
      if (centerHeading) drawCenteredParagraph(value, { font: "bold", size: fontSize, leading: lineHeight, after: formatted.template === "abnt-article" ? 5 : lineHeight });
      else drawParagraph(value, { font: "bold", size: fontSize, indent: 0, justify: false, after: formatted.template === "abnt-article" ? 5 : lineHeight, leading: lineHeight });
    } else if (block.type === "possible-heading") {
      y -= lineHeight * 0.3;
      ensureSpace(lineHeight * 1.4);
      recordContentsPage(block);
      drawCenteredParagraph(value, { font: "bold", size: fontSize, leading: lineHeight, after: formatted.template === "abnt-article" ? 5 : lineHeight });
    } else if (block.type === "caption") {
      drawParagraph(value, { font: "bold", size: Math.max(9, fontSize - 1), indent: 0, justify: false, after: lineHeight * 0.25, leading: fontSize });
    } else if (block.type === "reference") {
      drawParagraph(value, { font: "regular", size: fontSize, indent: 0, hangingIndent: 0, justify: false, leading: referenceLineHeight, after: referenceLineHeight });
    } else if (block.type === "list-item") {
      drawParagraph(value, { font: "regular", size: fontSize, indent: 18, justify: false, after: lineHeight * 0.2, leading: lineHeight });
    } else {
      const paragraphIndent = centimeters(profile.indent);
      drawParagraph(value, { font: "regular", size: fontSize, indent: paragraphIndent, justify: profile.alignment === "justify", after: formatted.template === "abnt-article" ? 5 : 0, leading: lineHeight });
    }
  }

  const pageMarkerHex = hexString("[PÁGINA]", unsupported).slice(1, -1);
  tocPlaceholderLines.forEach((entry, index) => {
    const pageNumber = tocPageNumbers[index];
    if (pageNumber === undefined) return;
    const command = entry.pageCommands[entry.commandIndex];
    const pageField = pageNumber.padStart("[PÁGINA]".length, " ");
    const replacementHex = hexString(pageField, unsupported).slice(1, -1);
    entry.pageCommands[entry.commandIndex] = command.replace(pageMarkerHex, replacementHex);
  });

  if (formatted.template === "abnt-article") {
    drawArticleAuthorFootnote();
    pages.forEach((page, index) => {
      const label = String(index + 1);
      const size = 9;
      const width = measure(label, "regular", size);
      const x = PAGE_WIDTH - marginRight - width;
      const yNumber = PAGE_HEIGHT - centimeters("1.5cm");
      page.push(`BT /F1 ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${yNumber.toFixed(2)} Tm ${hexString(label, unsupported)} Tj ET`);
    });
  } else if (formatted.template === "abnt-academic") {
    pages.forEach((page, index) => {
      if (index < bodyStartPage) return;
      const label = String(index);
      const size = 10;
      const width = measure(label, "regular", size);
      const x = PAGE_WIDTH - centimeters("2cm") - width;
      const yNumber = PAGE_HEIGHT - centimeters("2cm");
      page.push(`BT /F1 ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${yNumber.toFixed(2)} Tm ${hexString(label, unsupported)} Tj ET`);
    });
  } else if (formatted.template === "abnt-research-project") {
    pages.forEach((page, index) => {
      if (index < bodyStartPage) return;
      const label = String(index + 1);
      const size = 10;
      const width = measure(label, "regular", size);
      const x = PAGE_WIDTH - centimeters("2cm") - width;
      const yNumber = PAGE_HEIGHT - centimeters("2cm");
      page.push(`BT /F1 ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${yNumber.toFixed(2)} Tm ${hexString(label, unsupported)} Tj ET`);
    });
  }

  const bytes = assemblePdf(pages, formatted.structure.title || "Trabalho padronizado");
  return {
    blob: new Blob([bytes], { type: "application/pdf" }),
    fileName: buildDocumentPdfFilename(options.sourceFileName, formatted.structure.metadata?.title || formatted.structure.title),
    pageCount: pages.length,
    unsupportedCharacters: [...unsupported]
  };
}

export function buildReviewPdfFilename(sourceFileName = "", documentTitle = "") {
  const sourceBase = sourceFileName ? stripSupportedExtension(sourceFileName) : "";
  const preferredBase = sourceBase || documentTitle || "trabalho";
  const safeBase = sanitizeFilenameBase(preferredBase) || "trabalho";
  return `${safeBase}_relatorio_revisao.pdf`;
}

export function createReviewPdf(record) {
  if (!record?.report || typeof record.report !== "object") throw new Error("Não há relatório disponível para exportação.");

  const unsupported = new Set();
  const pages = [];
  const pageWidth = PAGE_WIDTH;
  const pageHeight = PAGE_HEIGHT;
  const margin = 48;
  const contentWidth = pageWidth - margin * 2;
  const bottomLimit = 52;
  const ink = [0.15, 0.13, 0.11];
  const muted = [0.43, 0.41, 0.37];
  const ember = [0.66, 0.29, 0.14];
  const sage = [0.34, 0.43, 0.35];
  const amber = [0.62, 0.43, 0.20];
  const lineColor = [0.82, 0.79, 0.73];
  let commands = [];
  let y = pageHeight - 52;

  const colorOperator = (color) => `${color.map((part) => part.toFixed(3)).join(" ")} rg`;
  const newPage = () => {
    commands = [];
    pages.push(commands);
    y = pageHeight - 52;
  };
  const ensureSpace = (height) => {
    if (y - height < bottomLimit) newPage();
  };
  const drawRule = (lineY = y, color = lineColor) => {
    commands.push(`q ${color.map((part) => part.toFixed(3)).join(" ")} RG 0.65 w ${margin} ${lineY.toFixed(2)} m ${(pageWidth - margin).toFixed(2)} ${lineY.toFixed(2)} l S Q`);
  };
  const drawRect = (x, bottom, width, height, fill, stroke = null) => {
    const strokeCommand = stroke ? `${stroke.map((part) => part.toFixed(3)).join(" ")} RG 0.6 w ` : "";
    commands.push(`q ${colorOperator(fill)} ${strokeCommand}${x.toFixed(2)} ${bottom.toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re ${stroke ? "B" : "f"} Q`);
  };
  const drawLineText = (value, options = {}) => {
    const text = String(value ?? "");
    const font = options.font || "regular";
    const size = options.size || 10;
    const color = options.color || ink;
    const leading = options.leading || size * 1.35;
    const indent = options.indent || 0;
    const width = options.width || contentWidth - indent;
    const textWidth = measure(text, font, size);
    let x = margin + indent;
    if (options.align === "center") x = margin + (contentWidth - textWidth) / 2;
    if (options.align === "right") x = pageWidth - margin - textWidth;
    const fontName = font === "bold" ? "F2" : font === "italic" ? "F3" : "F1";
    const spaces = (text.match(/ /g) || []).length;
    const wordSpacing = options.justify && spaces ? Math.max(0, Math.min(2.2, (width - textWidth) / spaces)) : 0;
    commands.push(`q ${colorOperator(color)} BT /${fontName} ${size} Tf ${wordSpacing.toFixed(3)} Tw 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm ${hexString(text, unsupported)} Tj ET Q`);
    y -= leading;
  };
  const addParagraph = (value, options = {}) => {
    const text = String(value ?? "").trim();
    if (!text) return;
    const size = options.size || 10;
    const font = options.font || "regular";
    const indent = options.indent || 0;
    const leading = options.leading || size * 1.42;
    const lines = wrapParagraph(text, contentWidth, font, size, indent, 0);
    for (const line of lines) {
      ensureSpace(leading);
      drawLineText(line, { ...options, size, font, indent, leading });
    }
    y -= options.after ?? 4;
  };
  const addSection = (heading) => {
    ensureSpace(48);
    y -= 7;
    drawLineText(heading, { font: "bold", size: 14, color: ink, leading: 20 });
    drawRule(y + 3);
    y -= 11;
  };
  const addItemTitle = (title, meta = "") => {
    ensureSpace(35);
    drawLineText(title, { font: "bold", size: 10.5, color: ink, leading: 14 });
    if (meta) drawLineText(meta, { font: "regular", size: 8.5, color: muted, leading: 12 });
  };
  const addBullet = (text) => addParagraph(`- ${text}`, { size: 9.5, color: ink, indent: 8, leading: 13.2, after: 4 });
  const statusText = (value) => ({ conforme: "CONFORME", atencao: "ATENÇÃO", nao_verificado: "NÃO VERIFICADO" }[value] || "NÃO VERIFICADO");
  const priorityText = (value) => ({ alta: "alta", media: "média", baixa: "baixa" }[value] || String(value || "não definida"));
  const report = record.report;
  const documentTitle = record.documentTitle || record.title || "Documento analisado";
  const sourceName = record.fileName || documentTitle;
  const languageLabel = record.language === "en" ? "English" : "Português brasileiro";
  const createdAt = record.createdAt ? new Date(record.createdAt) : new Date();
  const dateLabel = Number.isNaN(createdAt.getTime()) ? "Data não disponível" : createdAt.toLocaleString("pt-BR");
  const checklist = Array.isArray(report.checklist) ? report.checklist : [];
  const counts = checklist.reduce((accumulator, item) => {
    accumulator[item.status] = (accumulator[item.status] || 0) + 1;
    return accumulator;
  }, {});

  newPage();
  drawLineText("LUMEN — DOCUMENT INTELLIGENCE", { font: "bold", size: 8, color: ember, leading: 16 });
  drawLineText("Relatório de revisão", { font: "bold", size: 23, color: ink, leading: 28 });
  drawLineText(documentTitle, { font: "regular", size: 12, color: muted, leading: 18 });
  drawLineText(`${record.standard || "ABNT"} · ${record.documentType || "Tipo não informado"} · ${languageLabel}`, { font: "regular", size: 9, color: muted, leading: 13 });
  drawLineText(`Arquivo de origem: ${sourceName} · Gerado em: ${dateLabel}`, { font: "regular", size: 8.5, color: muted, leading: 14 });
  drawRule(y + 1, ember);
  y -= 13;

  const summary = String(report.executive_summary || "Não foi fornecido resumo executivo.");
  const summaryLines = wrapParagraph(summary, contentWidth - 24, "regular", 10);
  const summaryHeight = Math.max(48, summaryLines.length * 14 + 24);
  ensureSpace(summaryHeight + 18);
  const summaryBottom = y - summaryHeight;
  drawRect(margin, summaryBottom, contentWidth, summaryHeight, [0.965, 0.953, 0.925], [0.86, 0.82, 0.75]);
  y -= 16;
  drawLineText("Resumo executivo", { font: "bold", size: 8, color: ember, leading: 13 });
  addParagraph(summary, { size: 10, color: ink, leading: 14, after: 0 });
  y = summaryBottom - 13;

  const metadataAuditFields = Array.isArray(record.metadataAudit?.fields) ? record.metadataAudit.fields : [];
  if (metadataAuditFields.length) {
    addSection("Dados de identificação considerados");
    for (const field of metadataAuditFields) {
      const status = field.provided ? "preenchimento registrado na interface" : field.required ? "pendente" : "não preenchido (quando aplicável)";
      addBullet(`${field.label}: ${status}.`);
    }
  }

  const countPhrase = (count, singular, plural) => `${count} ${count === 1 ? singular : plural}`;
  drawLineText([
    countPhrase(counts.conforme || 0, "item conforme", "itens conformes"),
    countPhrase(counts.atencao || 0, "item de atenção", "itens de atenção"),
    countPhrase(counts.nao_verificado || 0, "item não verificado", "itens não verificados")
  ].join(" · "), { font: "bold", size: 9, color: muted, leading: 15 });

  addSection("Checklist de conformidade");
  if (!checklist.length) addParagraph("Nenhum critério foi retornado.");
  for (const item of checklist) {
    addItemTitle(String(item.criterion || "Critério"), `${statusText(item.status)} · Prioridade ${priorityText(item.priority)}`);
    addParagraph(item.recommendation || "Sem recomendação registrada.", { size: 9.5, leading: 13, after: 2 });
    addParagraph(`Evidência: ${item.evidence || "Não informada."}`, { size: 8.5, color: muted, leading: 11.5, after: 9 });
  }

  addSection("Sugestões gramaticais, coesão e coerência");
  const grammarSuggestions = Array.isArray(report.grammar_suggestions) ? report.grammar_suggestions : [];
  if (!grammarSuggestions.length) addParagraph("Nenhuma sugestão gramatical individual foi identificada.", { size: 9.5 });
  grammarSuggestions.forEach((item, index) => {
    addItemTitle(`${index + 1}. ${item.category || "Revisão textual"}`, `Prioridade ${priorityText(item.severity)}`);
    addParagraph("Trecho original:", { font: "bold", size: 8.5, color: muted, leading: 11, after: 2 });
    addParagraph(`“${item.original_excerpt || "Trecho não informado."}”`, { font: "italic", size: 9.5, color: ink, indent: 8, leading: 13, after: 4 });
    addParagraph(`O que observar: ${item.explanation || "Conferência necessária."}`, { size: 9.5, leading: 13, after: 3 });
    addParagraph(`Sugestão de redação: ${item.suggested_rewrite || "Revisar manualmente."}`, { size: 9.5, color: sage, leading: 13, after: 3 });
    addParagraph("Esta sugestão não foi aplicada ao documento. A decisão de alterar o texto permanece com o autor.", { size: 8, font: "italic", color: muted, leading: 10.5, after: 9 });
  });

  addSection("Orientações sobre conteúdo e elementos pendentes");
  const advisories = [...new Set((record.formattingAdvisories || []).filter(Boolean).map(String))];
  if (!advisories.length) addParagraph("Nenhuma orientação adicional foi registrada nesta categoria.", { size: 9.5 });
  advisories.forEach(addBullet);

  addSection("Sugestões gerais de coesão e clareza");
  const cohesion = Array.isArray(report.cohesion_suggestions) ? report.cohesion_suggestions : [];
  if (!cohesion.length) addParagraph("Nenhuma sugestão geral foi registrada.", { size: 9.5 });
  cohesion.forEach(addBullet);

  addSection("Observações sobre referências");
  const referenceNotes = Array.isArray(report.reference_notes) ? report.reference_notes : [];
  if (!referenceNotes.length) addParagraph("Nenhuma observação específica sobre referências foi retornada.", { size: 9.5 });
  referenceNotes.forEach((item, index) => {
    addItemTitle(`${index + 1}. ${item.original || "Referência"}`);
    addParagraph(`Observação: ${item.observation || "Conferência necessária."}`, { size: 9.5, leading: 13, after: 3 });
    addParagraph(`Orientação: ${item.suggestion || "Consulte a fonte original."}`, { size: 9.5, color: muted, leading: 13, after: 8 });
  });

  addSection("Análise de imagens e elementos visuais");
  const imageObservations = Array.isArray(report.image_observations) ? report.image_observations : [];
  if (!imageObservations.length) {
    addParagraph(record.visualPagesSent
      ? "As prévias visuais foram encaminhadas ao modelo, mas não foram retornadas observações específicas."
      : "Nenhuma prévia visual foi disponibilizada para esta análise.", { size: 9.5 });
  }
  imageObservations.forEach((item, index) => {
    const movement = item.movement_class === "mandatory_with_evidence"
      ? `Possível exigência normativa a validar: ${item.normative_evidence || "não detalhada"}. Não houve movimentação automática.`
      : item.movement_class === "suggestion_optional"
        ? "Melhoria opcional: somente sugestão; não reposicionar automaticamente."
        : "Nenhuma movimentação indicada.";
    addItemTitle(`${index + 1}. Página ${item.page || "não identificada"} — ${item.description || "Elemento visual"}`);
    addParagraph(`Relação com o texto: ${item.relation_to_text || "Não informada."}`, { size: 9.5, leading: 13, after: 3 });
    addParagraph(`Legenda e fonte: ${item.caption_source_observation || "Não informada."}`, { size: 9.5, leading: 13, after: 3 });
    addParagraph(`Apresentação: ${item.layout_observation || "Não informada."}`, { size: 9.5, leading: 13, after: 3 });
    addParagraph(`Recomendação: ${item.recommendation || "Conferência humana necessária."}`, { size: 9.5, leading: 13, after: 3 });
    addParagraph(`Política de posicionamento: ${movement}`, { size: 8.5, color: muted, leading: 11.5, after: 8 });
  });
  addParagraph("Política do Lumen: imagens não são movidas por preferência estética. Somente uma exigência normativa expressa, confirmada por revisão humana, pode justificar reposicionamento.", { size: 8.5, font: "italic", color: muted, leading: 11.5, after: 5 });

  addSection("Critérios recuperados pela busca semântica");
  const criteria = Array.isArray(record.criteria) ? record.criteria : [];
  if (!criteria.length) addParagraph("Nenhum critério foi recuperado pela busca semântica.", { size: 9.5 });
  criteria.forEach((item, index) => {
    addItemTitle(`${index + 1}. ${item.area || "Critério"}`);
    addParagraph(item.criterion || "Descrição não informada.", { size: 9.5, leading: 13, after: 2 });
    if (Number.isFinite(Number(item.similarity))) addParagraph(`Similaridade calculada: ${(Number(item.similarity) * 100).toFixed(1)}%`, { size: 8.5, color: muted, leading: 11.5, after: 7 });
  });

  const limitationCandidates = [
    ...(report.limitations || []),
    ...(record.documentWarnings || []),
    "A formatação automática aplica somente os parâmetros programados para a norma e o tipo de trabalho selecionados; não substitui a conferência da norma oficial nem o manual da instituição.",
    ...(record.sourceType === "PDF" ? ["A reconstrução a partir de PDF reorganiza o texto extraído. Figuras incorporadas, tabelas complexas, colunas e paginação original podem não ser preservadas no arquivo formatado."] : []),
    ...(record.ocrUsed ? ["O OCR pode confundir letras, números, acentos e símbolos. Confira o texto extraído antes de utilizar o documento."] : []),
    "O Lumen não verifica a autenticidade ou existência real das fontes, não detecta plágio e não conclui fraude acadêmica."
  ].filter(Boolean).map(String);
  const limitations = [];
  for (const candidate of limitationCandidates) {
    const normalized = candidate.toLocaleLowerCase("pt-BR").replace(/\s+/g, " ").trim();
    const matchIndex = limitations.findIndex((existing) => {
      const existingNormalized = existing.toLocaleLowerCase("pt-BR").replace(/\s+/g, " ").trim();
      return existingNormalized.includes(normalized) || normalized.includes(existingNormalized);
    });
    if (matchIndex < 0) limitations.push(candidate);
    else if (candidate.length > limitations[matchIndex].length) limitations[matchIndex] = candidate;
  }
  const estimatedLimitHeight = limitations.reduce((total, item) => total + wrapParagraph(item, contentWidth - 8, "regular", 9.2).length * 12 + 2, 0) + 58;
  if (y - estimatedLimitHeight < bottomLimit) newPage();
  addSection("Limitações e itens que exigem conferência");
  limitations.forEach((item) => addParagraph(`- ${item}`, { size: 9.2, color: ink, indent: 8, leading: 12, after: 2 }));
  y -= 6;
  addParagraph("Relatório gerado com apoio de inteligência artificial. As sugestões não são aplicadas ao trabalho. O autor deve revisar os apontamentos, conferir as normas oficiais e decidir manualmente quais alterações realizar.", { size: 8.5, font: "italic", color: muted, leading: 11.5, after: 0 });

  const totalPages = pages.length;
  pages.forEach((page, index) => {
    page.push(`q ${lineColor.map((part) => part.toFixed(3)).join(" ")} RG 0.55 w ${margin} 39 m ${(pageWidth - margin).toFixed(2)} 39 l S Q`);
    const pageLabel = `Página ${index + 1} de ${totalPages}`;
    const labelWidth = measure(pageLabel, "regular", 7.5);
    page.push(`q ${colorOperator(muted)} BT /F1 7.5 Tf 1 0 0 1 ${margin} 25 Tm ${hexString("Lumen — Relatório de revisão", unsupported)} Tj ET Q`);
    page.push(`q ${colorOperator(muted)} BT /F1 7.5 Tf 1 0 0 1 ${(pageWidth - margin - labelWidth).toFixed(2)} 25 Tm ${hexString(pageLabel, unsupported)} Tj ET Q`);
  });

  const bytes = assemblePdf(pages, `Relatório de revisão — ${documentTitle}`);
  return {
    blob: new Blob([bytes], { type: "application/pdf" }),
    fileName: buildReviewPdfFilename(record.fileName || "", documentTitle),
    pageCount: pages.length,
    unsupportedCharacters: [...unsupported]
  };
}
