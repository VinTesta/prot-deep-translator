import { LANGUAGES } from "../shared/languages.js";

const DEFAULT_CONFIG = {
  provider: "deepseek",
  apiKey: "",
  targetLanguage: "pt-BR",
  model: "deepseek-chat"
};

const elements = {
  apiKey: document.querySelector("#apiKey"),
  targetLanguage: document.querySelector("#targetLanguage"),
  translateBtn: document.querySelector("#translateBtn"),
  restoreBtn: document.querySelector("#restoreBtn"),
  cancelBtn: document.querySelector("#cancelBtn"),
  progressBar: document.querySelector("#progressBar"),
  statusText: document.querySelector("#statusText"),
  stateBadge: document.querySelector("#stateBadge")
};

init();

async function init() {
  renderLanguages();
  await loadConfig();
  bindEvents();
  chrome.runtime.onMessage.addListener(handleRuntimeMessage);
}

function renderLanguages() {
  elements.targetLanguage.replaceChildren(
    ...LANGUAGES.map((language) => {
      const option = document.createElement("option");
      option.value = language.code;
      option.textContent = language.label;
      return option;
    })
  );
}

async function loadConfig() {
  const config = await chrome.storage.local.get(DEFAULT_CONFIG);
  elements.apiKey.value = config.apiKey || "";
  elements.targetLanguage.value = config.targetLanguage || DEFAULT_CONFIG.targetLanguage;
}

function bindEvents() {
  elements.apiKey.addEventListener("change", saveConfig);
  elements.targetLanguage.addEventListener("change", saveConfig);
  elements.translateBtn.addEventListener("click", translatePage);
  elements.restoreBtn.addEventListener("click", () => sendToActiveTab({ type: "RESTORE_ORIGINAL" }));
  elements.cancelBtn.addEventListener("click", () => sendToActiveTab({ type: "CANCEL_TRANSLATION" }));
}

async function saveConfig() {
  await chrome.runtime.sendMessage({
    type: "SAVE_CONFIG",
    config: {
      ...DEFAULT_CONFIG,
      apiKey: elements.apiKey.value,
      targetLanguage: elements.targetLanguage.value
    }
  });
}

async function translatePage() {
  await saveConfig();
  if (!elements.apiKey.value.trim()) {
    setStatus("Error", "Add your DeepSeek API key first.", 0);
    return;
  }
  elements.translateBtn.disabled = true;
  setStatus("Working", "Starting page translation...", 2);
  await sendToActiveTab({
    type: "START_TRANSLATION",
    targetLanguage: elements.targetLanguage.value
  });
}

async function sendToActiveTab(message) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    setStatus("Error", "No active tab found.", 0);
    return;
  }

  try {
    await chrome.tabs.sendMessage(tab.id, message);
  } catch {
    setStatus("Error", "This page cannot be translated. Reload the tab and try again.", 0);
    elements.translateBtn.disabled = false;
  }
}

function handleRuntimeMessage(message) {
  if (message?.type !== "TRANSLATION_PROGRESS") return;
  setStatus(message.state || "Working", message.message || "", message.percent || 0);
  elements.translateBtn.disabled = message.state === "Working";
}

function setStatus(state, message, percent) {
  elements.stateBadge.textContent = state;
  elements.statusText.textContent = message;
  elements.progressBar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
}
