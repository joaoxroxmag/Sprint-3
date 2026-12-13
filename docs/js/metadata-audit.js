import { normalizeDocumentType, getDocumentProfile } from "./document-types.js";

const PROFILE_FIELDS = {
  article: [
    { key: "author", label: "Autoria", required: true },
    { key: "institution", label: "Vinculação institucional", required: true },
    { key: "authorBio", label: "Currículo sucinto dos autores", required: true },
    { key: "email", label: "Contato dos autores", required: true },
    { key: "submissionDate", label: "Data de submissão", required: false },
    { key: "approvalDate", label: "Data de aprovação", required: false },
    { key: "course", label: "Curso/departamento", required: false },
    { key: "area", label: "Área de concentração", required: false },
    { key: "title", label: "Título", required: true },
    { key: "keywords", label: "Palavras-chave", required: true }
  ],
  "research-project": [
    { key: "author", label: "Autoria", required: true },
    { key: "institution", label: "Entidade/instituição", required: true },
    { key: "title", label: "Título do projeto", required: true },
    { key: "nature", label: "Identificação e natureza do projeto", required: true },
    { key: "advisor", label: "Orientação", required: false },
    { key: "coAdvisor", label: "Coorientação", required: false },
    { key: "city", label: "Local", required: true },
    { key: "year", label: "Ano", required: true }
  ],
  "undergraduate-work": [
    { key: "author", label: "Autoria", required: true },
    { key: "institution", label: "Instituição", required: true },
    { key: "title", label: "Título", required: true },
    { key: "nature", label: "Natureza e objetivo do trabalho", required: true },
    { key: "courseOrArea", label: "Curso/área de concentração", required: true },
    { key: "advisor", label: "Orientação", required: true },
    { key: "coAdvisor", label: "Coorientação", required: false },
    { key: "city", label: "Local", required: true },
    { key: "year", label: "Ano", required: true },
    { key: "approvalDate", label: "Data de aprovação", required: false }
  ],
  "graduate-work": [
    { key: "author", label: "Autoria", required: true },
    { key: "institution", label: "Instituição", required: true },
    { key: "course", label: "Programa de pós-graduação", required: true },
    { key: "title", label: "Título", required: true },
    { key: "nature", label: "Natureza (dissertação ou tese) e objetivo", required: true },
    { key: "area", label: "Área de concentração", required: true },
    { key: "advisor", label: "Orientação", required: true },
    { key: "coAdvisor", label: "Coorientação", required: false },
    { key: "city", label: "Local", required: true },
    { key: "year", label: "Ano", required: true },
    { key: "approvalDate", label: "Data de aprovação", required: false }
  ]
};

function hasValue(value) {
  return String(value ?? "").trim().length > 0;
}

export function buildMetadataAudit(documentType, metadata = {}) {
  const profile = getDocumentProfile(normalizeDocumentType(documentType));
  const fields = (PROFILE_FIELDS[profile] || PROFILE_FIELDS["undergraduate-work"]).map((field) => {
    const value = field.key === "courseOrArea"
      ? (metadata.course || metadata.area)
      : metadata[field.key];
    return {
      key: field.key,
      label: field.label,
      required: field.required,
      provided: hasValue(value),
      status: hasValue(value) ? "informada" : field.required ? "pendente" : "não informada (quando aplicável)"
    };
  });
  return {
    documentType: normalizeDocumentType(documentType),
    fields,
    missingRequired: fields.filter((field) => field.required && !field.provided).map((field) => field.label)
  };
}
