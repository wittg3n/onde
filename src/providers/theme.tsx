import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
type Theme = "dark" | "light" | "system";
const ThemeContext = createContext<{
  theme: Theme;
  select: (value: Theme) => void;
  saveFailed: boolean;
  retrySave: () => void;
} | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, select] = useState<Theme>(() => {
    const initial = document.documentElement.dataset.preference;
    return initial === "system" || initial === "light" ? initial : "dark";
  });
  const [saveFailed, setSaveFailed] = useState(false);
  const [saveAttempt, setSaveAttempt] = useState(0);
  useEffect(() => {
    const system = matchMedia("(prefers-color-scheme: dark)");
    const apply = () =>
      document.documentElement.classList.toggle(
        "dark",
        theme === "dark" || (theme === "system" && system.matches),
      );
    apply();
    try {
      localStorage.setItem("onde.theme", theme);
      setSaveFailed(false);
    } catch {
      setSaveFailed(true); // The selected theme remains applied for this session.
    }
    system.addEventListener("change", apply);
    return () => system.removeEventListener("change", apply);
  }, [theme, saveAttempt]);
  return (
    <ThemeContext.Provider value={{ theme, select, saveFailed, retrySave: () => setSaveAttempt(value => value + 1) }}>
      {children}
    </ThemeContext.Provider>
  );
}
export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("ThemeProvider is required");
  return context;
}
