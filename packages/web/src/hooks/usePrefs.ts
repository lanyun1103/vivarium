import { useEffect, useState } from "react";

export type ThemeName = "day" | "dusk" | "night";
export type MotionMode = "system" | "on" | "off";

const THEME_KEY = "vivarium.theme";
const MOTION_KEY = "vivarium.motion";

function read<T extends string>(key: string, allowed: readonly T[]): T | null {
  try {
    const value = localStorage.getItem(key);
    return allowed.includes(value as T) ? (value as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try { localStorage.setItem(key, value); }
  catch { /* Preferences still apply for this tab when storage is unavailable. */ }
}

/** Scene theme and animation preference, remembered per browser. */
export function usePrefs() {
  const [theme, setThemeState] = useState<ThemeName>(
    () => read(THEME_KEY, ["day", "dusk", "night"] as const) ??
      (matchMedia("(prefers-color-scheme: dark)").matches ? "night" : "day"),
  );
  const [motion, setMotionState] = useState<MotionMode>(
    () => read(MOTION_KEY, ["system", "on", "off"] as const) ?? "system",
  );
  const [systemReduced, setSystemReduced] = useState(
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  );

  useEffect(() => {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setSystemReduced(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const motionOn = motion === "on" || (motion === "system" && !systemReduced);
  useEffect(() => {
    document.documentElement.classList.toggle("motion-off", !motionOn);
  }, [motionOn]);

  return {
    theme,
    setTheme(next: ThemeName) { setThemeState(next); write(THEME_KEY, next); },
    motion,
    motionOn,
    systemReduced,
    cycleMotion() {
      const next: MotionMode = motion === "system" ? "on" : motion === "on" ? "off" : "system";
      setMotionState(next);
      write(MOTION_KEY, next);
    },
  };
}

export type Prefs = ReturnType<typeof usePrefs>;
