# DeepSeek Page Translator

Chrome Manifest V3 extension that translates visible page text with DeepSeek while preserving the original DOM. It only updates `TextNode.textContent`, so tags, CSS, links, images, attributes, layout, and existing page listeners remain intact.

## Folder Structure

- `manifest.json` - Chrome MV3 declaration.
- `src/background/` - service worker, provider abstraction, API calls, retry, and translation cache.
- `src/content/content.js` - DOM traversal, text node mapping, batching, restore, cancel, and MutationObserver.
- `src/popup/` - extension popup UI and settings persistence.
- `src/shared/` - shared language metadata.

## Load In Chrome

1. Open `chrome://extensions`.
2. Enable Developer mode.
3. Click Load unpacked.
4. Select this project folder.
5. Pin DeepSeek Page Translator and open any normal webpage.

## Get A DeepSeek API Key

1. Create or open your DeepSeek Platform account.
2. Go to the API keys section: `https://platform.deepseek.com/api_keys`.
3. Create a key, copy it once, and paste it into the extension popup.

## Publish On Chrome Web Store

1. Create a developer account at the Chrome Web Store Developer Dashboard.
2. Zip the extension folder without local build artifacts or secrets.
3. Upload the ZIP, fill listing details, screenshots, privacy disclosures, and permissions justification.
4. Explain that API keys are stored locally with `chrome.storage.local` and sent only to DeepSeek API endpoints.
5. Submit for review and respond to any policy feedback.

## Architecture Notes

- `background.js` owns provider calls and cache so content scripts never handle API keys directly.
- `content.js` uses `TreeWalker` and keeps a node map, replacing only text node contents.
- New SPA content is detected with a debounced `MutationObserver`.
- Provider selection is isolated behind `createProvider`, so OpenAI or Claude can be added by implementing the same `translateBatch` interface.

## Real Limitations

- Chrome cannot run content scripts on restricted pages such as `chrome://`, the Web Store, PDF viewer internals, and some sandboxed pages.
- Text inside canvas, images, video subtitles, closed shadow DOM, cross-origin iframes, and browser-native controls is not translated.
- Very dynamic pages may add text faster than provider rate limits allow.
- Machine translation can alter text length and affect visual wrapping even when DOM and CSS are preserved.
- DeepSeek outages, quota limits, or invalid JSON responses can pause translation despite retry handling.

## Future Improvements

- Add OpenAI and Claude provider modules.
- Add per-site language presets.
- Add optional shadow DOM traversal for open roots.
- Add import/export for settings.
- Add automated extension tests with Playwright and mocked provider responses.
# prot-deep-translator
