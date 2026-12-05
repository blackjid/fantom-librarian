import type { AssetRow, LoadInfo, LoadState, NeededCode, Song } from "@/lib/api";

/** What an asset that names no expansion reads as: the backend leaves it out. */
const PLAYS: LoadInfo = { kind: "scene", state: "plays", codes: [], archived: false };

/** One asset's verdict and the codes behind it, from the backend's own rule. */
export function infoOf(infos: Record<number, LoadInfo>, id: number): LoadInfo {
  return infos[id] ?? PLAYS;
}

/** The codes that keep an asset from playing: any that is not loaded. */
export function blocking(info: LoadInfo): NeededCode[] {
  return info.codes.filter((n) => n.holding !== "loaded");
}

/** The blocking codes as one short label: `EXZ005 +1`. */
export function blockingLabel(info: LoadInfo): string {
  const blocked = blocking(info).map((n) => n.code);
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

/**
 * Why a row matched the search when its name did not. Says nothing unless it can name the field
 * that actually contains the query.
 */
export function matchNote(asset: AssetRow, search: string, songs: Song[]): string {
  const q = search.trim().toLowerCase();
  if (!q || asset.fantom_name.toLowerCase().includes(q)) return "";
  const has = (text: string) => text.toLowerCase().includes(q);
  const song = songs.find(
    (s) => s.links.some((l) => l.asset_id === asset.id) && has(`${s.title} ${s.artist}`),
  );
  if (song) return `song: ${song.title}${song.artist ? ` (${song.artist})` : ""}`;
  if (asset.detail.kind === "scene") {
    const zone = asset.detail.zones.find((z) => z.state !== "unused" && has(z.tone));
    if (zone) return `zone ${zone.number}: ${zone.tone}`;
  }
  if (has(asset.memo)) return `memo: ${asset.memo}`;
  if (has(asset.note)) return `note: ${asset.note}`;
  if (has(asset.imported_name)) return `imported as ${asset.imported_name}`;
  return "";
}

/** The zone a search matched a scene through (`zone 3: Name`), so selecting the scene lands there. */
export function matchZone(asset: AssetRow, search: string, songs: Song[]): number | undefined {
  const found = /^zone (\d+):/.exec(matchNote(asset, search, songs));
  return found ? Number(found[1]) : undefined;
}
