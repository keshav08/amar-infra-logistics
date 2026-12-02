'use client';

import React, { createContext, useContext, useState, useEffect } from 'react';

type Theme = 'dark' | 'light';

interface ThemeContextType {
  theme: Theme;
  toggleTheme: () => void;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

const THEME_STORAGE_KEY = 'siteprocure_theme';

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  // Light is the default everywhere; dark applies only after the user opts in via a toggle.
  const [theme, setThemeState] = useState<Theme>('light');

  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const stored = localStorage.getItem(THEME_STORAGE_KEY) as Theme;
        const initialTheme: Theme = stored === 'light' || stored === 'dark' ? stored : 'light';
        setThemeState(initialTheme);
        const root = document.documentElement;
        if (initialTheme === 'dark') {
          root.classList.add('dark');
        } else {
          root.classList.remove('dark');
        }
      } catch {
        document.documentElement.classList.remove('dark');
      }
    }, 0);
    return () => clearTimeout(t);
  }, []);

  const setTheme = (newTheme: Theme) => {
    setThemeState(newTheme);
    if (typeof document !== 'undefined') {
      const root = document.documentElement;
      if (newTheme === 'dark') {
        root.classList.add('dark');
      } else {
        root.classList.remove('dark');
      }
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, newTheme);
    } catch {
      // ignore
    }
  };

  const toggleTheme = () => {
    const nextTheme: Theme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
  };

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
}
