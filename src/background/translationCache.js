const CACHE_VERSION = 1;
const CACHE_LIMIT = 2500;
const STORAGE_KEY = "translationCache";

export class TranslationCache {
  constructor(storageArea = chrome.storage.local) {
    this.storageArea = storageArea;
    this.memory = new Map();
    this.loaded = false;
  }

  async load() {
    if (this.loaded) return;
    const stored = await this.storageArea.get(STORAGE_KEY);
    const entries = Array.isArray(stored[STORAGE_KEY]) ? stored[STORAGE_KEY] : [];
    this.memory = new Map(entries.filter(([key, value]) => typeof key === "string" && value?.version === CACHE_VERSION));
    this.loaded = true;
  }

  async getMany(items, targetLanguage, provider) {
    await this.load();
    const hits = [];
    const misses = [];

    for (const item of items) {
      const key = cacheKey(item.text, targetLanguage, provider);
      const cached = this.memory.get(key);
      if (cached?.text) {
        cached.lastUsed = Date.now();
        hits.push({ id: item.id, text: cached.text });
      } else {
        misses.push(item);
      }
    }

    return { hits, misses };
  }

  async setMany(sourceItems, translations, targetLanguage, provider) {
    await this.load();
    const byId = new Map(translations.map((item) => [item.id, item.text]));

    for (const source of sourceItems) {
      const translated = byId.get(source.id);
      if (!translated) continue;
      this.memory.set(cacheKey(source.text, targetLanguage, provider), {
        version: CACHE_VERSION,
        text: translated,
        lastUsed: Date.now()
      });
    }

    await this.trimAndPersist();
  }

  async trimAndPersist() {
    if (this.memory.size > CACHE_LIMIT) {
      const sorted = [...this.memory.entries()].sort((a, b) => (b[1].lastUsed || 0) - (a[1].lastUsed || 0));
      this.memory = new Map(sorted.slice(0, CACHE_LIMIT));
    }
    await this.storageArea.set({ [STORAGE_KEY]: [...this.memory.entries()] });
  }
}

function cacheKey(text, targetLanguage, provider) {
  return `${provider || "deepseek"}:${targetLanguage}:${hashText(normalizeText(text))}`;
}

function normalizeText(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

function hashText(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash += (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
  }
  return (hash >>> 0).toString(36);
}
