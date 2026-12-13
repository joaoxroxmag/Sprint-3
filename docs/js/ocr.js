export async function readFile(file, onProgress = () => {}) {
  const extension = file.name.toLowerCase().split(".").pop();
  if (extension === "txt") {
    if (file.size > 2 * 1024 * 1024) throw new Error("Arquivos TXT devem ter até 2 MB.");
    const text = await file.text();
    if (!text.trim()) throw new Error("O arquivo TXT está vazio.");
    onProgress(100, "Arquivo textual carregado.");
    return { text, method: "Leitura local de TXT", ocr: false, visualPages: [], warnings: [] };
  }
  if (extension === "pdf") {
    if (file.size > 15 * 1024 * 1024) throw new Error("PDFs devem ter até 15 MB.");
    const module = await import("./pdf-reader.js");
    return module.extractPdf(file, onProgress);
  }
  throw new Error("Formato não suportado. Utilize somente arquivos TXT ou PDF.");
}
