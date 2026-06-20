export class TranslationProvider {
  constructor(config) {
    this.config = config;
  }

  async translateBatch() {
    throw new Error("translateBatch must be implemented by provider");
  }
}
