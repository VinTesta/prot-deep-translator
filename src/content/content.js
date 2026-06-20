(() => {
  const IGNORED_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "IFRAME", "OBJECT", "EMBED", "SVG", "CANVAS"]);
  const MAX_BATCH_ITEMS = 18;
  const MAX_BATCH_CHARS = 2200;
  const MUTATION_DEBOUNCE_MS = 900;

  let sequence = 0;
  let activeLanguage = "pt-BR";
  let translated = false;
  let running = false;
  let cancelled = false;
  let observer = null;
  let mutationTimer = null;
  let observerPaused = false;

  const records = new Map();
  let nodeIds = new WeakMap();

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message?.type) return false;

    if (message.type === "START_TRANSLATION") {
      startTranslation(message.targetLanguage).then(sendResponse);
      return true;
    }

    if (message.type === "RESTORE_ORIGINAL") {
      cancelTranslation();
      restoreOriginal();
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === "CANCEL_TRANSLATION") {
      cancelTranslation();
      sendProgress("Idle", "Translation cancelled.", progressPercent());
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });

  async function startTranslation(targetLanguage) {
    if (running) return { ok: false, error: "Translation already running." };

    activeLanguage = targetLanguage || activeLanguage;
    cancelled = false;
    running = true;

    try {
      pauseObserver();
      if (translated) restoreOriginal({ keepObserver: false, clearRecords: true });

      const items = collectTextItems(document.body);
      if (items.length === 0) {
        sendProgress("Idle", "No visible text found on this page.", 0);
        return { ok: true };
      }

      sendProgress("Working", `Found ${items.length} text fragments.`, 4);
      await translateItems(items);
      translated = !cancelled;
      if (!cancelled) {
        sendProgress("Done", "Page translated.", 100);
        startObserver();
      }
      return { ok: !cancelled };
    } catch (error) {
      sendProgress("Error", error?.message || "Translation failed.", progressPercent());
      return { ok: false, error: error?.message || "Translation failed." };
    } finally {
      running = false;
      resumeObserver();
    }
  }

  function collectTextItems(root) {
    if (!root) return [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        return isValidTextNode(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });

    const items = [];
    let node = walker.nextNode();

    while (node) {
      if (!nodeIds.has(node)) {
        const original = node.textContent;
        const text = normalizeForTranslation(original);
        if (text) {
          const id = nextId();
          nodeIds.set(node, id);
          records.set(id, {
            id,
            node,
            original,
            translated: null,
            state: "pending"
          });
          items.push({ id, text });
        }
      }
      node = walker.nextNode();
    }

    return items;
  }

  async function translateItems(items) {
    const batches = createBatches(items);
    let completed = 0;

    for (const batch of batches) {
      if (cancelled) break;
      markBatch(batch, "processing");

      const translations = await requestBatchWithFallback(batch);

      if (cancelled) break;
      applyTranslations(translations);
      completed += batch.length;
      sendProgress("Working", `Translated ${completed} of ${items.length} fragments.`, Math.round((completed / items.length) * 96));
    }
  }

  async function requestBatchWithFallback(batch) {
    const response = await chrome.runtime.sendMessage({
      type: "TRANSLATE_BATCH",
      targetLanguage: activeLanguage,
      items: batch
    });

    if (response?.ok) {
      return response.translations || [];
    }

    const error = response?.error || "Translation provider failed.";
    if (batch.length <= 1 || !isRecoverableBatchError(error)) {
      markBatch(batch, "pending");
      throw new Error(error);
    }

    const midpoint = Math.ceil(batch.length / 2);
    const left = batch.slice(0, midpoint);
    const right = batch.slice(midpoint);
    sendProgress("Working", "Retrying a smaller translation batch...", progressPercent());
    return [
      ...(await requestBatchWithFallback(left)),
      ...(await requestBatchWithFallback(right))
    ];
  }

  function createBatches(items) {
    const batches = [];
    let batch = [];
    let charCount = 0;

    for (const item of items) {
      const size = item.text.length;
      if (batch.length && (batch.length >= MAX_BATCH_ITEMS || charCount + size > MAX_BATCH_CHARS)) {
        batches.push(batch);
        batch = [];
        charCount = 0;
      }
      batch.push(item);
      charCount += size;
    }

    if (batch.length) batches.push(batch);
    return batches;
  }

  function applyTranslations(translations) {
    pauseObserver();
    try {
      for (const item of translations) {
        const record = records.get(item.id);
        if (!record?.node || !document.contains(record.node)) continue;
        record.translated = preserveOuterWhitespace(record.original, item.text);
        record.state = "translated";
        record.node.textContent = record.translated;
      }
    } finally {
      resumeObserver();
    }
  }

  function restoreOriginal(options = {}) {
    const { keepObserver = true, clearRecords = false } = options;
    pauseObserver();
    try {
      for (const record of records.values()) {
        if (record.node && document.contains(record.node)) {
          record.node.textContent = record.original;
          record.state = "pending";
        }
      }
      translated = false;
      sendProgress("Idle", "Original text restored.", 0);
      if (clearRecords) {
        records.clear();
        nodeIds = new WeakMap();
        sequence = 0;
      }
    } finally {
      if (keepObserver) resumeObserver();
      else stopObserver();
    }
  }

  function startObserver() {
    if (observer) return;
    observer = new MutationObserver((mutations) => {
      if (observerPaused || cancelled || !translated) return;
      if (!mutations.some(hasRelevantMutation)) return;
      window.clearTimeout(mutationTimer);
      mutationTimer = window.setTimeout(translateNewContent, MUTATION_DEBOUNCE_MS);
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  function stopObserver() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    window.clearTimeout(mutationTimer);
  }

  async function translateNewContent() {
    if (running || cancelled || !translated) return;
    const items = collectTextItems(document.body).filter((item) => records.get(item.id)?.state === "pending");
    if (!items.length) return;

    running = true;
    try {
      sendProgress("Working", `Translating ${items.length} new fragments...`, progressPercent());
      await translateItems(items);
      sendProgress("Done", "New page content translated.", 100);
    } catch (error) {
      sendProgress("Error", error?.message || "Could not translate new content.", progressPercent());
    } finally {
      running = false;
    }
  }

  function hasRelevantMutation(mutation) {
    if (mutation.type === "characterData") {
      return !nodeIds.has(mutation.target) && isValidTextNode(mutation.target);
    }
    return [...mutation.addedNodes].some((node) => {
      if (node.nodeType === Node.TEXT_NODE) return isValidTextNode(node);
      if (node.nodeType !== Node.ELEMENT_NODE) return false;
      return !IGNORED_TAGS.has(node.tagName) && Boolean(node.textContent?.trim());
    });
  }

  function isValidTextNode(node) {
    const raw = node?.textContent || "";
    const text = normalizeForTranslation(raw);
    if (text.length < 2 || !hasLetters(text)) return false;

    const parent = node.parentElement;
    if (!parent || isIgnoredElement(parent)) return false;
    if (!isElementVisible(parent)) return false;

    try {
      const range = document.createRange();
      range.selectNodeContents(node);
      const visible = range.getClientRects().length > 0;
      range.detach();
      return visible;
    } catch {
      return false;
    }
  }

  function isIgnoredElement(element) {
    let current = element;
    while (current && current !== document.body) {
      if (IGNORED_TAGS.has(current.tagName)) return true;
      if (current.hidden || current.getAttribute("aria-hidden") === "true") return true;
      if (current.isContentEditable) return true;
      current = current.parentElement;
    }
    return false;
  }

  function isElementVisible(element) {
    let current = element;
    while (current && current !== document.body) {
      const style = window.getComputedStyle(current);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
        return false;
      }
      current = current.parentElement;
    }
    return true;
  }

  function normalizeForTranslation(text) {
    return String(text || "").replace(/\s+/g, " ").trim();
  }

  function preserveOuterWhitespace(original, translatedText) {
    const source = String(original || "");
    const prefix = source.match(/^\s*/)?.[0] || "";
    const suffix = source.match(/\s*$/)?.[0] || "";
    return `${prefix}${String(translatedText || "").trim()}${suffix}`;
  }

  function hasLetters(text) {
    try {
      return /\p{L}/u.test(text);
    } catch {
      return /[A-Za-z]/.test(text);
    }
  }

  function markBatch(batch, state) {
    for (const item of batch) {
      const record = records.get(item.id);
      if (record) record.state = state;
    }
  }

  function isRecoverableBatchError(error) {
    return /invalid json|json response|empty translation|invalid translation items/i.test(String(error || ""));
  }

  function cancelTranslation() {
    cancelled = true;
  }

  function pauseObserver() {
    observerPaused = true;
  }

  function resumeObserver() {
    observerPaused = false;
  }

  function progressPercent() {
    const total = records.size;
    if (!total) return 0;
    const done = [...records.values()].filter((record) => record.state === "translated").length;
    return Math.round((done / total) * 100);
  }

  function sendProgress(state, message, percent) {
    chrome.runtime.sendMessage({
      type: "TRANSLATION_PROGRESS",
      state,
      message,
      percent
    }).catch(() => {});
  }

  function nextId() {
    sequence += 1;
    return String(sequence);
  }
})();
