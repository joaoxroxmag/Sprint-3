import { KNOWLEDGE_BASE } from "./knowledge-base.js";
import { getDocumentProfile } from "./document-types.js";
import { splitIntoChunks, cosineSimilarity } from "./text-utils.js";

let extractorPromise;
const criteriaVectorCache = new Map();

async function getExtractor(onProgress) {
  if (!extractorPromise) {
    onProgress(5, "Carregando modelo multilíngue de embeddings (primeiro uso pode demorar)...");
    extractorPromise = import("https://esm.sh/@huggingface/transformers@3.7.2").then(async (library) => {
      library.env.allowRemoteModels = true;
      library.env.allowLocalModels = false;
      library.env.useBrowserCache = true;
      library.env.backends.onnx.wasm.numThreads = 1;
      library.env.backends.onnx.wasm.proxy = false;
      return library.pipeline("feature-extraction", "Xenova/paraphrase-multilingual-MiniLM-L12-v2", { device: "wasm", dtype: "q8" });
    }).catch((error) => {
      extractorPromise = null;
      throw new Error(`Não foi possível carregar o modelo de busca semântica. Verifique a conexão e tente novamente. Detalhe: ${error.message}`);
    });
  }
  return extractorPromise;
}

async function vectorize(extractor, text) {
  const tensor = await extractor(text, { pooling: "mean", normalize: true });
  return Array.from(tensor.data);
}

export async function retrieveCriteria(documentText, language, onProgress = () => {}, documentType = "") {
  const extractor = await getExtractor(onProgress);
  const documentProfile = getDocumentProfile(documentType);
  const criteria = KNOWLEDGE_BASE.filter((item) => (item.standard === "ABNT" || item.standard === "GERAL") && (!item.appliesTo || (Array.isArray(item.appliesTo) ? item.appliesTo.includes(documentProfile) : item.appliesTo === documentProfile)));
  const chunks = splitIntoChunks(documentText);
  if (!chunks.length) throw new Error("Não há texto suficiente para executar a busca semântica.");
  const criteriaVectors = [];
  for (let index = 0; index < criteria.length; index += 1) {
    const item = criteria[index];
    if (!criteriaVectorCache.has(item.id)) {
      const query = `${item.area}. ${item.pt} ${item.en}`;
      criteriaVectorCache.set(item.id, await vectorize(extractor, query));
    }
    criteriaVectors.push(criteriaVectorCache.get(item.id));
    onProgress(10 + Math.round(((index + 1) / criteria.length) * 35), `Indexando critérios semânticos: ${index + 1}/${criteria.length}`);
  }
  const chunkVectors = [];
  for (let index = 0; index < chunks.length; index += 1) {
    chunkVectors.push(await vectorize(extractor, chunks[index]));
    onProgress(45 + Math.round(((index + 1) / chunks.length) * 45), `Comparando trechos do documento: ${index + 1}/${chunks.length}`);
  }
  const ranked = criteria.map((criterion, criterionIndex) => {
    let bestScore = -1;
    let bestChunk = 0;
    for (let chunkIndex = 0; chunkIndex < chunkVectors.length; chunkIndex += 1) {
      const score = cosineSimilarity(criteriaVectors[criterionIndex], chunkVectors[chunkIndex]);
      if (score > bestScore) {
        bestScore = score;
        bestChunk = chunkIndex;
      }
    }
    return {
      id: criterion.id,
      standard: criterion.standard,
      area: criterion.area,
      criterion: language === "en" ? criterion.en : criterion.pt,
      similarity: Number(bestScore.toFixed(4)),
      evidence_context: chunks[bestChunk].slice(0, 650)
    };
  });
  ranked.sort((a, b) => b.similarity - a.similarity);
  const mandatoryByProfile = {
    article: ["article-01", "article-02", "article-03"],
    "research-project": ["project-01", "project-05"],
    "undergraduate-work": ["academic-01", "academic-02", "academic-04", "undergraduate-01"],
    "graduate-work": ["academic-01", "academic-02", "academic-04", "graduate-01"]
  };
  const selected = ranked.slice(0, 8);
  const selectedIds = new Set(selected.map((item) => item.id));
  for (const requiredId of (mandatoryByProfile[documentProfile] || [])) {
    const required = ranked.find((item) => item.id === requiredId);
    if (required && !selectedIds.has(requiredId)) {
      selected.push(required);
      selectedIds.add(requiredId);
    }
  }
  onProgress(95, "Busca semântica concluída.");
  return selected;
}
