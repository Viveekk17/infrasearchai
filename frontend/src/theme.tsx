import { createContext, useContext } from "react";

export type Theme = "light" | "dark";

export const readTheme = (): Theme => {
  try { return localStorage.getItem("nv-theme") === "dark" ? "dark" : "light"; } catch { return "light"; }
};

export const ThemeCtx = createContext<{ theme: Theme; setTheme: (t: Theme) => void }>({ theme: "light", setTheme: () => {} });
export const useTheme = () => useContext(ThemeCtx);
