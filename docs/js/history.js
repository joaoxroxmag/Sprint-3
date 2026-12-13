const STORAGE_KEY = "lumen.session.history.v1";
const MAX_ITEMS = 8;

export function readHistory() {
  try {
    const value = JSON.parse(sessionStorage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(value) ? value.slice(0, MAX_ITEMS) : [];
  } catch {
    return [];
  }
}

export function saveHistory(items) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(items.slice(0, MAX_ITEMS)));
    return true;
  } catch {
    return false;
  }
}

export function clearHistory() {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    return false;
  }
  return true;
}
