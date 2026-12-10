import { useEffect, useState } from "react";

export type Route = { name: "home" } | { name: "session"; id: string } | { name: "settings" } | { name: "profile" };

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#/, "") || "/";
  const m = h.match(/^\/s\/([A-Za-z0-9_-]+)$/);
  if (m) return { name: "session", id: m[1] };
  if (h === "/settings") return { name: "settings" };
  if (h === "/profile") return { name: "profile" };
  return { name: "home" };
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
