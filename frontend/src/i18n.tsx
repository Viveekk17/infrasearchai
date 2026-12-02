import { createContext, useContext } from "react";

export type Lang = "en" | "mr";

const MR: Record<string, string> = {
  "Pulse of Nashik": "नाशिकची नाडी",
  "Valuate": "मूल्यांकन",
  "Explore zones": "भाग पहा",
  "Compare": "तुलना",
  "Model lab": "मॉडेल लॅब",
  "Settings": "सेटिंग्ज",
  "Start a valuation": "मूल्यांकन सुरू करा",
  "Industrial shed": "औद्योगिक शेड",
  "Plot": "भूखंड",
  "Flat": "सदनिका",
  "Building": "इमारत",
  "Where": "कुठे",
  "What": "काय",
  "Show us": "फोटो",
  "Details": "तपशील",
  "Result": "निकाल",
  "Next": "पुढे",
  "Back": "मागे",
  "Most likely value": "संभाव्य मूल्य",
  "Local engine": "स्थानिक इंजिन",
  "Gemini AI": "Gemini AI",
  "Time machine": "टाइम मशीन",
  "today": "आज",
  "history": "इतिहास",
  "forecast": "अंदाज",
  "Why this price": "ही किंमत का",
  "Risk flags": "जोखीम",
  "Comparable sales": "तुलनात्मक विक्री",
  "Five-year outlook": "पाच वर्षांचा अंदाज",
  "Report": "अहवाल",
};

export const LangCtx = createContext<{ lang: Lang; setLang: (l: Lang) => void }>({ lang: "en", setLang: () => {} });

export function useT() {
  const { lang } = useContext(LangCtx);
  return (s: string) => (lang === "mr" && MR[s]) || s;
}
