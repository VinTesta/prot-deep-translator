import { TranslationProvider } from "./baseProvider.js";

const API_URL = "https://api.deepseek.com/chat/completions";
const DEFAULT_MODEL = "deepseek-chat";
const MAX_RETRIES = 4;
const RETRY_BASE_MS = 900;

export class DeepSeekProvider extends TranslationProvider {
  async translateBatch({ items, targetLanguage }) {
    if (!this.config.apiKey) {
      throw new Error("DeepSeek API key is missing.");
    }

    const prompt = [
      `Translate the following JSON array to ${targetLanguage}.`,
      "Preserve ids exactly.",
      "Translate only the text values.",
      "Return ONLY valid JSON.",
      'Return a JSON array with this exact item shape: {"id":"same id","text":"translated text"}.',
      "Do not add explanations, markdown, comments, or extra keys.",
      "",
      JSON.stringify(items)
    ].join("\n");

    const payload = {
      model: this.config.model || DEFAULT_MODEL,
      temperature: 0.1,
      messages: [
        {
          role: "system",
          content: "You are a precise translation engine. You return strict JSON only."
        },
        { role: "user", content: prompt }
      ]
    };

    return this.requestWithRetry(payload);
  }

  async requestWithRetry(payload) {
    let lastError;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      try {
        const response = await fetch(API_URL, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${this.config.apiKey}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify(payload)
        });

        if (response.status === 429 || response.status >= 500) {
          const retryAfterHeader = response.headers.get("retry-after");
          const retryAfter = retryAfterHeader ? Number(retryAfterHeader) : NaN;
          const waitMs = Number.isFinite(retryAfter)
            ? retryAfter * 1000
            : RETRY_BASE_MS * 2 ** attempt;
          throw Object.assign(new Error("DeepSeek rate limit or temporary server error."), {
            retryable: true,
            waitMs,
            status: response.status
          });
        }

        if (!response.ok) {
          const message = await safeResponseText(response);
          throw new Error(`DeepSeek request failed (${response.status}): ${message}`);
        }

        const data = await response.json();
        const content = data?.choices?.[0]?.message?.content;
        try {
          return parseTranslationJson(content);
        } catch (parseError) {
          throw Object.assign(parseError, {
            retryable: true,
            waitMs: RETRY_BASE_MS * 2 ** attempt
          });
        }
      } catch (error) {
        lastError = error;
        if (!error.retryable || attempt === MAX_RETRIES) break;
        await sleep(error.waitMs || RETRY_BASE_MS * 2 ** attempt);
      }
    }

    throw lastError || new Error("DeepSeek request failed.");
  }
}

async function safeResponseText(response) {
  try {
    const text = await response.text();
    return text.slice(0, 300) || "no response body";
  } catch {
    return "unreadable response body";
  }
}

function parseTranslationJson(content, depth = 0) {
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("DeepSeek returned an empty translation.");
  }

  const cleaned = stripCodeFences(content);
  let parsed;

  try {
    parsed = JSON.parse(cleanCommonJsonIssues(cleaned));
  } catch {
    const arrayText = extractJsonArray(cleaned);
    if (!arrayText) {
      throw new Error("DeepSeek returned invalid JSON.");
    }
    parsed = JSON.parse(cleanCommonJsonIssues(arrayText));
  }

  if (typeof parsed === "string" && depth < 2) {
    return parseTranslationJson(parsed, depth + 1);
  }

  if (!Array.isArray(parsed) && parsed && typeof parsed === "object") {
    parsed = parsed.translations || parsed.items || parsed.data || parsed.result;
  }

  if (!Array.isArray(parsed)) {
    throw new Error("DeepSeek response must be a JSON array.");
  }

  return parsed.map((item) => {
    const id = item?.id;
    const text = item?.text ?? item?.translation ?? item?.translatedText;
    if (!item || (typeof id !== "string" && typeof id !== "number") || typeof text !== "string") {
      throw new Error("DeepSeek response contains invalid translation items.");
    }
    return { id: String(id), text };
  });
}

function stripCodeFences(content) {
  return String(content)
    .trim()
    .replace(/^\uFEFF/, "")
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function cleanCommonJsonIssues(jsonText) {
  return jsonText.replace(/,\s*([}\]])/g, "$1").trim();
}

function extractJsonArray(text) {
  const source = String(text || "");
  let start = -1;
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }

    if (char === "[") {
      if (depth === 0) start = i;
      depth += 1;
    } else if (char === "]" && depth > 0) {
      depth -= 1;
      if (depth === 0 && start !== -1) {
        return source.slice(start, i + 1);
      }
    }
  }

  return "";
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(ms, 0)));
}
