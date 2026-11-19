"use client";

import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from "react";
import { THEMES, isValidTheme, isDarkTheme, type Theme } from "@/lib/theme";

export type { Theme };

interface ThemeContextValue {
  theme: Theme;
  toggleTheme: () => void;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: "light",
  toggleTheme: () => {},
  setTheme: () => {},
});

const STORAGE_KEY = "heph-theme";

function applyTheme(newTheme: Theme) {
  try {
    localStorage.setItem(STORAGE_KEY, newTheme);
  } catch {
    // Ignore storage errors
  }
  document.documentElement.setAttribute("data-theme", newTheme);
  document.documentElement.style.colorScheme = isDarkTheme(newTheme) ? "dark" : "light";
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  // Default to "light" mode as requested by product stakeholders
  const [theme, setThemeState] = useState<Theme>("light");

  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (isValidTheme(stored)) {
        setThemeState(stored);
        document.documentElement.setAttribute("data-theme", stored);
        document.documentElement.style.colorScheme = isDarkTheme(stored as Theme)
          ? "dark"
          : "light";
      } else {
        // Default: light
        setThemeState("light");
        document.documentElement.setAttribute("data-theme", "light");
        document.documentElement.style.colorScheme = "light";
      }
    } catch {
      // Fallback
      document.documentElement.setAttribute("data-theme", "light");
    }
  }, []);

  const setTheme = useCallback((newTheme: Theme) => {
    if (!isValidTheme(newTheme)) return;
    setThemeState(newTheme);
    applyTheme(newTheme);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((curr) => {
      // The classic toggle is kept: dark <-> light (evaluation variants via the dropdown).
      const next: Theme = curr === "dark" ? "light" : "dark";
      applyTheme(next);
      return next;
    });
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}

export { THEMES };
