import { create } from "zustand";
import { persist } from "zustand/middleware";

interface Listener {
  name: string;
  rename: (name: string) => void;
}

export const useListener = create<Listener>()(
  persist(
    (set) => ({
      name: "Listener",
      rename: (name) => set({ name: name.trim() }),
    }),
    { name: "onde-listener-v1" },
  ),
);

export function initials(name: string) {
  return name
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join("")
    .toLocaleUpperCase();
}
