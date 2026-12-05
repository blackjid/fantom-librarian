import type { Asset, ExpansionEntry, Holding, LoadState, Song } from "@/lib/api";

export interface Need {
  code: string;
  state: Holding;
}

/**
 * Every known expansion a scene plays: bank zones by their bank code, and wave expansions the
 * bundled tones' partials read from. Codes the inventory does not list are left out.
 */
export function neededExpansions(asset: Asset, entries: ExpansionEntry[]): Need[] {
  if (asset.detail.kind !== "scene") return [];
  const codes = new Set<string>();
  for (const zone of asset.detail.zones) if (zone.state !== "unused") codes.add(zone.bank);
  for (const wave of asset.detail.requirements.wave_expansions) if (wave.product) codes.add(wave.product);
  return entries.filter((e) => codes.has(e.code)).map((e) => ({ code: e.code, state: e.state }));
}

/** The needs that keep a scene from playing, as one short label: `EXZ005 +1`. */
export function blockingLabel(needs: Need[]): string {
  const blocked = needs.filter((n) => n.state !== "loaded").map((n) => n.code);
  return blocked.length > 1 ? `${blocked[0]} +${blocked.length - 1}` : (blocked[0] ?? "");
}

const RANK: Record<LoadState, number> = { plays: 0, loadable: 1, missing: 2 };

/** The worst mark among several scenes, or null for none. */
export function worstLoad(states: (LoadState | undefined)[]): LoadState | null {
  let worst: LoadState | null = null;
  for (const s of states) {
    const state = s ?? "plays";
    if (worst === null || RANK[state] > RANK[worst]) worst = state;
  }
  return worst;
}

/** Why a row matched the search when its name did not: a linked song or a zone's tone. */
export function matchNote(asset: Asset, search: string, songs: Song[]): string {
  const q = search.trim().toLowerCase();
  if (!q || asset.fantom_name.toLowerCase().includes(q)) return "";
  const song = songs.find(
    (s) =>
      s.links.some((l) => l.asset_id === asset.id) && `${s.title} ${s.artist}`.toLowerCase().includes(q),
  );
  if (song) return `song: ${song.title}`;
  if (asset.detail.kind === "scene") {
    const zone = asset.detail.zones.find(
      (z) => z.tone.toLowerCase().includes(q),
    );
    if (zone) return `zone ${zone.number}: ${zone.tone}`;
  }
  return "";
}
