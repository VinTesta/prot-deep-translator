export const LANGUAGES = [
  { code: "pt-BR", label: "Portuguese (Brazil)" },
  { code: "en", label: "English" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "it", label: "Italian" },
  { code: "ja", label: "Japanese" },
  { code: "ko", label: "Korean" },
  { code: "zh-CN", label: "Chinese (Simplified)" },
  { code: "ar", label: "Arabic" }
];

export function languageLabel(code) {
  return LANGUAGES.find((language) => language.code === code)?.label || code || "Portuguese (Brazil)";
}
