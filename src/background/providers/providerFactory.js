import { DeepSeekProvider } from "./deepseekProvider.js";

export function createProvider(config) {
  switch (config.provider) {
    case "deepseek":
    default:
      return new DeepSeekProvider(config);
  }
}
