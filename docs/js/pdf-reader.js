import { normalizeOcrReferencePlaceholder } from "./text-utils.js";

function getPageLines(items) {
  const rows = [];
  for (const item of items) {
    if (typeof item.str !== "string" || !item.str.trim()) continue;
    const transform = item.transform || [];
    const x = Number(transform[4] || 0);
    const y = Number(transform[5] || 0);
    const fontSize = Math.max(7, Math.abs(Number(transform[3] || 12)));
    let row = rows.find((entry) => Math.abs(entry.y - y) <= Math.max(2.5, fontSize * 0.22));
    if (!row) {
      row = { y, items: [], fontSize };
      rows.push(row);
    }
    row.items.push({ x, width: Number(item.width || 0), text: item.str, fontSize });
    row.fontSize = Math.max(row.fontSize, fontSize);
  }
  rows.sort((a, b) => b.y - a.y);
  const lines = [];
  let previousY = null;
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
    let line = "";
    let lastEnd = null;
    for (const item of row.items) {
      const gap = lastEnd === null ? 0 : item.x - lastEnd;
      if (line && gap > item.fontSize * 0.15 && !line.endsWith(" ")) line += " ";
      line += item.text;
      lastEnd = item.x + item.width;
    }
    const verticalGap = previousY === null ? 0 : previousY - row.y;
    const separator = previousY !== null && verticalGap > row.fontSize * 1.45 ? "\n\n" : "\n";
    if (line.trim()) lines.push({ text: line.trim(), separator });
    previousY = row.y;
  }
  return lines.map((item, index) => `${index ? item.separator : ""}${item.text}`).join("").trim();
}

function pageHasImages(operatorList, ops) {
  const names = ["paintImageXObject", "paintJpegXObject", "paintInlineImageXObject", "paintImageMaskXObject", "paintImageMaskXObjectGroup", "paintSolidColorImageMask"];
  const codes = names.map((name) => ops?.[name]).filter((value) => typeof value === "number");
  return operatorList.fnArray.some((fn) => codes.includes(fn));
}

async function renderPage(page, maxWidth = 1200) {
  const original = page.getViewport({ scale: 1 });
  const scale = Math.min(1.35, maxWidth / original.width);
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: context, viewport }).promise;
  const dataUrl = canvas.toDataURL("image/jpeg", 0.66);
  const data = dataUrl.slice(dataUrl.indexOf(",") + 1);
  canvas.width = 0;
  canvas.height = 0;
  return { dataUrl, data };
}

export async function extractPdf(file, onProgress = () => {}) {
  if (!window.pdfjsLib) throw new Error("PDF.js não foi carregado. Verifique sua conexão e atualize a página.");
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js";
  const bytes = await file.arrayBuffer();
  const pdf = await window.pdfjsLib.getDocument({ data: bytes }).promise;
  if (pdf.numPages > 15) throw new Error("O PDF ultrapassa o limite de 15 páginas da implementação atual.");
  const ops = window.pdfjsLib.OPS || {};
  const pages = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const [content, operatorList] = await Promise.all([page.getTextContent(), page.getOperatorList()]);
    const pageText = getPageLines(content.items || []);
    const hasImages = pageHasImages(operatorList, ops);
    pages.push({ page, text: pageText, pageNumber, hasImages });
    onProgress(Math.round((pageNumber / pdf.numPages) * 18), `Lendo PDF: página ${pageNumber}/${pdf.numPages}`);
  }
  const pagesNeedingOcr = pages.filter((item) => item.text.length < 35);
  if (pagesNeedingOcr.length && !window.Tesseract) throw new Error("O PDF contém páginas digitalizadas, mas o Tesseract.js não foi carregado.");
  const visualCandidates = pages.filter((item) => item.hasImages || item.text.length < 35).slice(0, 4);
  const visualPages = [];
  const visualSet = new Set(visualCandidates.map((item) => item.pageNumber));
  const output = [];
  let worker = null;
  if (pagesNeedingOcr.length) {
    worker = await window.Tesseract.createWorker("por+eng", 1, {
      logger: (message) => {
        if (message.status === "recognizing text") onProgress(Math.round(18 + (message.progress || 0) * 68), "Reconhecendo texto digitalizado em português e inglês...");
      }
    });
  }
  try {
    for (let index = 0; index < pages.length; index += 1) {
      const item = pages[index];
      let rendered = null;
      if (visualSet.has(item.pageNumber)) {
        rendered = await renderPage(item.page);
        visualPages.push({ pageNumber: item.pageNumber, data: rendered.data, dataUrl: rendered.dataUrl, mimeType: "image/jpeg" });
      }
      if (item.text.length < 35) {
        if (!rendered) rendered = await renderPage(item.page);
        const result = await worker.recognize(rendered.dataUrl);
        const recognizedText = normalizeOcrReferencePlaceholder(result.data.text || "");
        output.push(`[Página ${item.pageNumber} — texto reconhecido por OCR]\n${recognizedText.trim()}`);
      } else {
        output.push(`[Página ${item.pageNumber}]\n${item.text}`);
      }
      onProgress(Math.round(18 + ((index + 1) / pages.length) * 72), `Extraindo conteúdo: página ${item.pageNumber}/${pages.length}`);
    }
  } finally {
    if (worker) await worker.terminate();
  }
  const warnings = [];
  if (pages.filter((item) => item.hasImages).length > 4) warnings.push("O PDF contém mais páginas com imagens do que o limite de prévias visuais da implementação atual; somente quatro páginas foram selecionadas para análise multimodal.");
  if (pages.some((item) => item.hasImages)) warnings.push("As prévias das páginas com imagens são usadas na análise visual. A reconstrução formatada não reintegra automaticamente as figuras em suas posições originais.");
  if (pagesNeedingOcr.length) warnings.push("OCR pode confundir letras, números, acentos e símbolos. Revise o texto extraído antes de continuar.");
  onProgress(95, "Extração do PDF concluída.");
  return {
    text: output.join("\n\n"),
    method: pagesNeedingOcr.length ? "PDF.js + Tesseract.js (OCR local)" : "PDF.js (texto selecionável)",
    ocr: pagesNeedingOcr.length > 0,
    visualPages,
    warnings
  };
}
