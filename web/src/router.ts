import { useEffect, useState } from "react";

export type Route =
  | { name: "home"; subjectId: string | null }
  | { name: "overview" }
  | { name: "session"; id: string; eventId: string | null }
  | { name: "graph"; claimId: string | null }
  | { name: "subjects" }
  | { name: "subject"; id: string }
  | { name: "voice"; id: string }
  | { name: "cards"; sessionId: string | null }
  | { name: "review" }
  | { name: "settings" }
  | { name: "profile" };

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#/, "") || "/";
  const m = h.match(/^\/s\/([A-Za-z0-9_-]+)(?:\?e=([A-Za-z0-9_-]+))?$/);
  if (m) return { name: "session", id: m[1], eventId: m[2] ?? null };
  const g = h.match(/^\/graph(?:\?c=([A-Za-z0-9_-]+))?$/);
  if (g) return { name: "graph", claimId: g[1] ?? null };
  const sub = h.match(/^\/m\/([A-Za-z0-9_-]+)$/);
  if (sub) return { name: "subject", id: sub[1] };
  if (h === "/subjects") return { name: "subjects" };
  if (h === "/review") return { name: "review" };
  const cards = h.match(/^\/cards(?:\?s=([A-Za-z0-9_-]+))?$/);
  if (cards) return { name: "cards", sessionId: cards[1] ?? null };
  const v = h.match(/^\/voice\/([A-Za-z0-9]+)$/);
  if (v) return { name: "voice", id: v[1] };
  if (h === "/settings") return { name: "settings" };
  if (h === "/overview") return { name: "overview" };
  if (h === "/profile") return { name: "profile" };
  const pick = h.match(/^\/\?m=([A-Za-z0-9_-]+)$/);
  return { name: "home", subjectId: pick ? pick[1] : null };
}

export const go = (path: string) => {
  window.location.hash = path;
};

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parseHash(window.location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}
