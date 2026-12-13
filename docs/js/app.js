import { readFile } from "./ocr.js";
import { retrieveCriteria } from "./semantic-search.js";
import { analyzeWithGemini } from "./gemini.js";
import { readHistory, saveHistory, clearHistory } from "./history.js";
import { detectLanguage } from "./text-utils.js";
import { buildFormattedDocument } from "./document-formatter.js";
import { createFormattedPdf, createReviewPdf } from "./pdf-export.js";
import { FORMATTING_STANDARD, normalizeDocumentType, getDocumentProfile } from "./document-types.js";

const $ = (id) => document.getElementById(id);
const textArea = $("document-text");
const fileInput = $("document-file");
const keyInput = $("gemini-key");
const analyzeButton = $("analyze-button");
const statusBox = $("status");
const progressBox = $("progress");
const progressBar = $("progress-bar");
const progressText = $("progress-text");
let selectedFileName = "";
let extractionInfo = { method: "Texto colado", ocr: false, warnings: [] };
let visualPages = [];
let currentPdfExport = null;
let currentPdfUrl = "";
let currentReportRecord = null;
let previewRenderId = 0;
let history = readHistory().map((record) => ({ ...record, standard: FORMATTING_STANDARD, documentType: normalizeDocumentType(record.documentType) }));
let activeMetadataProfile = getDocumentProfile($("document-type").value);
const metadataDraftsByProfile = new Map();

function setStatus(message, type = "info") {
  statusBox.textContent = message;
  statusBox.className = `status${type === "error" ? " error" : type === "success" ? " success" : ""}`;
}

function setProgress(value, message) {
  progressBox.hidden = false;
  progressBar.style.width = `${Math.max(0, Math.min(100, value))}%`;
  progressText.textContent = message;
}

function hideProgress() {
  progressBox.hidden = true;
  progressBar.style.width = "0%";
}

function updateCounter() {
  $("char-count").textContent = `${textArea.value.length.toLocaleString("pt-BR")} / 50.000 caracteres`;
}

function createElement(tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (value !== undefined) element.textContent = value;
  return element;
}

function statusLabel(status) {
  if (status === "conforme") return { label: "Conforme", className: "ok" };
  if (status === "atencao") return { label: "Atenção", className: "attention" };
  return { label: "Não verificado", className: "not-assessed" };
}

function addListSection(target, title, items, renderer) {
  const section = createElement("section", "report-section");
  section.append(createElement("h3", "", title));
  if (!items.length) {
    section.append(createElement("p", "empty", "Nenhum apontamento identificado nesta categoria."));
  } else {
    const list = createElement("ul", "result-list");
    for (const item of items) list.append(renderer(item));
    section.append(list);
  }
  target.append(section);
}

function renderReport(record, previews = []) {
  currentReportRecord = record;
  const report = record.report;
  const target = $("report-content");
  target.replaceChildren();
  const summary = createElement("div", "report-summary");
  summary.append(createElement("p", "report-meta", `${FORMATTING_STANDARD} · ${normalizeDocumentType(record.documentType)} · ${record.language === "en" ? "English" : "Português brasileiro"}`));
  summary.append(createElement("p", "", report.executive_summary));
  target.append(summary);

  const metadataFields = record.metadataAudit?.fields || [];
  if (metadataFields.length) {
    addListSection(target, "Dados de identificação considerados", metadataFields, (field) => {
      const li = createElement("li", "result-item");
      const status = field.provided ? "Informado na interface" : field.required ? "Pendente" : "Não informado (quando aplicável)";
      const head = createElement("div", "result-head");
      head.append(createElement("strong", "", field.label));
      head.append(createElement("span", `pill ${field.provided ? "ok" : field.required ? "attention" : "not-assessed"}`, status));
      li.append(head);
      return li;
    });
  }

  const counts = report.checklist.reduce((acc, item) => {
    acc[item.status] = (acc[item.status] || 0) + 1;
    return acc;
  }, {});
  target.append(createElement("p", "report-meta", `${counts.conforme || 0} conformes · ${counts.atencao || 0} itens de atenção · ${counts.nao_verificado || 0} não verificados`));

  addListSection(target, "Checklist de conformidade", report.checklist, (item) => {
    const li = createElement("li", "result-item");
    const head = createElement("div", "result-head");
    const status = statusLabel(item.status);
    head.append(createElement("strong", "", item.criterion));
    head.append(createElement("span", `pill ${status.className}`, status.label));
    li.append(head);
    li.append(createElement("p", "", item.recommendation));
    li.append(createElement("p", "result-evidence", `Evidência: ${item.evidence}`));
    li.append(createElement("p", "report-meta", `Prioridade: ${item.priority}`));
    return li;
  });

  addListSection(target, "Sugestões gramaticais, coesão e coerência", report.grammar_suggestions || [], (item) => {
    const li = createElement("li", "result-item");
    const head = createElement("div", "result-head");
    head.append(createElement("strong", "", item.category));
    head.append(createElement("span", `pill ${item.severity === "alta" ? "high" : item.severity === "baixa" ? "low" : "medium"}`, `Prioridade ${item.severity}`));
    li.append(head);
    li.append(createElement("p", "report-meta", "Trecho original identificado"));
    li.append(createElement("blockquote", "suggestion-quote", item.original_excerpt));
    li.append(createElement("p", "", item.explanation));
    li.append(createElement("p", "suggestion-rewrite", `Sugestão de redação: ${item.suggested_rewrite}`));
    li.append(createElement("p", "report-meta", "Esta sugestão não foi aplicada ao documento.") );
    return li;
  });

  const contentGuidance = record.formattingAdvisories || [];
  if (contentGuidance.length) {
    addListSection(target, "Orientações sobre conteúdo e elementos pendentes", contentGuidance, (item) => createElement("li", "result-item", item));
  }

  addListSection(target, "Sugestões gerais de coesão e clareza", report.cohesion_suggestions || [], (item) => createElement("li", "result-item", item));

  addListSection(target, "Observações sobre referências", report.reference_notes || [], (item) => {
    const li = createElement("li", "result-item");
    li.append(createElement("strong", "", item.original));
    li.append(createElement("p", "", item.observation));
    li.append(createElement("p", "result-evidence", item.suggestion));
    return li;
  });

  const imageSection = createElement("section", "report-section");
  imageSection.append(createElement("h3", "", "Análise de imagens e elementos visuais"));
  if (!(report.image_observations || []).length) {
    imageSection.append(createElement("p", "empty", previews.length ? "As páginas foram enviadas, mas o modelo não retornou observações visuais específicas." : "Nenhuma prévia visual de página foi disponibilizada para análise."));
  } else {
    const cards = createElement("div", "visual-grid");
    for (const item of report.image_observations) {
      const card = createElement("article", "visual-card");
      card.append(createElement("strong", "", `Página ${item.page} — ${item.description}`));
      card.append(createElement("p", "", `Relação com o texto: ${item.relation_to_text}`));
      card.append(createElement("p", "", `Legenda e fonte: ${item.caption_source_observation}`));
      card.append(createElement("p", "", `Apresentação: ${item.layout_observation}`));
      card.append(createElement("p", "", `Recomendação: ${item.recommendation}`));
      if (item.movement_class === "mandatory_with_evidence") card.append(createElement("p", "report-meta", `Possível exigência normativa indicada pelo modelo; requer validação humana: ${item.normative_evidence}`));
      else if (item.movement_class === "suggestion_optional") card.append(createElement("p", "report-meta", "Melhoria opcional: apenas sugestão; não reposicionar automaticamente."));
      else card.append(createElement("p", "report-meta", "Nenhuma movimentação indicada."));
      const preview = previews.find((page) => page.pageNumber === item.page);
      if (preview?.dataUrl) {
        const image = document.createElement("img");
        image.src = preview.dataUrl;
        image.alt = `Prévia da página ${item.page}`;
        card.append(image);
      }
      cards.append(card);
    }
    imageSection.append(cards);
  }
  imageSection.append(createElement("p", "report-meta", "Política do Lumen: imagens não são movidas por preferência estética. Somente uma exigência normativa expressa, confirmada por revisão humana, pode justificar reposicionamento. Esta versão não executa reposicionamento automático."));
  target.append(imageSection);

  addListSection(target, "Critérios recuperados pela busca semântica", record.criteria, (item) => {
    const li = createElement("li", "result-item");
    li.append(createElement("strong", "", item.area));
    li.append(createElement("p", "", item.criterion));
    li.append(createElement("p", "report-meta", `Similaridade calculada: ${(item.similarity * 100).toFixed(1)}%`));
    return li;
  });

  const limitationList = createElement("ul", "");
  for (const item of (report.limitations || [])) limitationList.append(createElement("li", "", item));
  for (const item of (record.documentWarnings || [])) limitationList.append(createElement("li", "", item));
  limitationList.append(createElement("li", "", "A formatação automática aplica somente os parâmetros programados para a norma e o tipo de trabalho selecionados; não substitui a conferência da norma oficial nem o manual da instituição."));
  if (record.sourceType === "PDF") limitationList.append(createElement("li", "", "A reconstrução a partir de PDF reorganiza o texto extraído. Figuras incorporadas, tabelas complexas, colunas e paginação original podem não ser preservadas no arquivo formatado."));
  if (record.ocrUsed) limitationList.append(createElement("li", "", "O OCR pode confundir letras, números, acentos e símbolos. Confira o texto extraído antes de utilizar o documento."));
  limitationList.append(createElement("li", "", "O Lumen não verifica a autenticidade ou existência real das fontes, não detecta plágio e não conclui fraude acadêmica."));
  const limitations = createElement("div", "limitations");
  limitations.append(createElement("strong", "", "Limitações e itens que exigem conferência"), limitationList);
  target.append(limitations);
  $("report-section").hidden = false;
}

function clearDocumentPdf() {
  previewRenderId += 1;
  if (currentPdfUrl) URL.revokeObjectURL(currentPdfUrl);
  currentPdfUrl = "";
  currentPdfExport = null;
  $("document-preview-pages").replaceChildren();
}

async function renderDocumentPreview(formatted, pdfExport) {
  const container = $("document-preview-pages");
  container.replaceChildren();
  previewRenderId += 1;
  const renderId = previewRenderId;
  if (currentPdfUrl) URL.revokeObjectURL(currentPdfUrl);
  currentPdfUrl = URL.createObjectURL(pdfExport.blob);
  currentPdfExport = pdfExport;

  $("document-preview-title").textContent = `Lumen — Documento padronizado · ${formatted.standard}`;
  const notes = [formatted.warning, formatted.metadataWarning, ...(formatted.advisories || [])];
  if (pdfExport.unsupportedCharacters.length) {
    notes.push(`Alguns caracteres não disponíveis na fonte PDF padrão foram substituídos: ${pdfExport.unsupportedCharacters.join(" ")}.`);
  }
  $("document-output-note").textContent = notes.filter(Boolean).join(" ");
  $("document-preview-meta").textContent = `${pdfExport.pageCount} ${pdfExport.pageCount === 1 ? "página" : "páginas"} · PDF com texto selecionável`;
  $("document-section").hidden = false;
  $("document-section").scrollIntoView({ behavior: "smooth", block: "start" });

  if (!window.pdfjsLib) {
    container.append(createElement("p", "empty", "A pré-visualização não pôde ser carregada porque PDF.js não está disponível. O botão Salvar em PDF continua disponível."));
    return;
  }

  window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
  try {
    const data = new Uint8Array(await pdfExport.blob.arrayBuffer());
    const pdf = await window.pdfjsLib.getDocument({ data }).promise;
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      if (renderId !== previewRenderId) {
        await pdf.destroy();
        return;
      }
      const page = await pdf.getPage(pageNumber);
      const baseViewport = page.getViewport({ scale: 1 });
      const availableWidth = Math.max(320, Math.min(820, container.clientWidth || 760) - 26);
      const scale = Math.min(1.35, availableWidth / baseViewport.width);
      const viewport = page.getViewport({ scale });
      const pageCard = createElement("div", "pdf-preview-page");
      pageCard.append(createElement("span", "pdf-preview-page-number", `PÁGINA ${pageNumber}`));
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", `Página ${pageNumber} do trabalho padronizado`);
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("O navegador não conseguiu preparar a visualização do PDF.");
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: context, viewport }).promise;
      pageCard.append(canvas);
      container.append(pageCard);
    }
    await pdf.destroy();
  } catch (error) {
    if (renderId === previewRenderId) {
      container.replaceChildren(createElement("p", "empty", `Não foi possível exibir a prévia paginada: ${error.message || "erro de renderização"}. O PDF pode ser salvo pelo botão acima.`));
    }
  }
}

function renderHistory() {
  const list = $("history-list");
  list.replaceChildren();
  if (!history.length) {
    list.append(createElement("p", "empty", "Nenhuma análise nesta sessão."));
    return;
  }
  for (const item of history) {
    const row = createElement("div", "history-item");
    const info = document.createElement("div");
    info.append(createElement("strong", "", item.fileName || item.documentType));
    info.append(createElement("span", "", `${new Date(item.createdAt).toLocaleString("pt-BR")} · ${FORMATTING_STANDARD} · ${normalizeDocumentType(item.documentType)} · ${item.language === "en" ? "EN" : "PT-BR"}`));
    const button = createElement("button", "", "Abrir relatório");
    button.type = "button";
    button.addEventListener("click", () => {
      renderReport(item, []);
      $("report-section").scrollIntoView({ behavior: "smooth", block: "start" });
    });
    row.append(info, button);
    list.append(row);
  }
}

function metadataFromForm() {
  return {
    author: $("meta-author").value.trim(),
    institution: $("meta-institution").value.trim(),
    course: $("meta-course").value.trim(),
    advisor: $("meta-advisor").value.trim(),
    coAdvisor: $("meta-coadvisor").value.trim(),
    city: $("meta-city").value.trim(),
    state: $("meta-state").value.trim().toLocaleUpperCase("pt-BR"),
    year: $("meta-year").value.trim(),
    title: $("meta-title").value.trim(),
    email: $("meta-email").value.trim(),
    authorBio: $("meta-author-bio").value.trim(),
    submissionDate: $("meta-submission-date").value.trim(),
    approvalDate: $("meta-approval-date").value.trim(),
    keywords: $("meta-keywords").value.trim(),
    nature: $("meta-nature").value.trim(),
    area: $("meta-area").value.trim()
  };
}

function updateMetadataFields() {
  const documentType = $("document-type").value;
  const profile = getDocumentProfile(documentType);
  if (profile !== activeMetadataProfile) {
    metadataDraftsByProfile.set(activeMetadataProfile, {
      nature: $("meta-nature").value,
      course: $("meta-course").value
    });
    const savedDraft = metadataDraftsByProfile.get(profile);
    $("meta-nature").value = savedDraft?.nature || "";
    $("meta-course").value = savedDraft?.course || "";
    activeMetadataProfile = profile;
  }
  for (const field of document.querySelectorAll("[data-document-profiles]")) {
    const allowedProfiles = field.dataset.documentProfiles.split(",").map((value) => value.trim());
    field.hidden = !allowedProfiles.includes(profile);
  }

  const isProject = profile === "research-project";
  const isArticle = profile === "article";
  const isGraduate = profile === "graduate-work";
  $("document-type-hint").textContent = {
    article: "Artigo científico — perfil de apresentação para artigo em publicação periódica, com elementos próprios de autoria e resumo.",
    "research-project": "Projeto de pesquisa — folha de rosto, sumário e organização de elementos previstos para o planejamento da pesquisa.",
    "undergraduate-work": "Monografia/TCC — elementos pré-textuais, textuais e pós-textuais de trabalho acadêmico.",
    "graduate-work": "Dissertação/Tese — elementos pré-textuais, textuais e pós-textuais de trabalho acadêmico de pós-graduação."
  }[profile];
  $("meta-institution-label").textContent = isProject ? "Entidade a que o projeto será submetido" : "Instituição";
  $("meta-course-label").textContent = isGraduate ? "Programa de pós-graduação" : "Curso / departamento";
  $("meta-course").placeholder = isGraduate ? "Nome do programa de pós-graduação" : "Curso, departamento ou unidade";
  $("meta-nature-label").textContent = isProject ? "Tipo / identificação do projeto" : "Natureza e objetivo do trabalho";
  $("meta-nature").placeholder = isProject
    ? "Ex.: Projeto de pesquisa apresentado à entidade para avaliação..."
    : "Ex.: Trabalho apresentado como requisito de aprovação na disciplina...";
  $("meta-title-label").textContent = isProject ? "Título do projeto, se necessário" : isArticle ? "Título do artigo, se necessário" : "Título do trabalho, se necessário";
  $("meta-year").previousElementSibling.textContent = isProject ? "Ano de entrega" : "Ano de depósito / entrega";
  $("meta-advisor").previousElementSibling.textContent = isProject ? "Orientador(a), se houver" : "Orientador(a)";
  if (isGraduate) {
    $("meta-nature-label").textContent = "Natureza e objetivo da dissertação/tese";
    $("meta-nature").placeholder = "Ex.: Dissertação ou tese apresentada ao Programa de Pós-Graduação...";
  }
}

function validate() {
  const text = textArea.value.trim();
  if (text.length < 100) return "Insira um documento com pelo menos 100 caracteres.";
  if (text.length > 50000) return "O documento ultrapassa 50.000 caracteres.";
  if (!keyInput.value.trim()) return "Informe uma chave temporária do Gemini.";
  if (!$('consent-data').checked) return "Confirme a leitura do aviso e a autorização de envio ao Gemini.";
  if (!$('human-review').checked) return "Confirme que fará a revisão humana dos resultados.";
  return "";
}


async function runAudit(event) {
  event.preventDefault();
  const validation = validate();
  if (validation) {
    setStatus(validation, "error");
    return;
  }
  analyzeButton.disabled = true;
  analyzeButton.textContent = "Processando...";
  clearDocumentPdf();
  currentReportRecord = null;
  $("document-section").hidden = true;
  $("report-section").hidden = true;
  setStatus("Iniciando o fluxo: extração, busca semântica, análise e formatação.");
  try {
    const documentText = textArea.value.trim();
    const language = detectLanguage(documentText);
    setProgress(2, "Preparando documento e verificando idioma...");
    const documentType = $("document-type").value;
    const semanticCriteria = await retrieveCriteria(documentText, language, setProgress, documentType);
    const sourceType = extractionInfo.method.toLocaleLowerCase().includes("pdf") ? "PDF" : "TEXT";
    const formatted = buildFormattedDocument(documentText, {
      standard: FORMATTING_STANDARD,
      documentType,
      language,
      metadata: metadataFromForm(),
      sourceType
    });
    const analysisMetadata = {
      ...formatted.structure.metadata,
      keywords: formatted.structure.keywords || formatted.structure.metadata?.keywords || ""
    };
    setProgress(76, "Analisando texto, metadados e páginas visuais no Gemini...");
    const result = await analyzeWithGemini({
      text: documentText,
      language,
      standard: FORMATTING_STANDARD,
      documentType,
      criteria: semanticCriteria,
      metadata: analysisMetadata,
      summaryWordCount: formatted.summaryWordCount,
      documentFacts: {
        title: formatted.structure.metadata?.title || formatted.structure.title || "",
        abstract: formatted.structure.abstract || "",
        keywords: formatted.structure.keywords || "",
        detectedSections: (formatted.contentBlocks || []).filter((block) => ["heading", "possible-heading", "references-heading"].includes(block.type)).map((block) => block.text),
        referencesPlaceholderDetected: (formatted.contentBlocks || []).some((block) => block.placeholder)
      },
      visualPages
    }, keyInput.value.trim());
    const pdfExport = createFormattedPdf(formatted, { sourceFileName: selectedFileName });
    const extraWarnings = [...(extractionInfo.warnings || [])];
    if (visualPages.length) extraWarnings.push("Foram encaminhadas prévias de páginas visuais ao Gemini. As figuras não são reinseridas automaticamente no documento reconstruído.");
    const record = {
      id: `${Date.now()}`,
      createdAt: new Date().toISOString(),
      fileName: selectedFileName,
      documentTitle: formatted.structure.metadata?.title || formatted.structure.title || "Documento analisado",
      visualPagesSent: visualPages.length,
      documentType: $("document-type").value,
      standard: FORMATTING_STANDARD,
      language,
      extractionMethod: extractionInfo.method,
      sourceType,
      ocrUsed: extractionInfo.ocr,
      usage: result.usage,
      criteria: semanticCriteria,
      report: result.report,
      metadataAudit: result.metadataAudit,
      summaryWordCount: formatted.summaryWordCount,
      formattingAdvisories: [...(formatted.advisories || []), formatted.metadataWarning].filter(Boolean),
      documentWarnings: extraWarnings
    };
    history = [record, ...history].slice(0, 8);
    const historySaved = saveHistory(history);
    renderHistory();
    setProgress(94, "Gerando pré-visualização paginada do documento...");
    await renderDocumentPreview(formatted, pdfExport);
    renderReport(record, visualPages);
    setProgress(100, "Documento e relatório preparados.");
    setStatus(historySaved
      ? `Processamento concluído. O trabalho formatado e o relatório foram gerados. Extração: ${record.extractionMethod}.` 
      : "Documento e relatório gerados, mas o navegador bloqueou o histórico. Os resultados estão disponíveis nesta página.", "success");
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Falha inesperada durante o processamento.", "error");
    progressText.textContent = "O processamento foi interrompido. Nenhum resultado foi registrado como concluído.";
  } finally {
    analyzeButton.disabled = false;
    analyzeButton.textContent = "Padronizar e revisar";
  }
}

textArea.addEventListener("input", updateCounter);
$("document-type").addEventListener("change", updateMetadataFields);
updateMetadataFields();
fileInput.addEventListener("change", async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  selectedFileName = file.name;
  $("file-name").textContent = file.name;
  try {
    setProgress(0, "Lendo arquivo localmente...");
    visualPages = [];
    const result = await readFile(file, setProgress);
    if (result.text.length > 50000) throw new Error("O texto extraído ultrapassa 50.000 caracteres. Reduza o documento ou selecione um trecho menor; o conteúdo não foi truncado silenciosamente.");
    if (!result.text.trim()) throw new Error("Não foi possível extrair texto do arquivo. O PDF pode estar protegido ou exigir OCR adicional.");
    textArea.value = result.text;
    visualPages = result.visualPages || [];
    extractionInfo = { method: result.method, ocr: result.ocr, warnings: result.warnings || [] };
    updateCounter();
    const visualMessage = visualPages.length ? ` Foram preparadas ${visualPages.length} prévias visuais para análise.` : "";
    setStatus(`${result.ocr ? "OCR executado localmente." : "Texto extraído."} Revise o conteúdo antes de iniciar.${visualMessage}`, "success");
    hideProgress();
  } catch (error) {
    hideProgress();
    setStatus(error instanceof Error ? error.message : "Não foi possível ler o arquivo.", "error");
  }
});

analyzeButton.addEventListener("click", runAudit);
$("clear-button").addEventListener("click", () => {
  textArea.value = "";
  fileInput.value = "";
  keyInput.value = "";
  selectedFileName = "";
  visualPages = [];
  clearDocumentPdf();
  currentReportRecord = null;
  extractionInfo = { method: "Texto colado", ocr: false, warnings: [] };
  metadataDraftsByProfile.clear();
  activeMetadataProfile = getDocumentProfile($("document-type").value);
  $("file-name").textContent = "Nenhum arquivo selecionado";
  ["meta-author", "meta-institution", "meta-course", "meta-advisor", "meta-coadvisor", "meta-city", "meta-state", "meta-year", "meta-title", "meta-email", "meta-author-bio", "meta-submission-date", "meta-approval-date", "meta-keywords", "meta-nature", "meta-area"].forEach((id) => { $(id).value = ""; });
  $("consent-data").checked = false;
  $("human-review").checked = false;
  $("document-section").hidden = true;
  $("report-section").hidden = true;
  updateCounter();
  hideProgress();
  setStatus("Formulário limpo. A chave foi removida do campo.");
});
$("clear-history").addEventListener("click", () => {
  history = [];
  clearHistory();
  renderHistory();
  setStatus("Histórico desta sessão apagado.");
});
$("download-document-button").addEventListener("click", () => {
  if (!currentPdfUrl || !currentPdfExport) return;
  const link = document.createElement("a");
  link.href = currentPdfUrl;
  link.download = currentPdfExport.fileName;
  document.body.append(link);
  link.click();
  link.remove();
});
$("download-report-pdf-button").addEventListener("click", () => {
  if (!currentReportRecord) {
    setStatus("Não há relatório disponível para salvar.", "error");
    return;
  }
  try {
    const exported = createReviewPdf(currentReportRecord);
    const url = URL.createObjectURL(exported.blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = exported.fileName;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    setStatus(`Relatório salvo em PDF: ${exported.fileName}`, "success");
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Não foi possível gerar o PDF do relatório.", "error");
  }
});

window.addEventListener("pagehide", () => { if (currentPdfUrl) URL.revokeObjectURL(currentPdfUrl); });
updateCounter();
renderHistory();
