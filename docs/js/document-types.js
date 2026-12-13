export const FORMATTING_STANDARD = "ABNT";

export const DOCUMENT_TYPES = Object.freeze([
  "Artigo científico",
  "Projeto de pesquisa",
  "Monografia/TCC",
  "Dissertação/Tese"
]);

function fold(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("pt-BR")
    .trim();
}

export function normalizeDocumentType(value) {
  const text = fold(value);
  if (text.includes("artigo")) return "Artigo científico";
  if (text.includes("projeto") && text.includes("pesquisa")) return "Projeto de pesquisa";
  if (text.includes("dissert") || text.includes("tese")) return "Dissertação/Tese";
  if (text.includes("monografia") || text.includes("tcc") || !text) return "Monografia/TCC";
  return "Monografia/TCC";
}

export function getDocumentProfile(value) {
  const type = normalizeDocumentType(value);
  if (type === "Artigo científico") return "article";
  if (type === "Projeto de pesquisa") return "research-project";
  if (type === "Dissertação/Tese") return "graduate-work";
  return "undergraduate-work";
}

export function isAcademicWork(value) {
  const profile = getDocumentProfile(value);
  return profile === "undergraduate-work" || profile === "graduate-work";
}
