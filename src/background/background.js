import { createProvider } from "./providers/providerFactory.js";
import { TranslationCache } from "./translationCache.js";
import { languageLabel } from "../shared/languages.js";

const DEFAULT_CONFIG = {
  provider: "deepseek",
  apiKey: "",
  targetLanguage: "pt-BR",
  model: "deepseek-chat"
};

const cache = new TranslationCache();

chrome.runtime.onInstalled.addListener(async () => {
  const stored = await chrome.storage.local.get(DEFAULT_CONFIG);
  await chrome.storage.local.set({ ...DEFAULT_CONFIG, ...stored });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string") return false;

  if (message.type === "TRANSLATE_BATCH") {
    translateBatch(message)
      .then(sendResponse)
      .catch((error) => sendResponse({ ok: false, error: friendlyError(error) }));
    return true;
  }

  if (message.type === "GET_CONFIG") {
    chrome.storage.local.get(DEFAULT_CONFIG).then((config) => sendResponse({ ok: true, config }));
    return true;
  }

  if (message.type === "SAVE_CONFIG") {
    const config = sanitizeConfig(message.config);
    chrome.storage.local.set(config).then(() => sendResponse({ ok: true, config }));
    return true;
  }

  return false;
});

async function translateBatch(message) {
  const config = await chrome.storage.local.get(DEFAULT_CONFIG);
  const items = validateItems(message.items);
  const targetLanguage = languageLabel(message.targetLanguage || config.targetLanguage);
  const providerName = config.provider || "deepseek";
  const { hits, misses } = await cache.getMany(items, targetLanguage, providerName);

  if (misses.length === 0) {
    return { ok: true, translations: hits, cached: hits.length };
  }

  const provider = createProvider(config);
  const fresh = await provider.translateBatch({ items: misses, targetLanguage });
  validateTranslations(fresh, misses);
  await cache.setMany(misses, fresh, targetLanguage, providerName);

  return {
    ok: true,
    translations: [...hits, ...fresh],
    cached: hits.length
  };
}

function sanitizeConfig(config = {}) {
  return {
    provider: config.provider === "deepseek" ? "deepseek" : DEFAULT_CONFIG.provider,
    apiKey: typeof config.apiKey === "string" ? config.apiKey.trim() : "",
    targetLanguage: typeof config.targetLanguage === "string" ? config.targetLanguage : DEFAULT_CONFIG.targetLanguage,
    model: typeof config.model === "string" && config.model.trim() ? config.model.trim() : DEFAULT_CONFIG.model
  };
}

function validateItems(items) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("No text was found to translate.");
  }

  return items.map((item) => {
    if (!item || typeof item.id !== "string" || typeof item.text !== "string") {
      throw new Error("Invalid translation request.");
    }
    return { id: item.id, text: item.text };
  });
}

function validateTranslations(translations, sourceItems) {
  const sourceIds = new Set(sourceItems.map((item) => item.id));
  for (const item of translations) {
    if (!sourceIds.has(item.id)) {
      throw new Error("Translation response contains an unknown id.");
    }
  }
}

function friendlyError(error) {
  const message = error?.message || "Unexpected translation error.";
  if (/401|403|api key|unauthorized/i.test(message)) return "API key invalid or not authorized.";
  if (/429|rate limit/i.test(message)) return "Rate limit reached. Wait a moment and try again.";
  if (/invalid json|JSON/i.test(message)) return "The AI returned an invalid JSON response. Try again.";
  return message;
}
