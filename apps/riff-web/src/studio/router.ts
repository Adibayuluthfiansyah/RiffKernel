export type WorkspaceRoute = "studio" | "jam" | "explore" | "mine" | "community";

const routeToHash: Record<WorkspaceRoute, string> = {
  studio: "#/studio",
  jam: "#/jam",
  explore: "#/explore",
  mine: "#/my-tones",
  community: "#/community",
};

const hashToRoute: Record<string, WorkspaceRoute> = {
  "#/studio": "studio",
  "#/jam": "jam",
  "#/explore": "explore",
  "#/my-tones": "mine",
  "#/community": "community",
};

export function isToneFragment(hash: string): boolean {
  return hash.startsWith("#tone-");
}

export function parseRoute(hash: string): WorkspaceRoute {
  const normalized = hash.replace(/\/+$/, "");
  return hashToRoute[normalized] ?? "studio";
}

export function routeHash(route: WorkspaceRoute): string {
  return routeToHash[route];
}

export function navigateTo(route: WorkspaceRoute, replace = false): void {
  const target = routeToHash[route];
  if (location.hash === target) return;
  if (replace) {
    history.replaceState(null, "", target);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  } else {
    location.hash = target;
  }
}
