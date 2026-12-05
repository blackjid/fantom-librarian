/**
 * The bridge to the Rust side.
 *
 * Every type here mirrors a `serde` type in `fantom-library`, and every function wraps one
 * `#[tauri::command]`. Nothing else in the front end calls `invoke` directly, so if a command's
 * shape changes there is exactly one file to fix.
 */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export type AssetKind = "scene" | "tone";
export type FileStatus = "ok" | "invalid";

/**
 * What a file is for. A whole-instrument backup and a three-scene export are both `.svd`, so the
 * extension alone cannot tell them apart — see `role.rs`.
 */
export type Role = "backup" | "scene-bank" | "tone-bank" | "sample-bank" | "unknown";

/** Why a zone sounds, or does not. */
export type ZoneState = "on" | "muted" | "grouped" | "off" | "unused";

/** A saved set of zone switches the player recalls from a pad. */
export interface KeyboardGroup {
  number: number;
  /** 1-based zone numbers this group switches on. */
  zones: number[];
}

export interface ZoneDetail {
  number: number;
  enabled: boolean;
  muted: boolean;
  state: ZoneState;
  /** Keyboard groups that switch this zone on, if any. */
  groups: number[];
  engine: string;
  bank: string;
  tone: string;
  msb: number;
  lsb: number;
  pc: number;
  key_low: number;
  key_high: number;
  velocity_low: number;
  velocity_high: number;
  level: number;
  pan: number;
  transpose: number;
  octave: number;
  midi_channel: number;
  arpeggio: boolean;
}

/** One user sample or multisample slot an asset plays. Slots are 1-based panel numbers. */
export interface SlotRequirement {
  slot: number;
  /** Null when the file that needs the slot does not carry the directory naming it. */
  name: string | null;
  /** Whether the file carries the content for the slot itself. */
  carried: boolean;
  /** The file holds the slot's audio and it is silence — a deleted sample keeps its slot. */
  silent: boolean;
  /** Bundled tones that play it. */
  played_by: string[];
}

export interface ToneRequirement {
  area: string;
  index: number;
  engine: string;
  name: string | null;
  address: { msb: number; lsb: number; pc: number };
  /** False when the file points at the slot but bundles no sound there. */
  present: boolean;
}

export interface BankRequirement {
  engine: string;
  /** Bank label when confirmed — `EXZ007`, `JP8`, `PR-A`. Null leaves the raw address to speak. */
  bank: string | null;
  tone: string | null;
  address: { msb: number; lsb: number; pc: number };
}

/** An installed wave expansion a tone's partials play waves from. */
export interface WaveExpansion {
  /** The wave group id as the tone stores it. */
  id: number;
  /** The product it decodes to — `EXZ005`. Null for an id outside the decoded range. */
  product: string | null;
}

/** What an asset needs from wherever it is loaded. Mirrors `fantom_core::requirements`. */
export interface Requirements {
  engines: string[];
  user_tones: ToneRequirement[];
  banks: BankRequirement[];
  samples: SlotRequirement[];
  multisamples: SlotRequirement[];
  wave_expansions: WaveExpansion[];
  unclassified: { msb: number; lsb: number; pc: number }[];
  carries_audio: boolean;
}

export interface SceneDetail {
  kind: "scene";
  bpm: number;
  level: number;
  /** Scene icon colour 0..15 (panel colours 1..16); absent on rows not yet rescanned. */
  color?: number | null;
  active_zones: number;
  zones: ZoneDetail[];
  engines: string[];
  /** Empty when the scene leaves its keyboard groups at the factory default. */
  groups: KeyboardGroup[];
  user_tones: string[];
  /** Content that has to be installed before it plays as its author heard it. */
  external_refs: string[];
  /** Content every FANTOM ships with: a dependency, but not one to act on. */
  factory_refs: string[];
  requirements: Requirements;
}

export interface ToneDetail {
  kind: "tone";
  engine: string;
  area: string;
  index: number;
  /** The bank a built-in sound sits in — `PR-A`, `CMN`, `JP8`. Null for a record from a file. */
  bank: string | null;
  /** The address the instrument selects a built-in sound by. */
  address: { msb: number; lsb: number; pc: number } | null;
  /** Roland's category for a built-in sound, e.g. `35:Synth Brass`. */
  category: string | null;
  /** Which model of its engine family the record is — `MODEL` and `ACB` carry one. */
  model_id: number | null;
  requirements: Requirements;
}

export type AssetDetail = SceneDetail | ToneDetail;

export interface AssetSource {
  source_id: number;
  source_name: string;
  file_id: number;
  file_name: string;
  slot: number;
  area: string;
  name_at_import: string;
}

export interface Asset {
  id: number;
  kind: AssetKind;
  fantom_name: string;
  imported_name: string;
  note: string;
  memo: string;
  engine: string;
  detail: AssetDetail;
  /** Whether the instrument ships with it, or one of your files carries it. */
  origin: Origin;
  created_at: number;
  archived_at: number | null;
  tags: string[];
  sources: AssetSource[];
}

/**
 * What a list row reads of a scene: the zones that were ever set up, by name only, and what the
 * scene needs installed. A full {@link Asset} (from `getAsset`) satisfies this too.
 */
export interface SceneRowDetail {
  kind: "scene";
  color?: number | null;
  zones: Pick<ZoneDetail, "number" | "state" | "tone">[];
  external_refs: string[];
  requirements: { wave_expansions: WaveExpansion[] };
}

/** What a list row reads of a tone. A full {@link ToneDetail} satisfies this too. */
export interface ToneRowDetail {
  kind: "tone";
  engine: string;
  bank: string | null;
  address: { msb: number; lsb: number; pc: number } | null;
  category: string | null;
}

/**
 * A row in a list. `listAssets` sends this rather than the full {@link Asset}: a scene's zone
 * parameters and requirements run to kilobytes, and a library lists thousands of rows. Open the
 * asset with `getAsset` for the rest.
 */
export interface AssetRow extends Omit<Asset, "detail" | "created_at"> {
  detail: SceneRowDetail | ToneRowDetail;
}

/** The scenes that play a tone, named, and the zones that do. */
export interface UsedIn {
  /** How many scenes play it; `scenes` lists the first few. */
  total: number;
  scenes: { id: number; name: string; zones: number[] }[];
}

export interface Source {
  id: number;
  name: string;
  vendor: string;
  url: string;
  licence_note: string;
  note: string;
  origin_path: string;
  imported_at: number;
  archived_at: number | null;
  file_count: number;
  asset_count: number;
  files: LibraryFile[];
}

export interface LibraryFile {
  id: number;
  source_id: number;
  /** Path within the import, so five nested `FANTOM.SVD`s stay distinguishable. */
  file_name: string;
  origin_path: string;
  content_hash: string;
  size: number;
  stored_path: string;
  /** The file extension, lowercased. */
  kind: string;
  role: Role;
  status: FileStatus;
  problems: string[];
  asset_count: number;
  sample_count: number;
}

export interface SourceInfo {
  name: string;
  vendor: string;
  url: string;
  licence_note: string;
  note: string;
}

export interface ImportReport {
  source_id: number;
  source_name: string;
  files_imported: number;
  files_skipped: number;
  files_invalid: number;
  scenes_added: number;
  tones_added: number;
  assets_consolidated: number;
  samples_catalogued: number;
  warnings: string[];
}

export interface Tag {
  name: string;
  count: number;
}

export interface SongLink {
  asset_id: number;
  asset_name: string;
  asset_kind: AssetKind;
  note: string;
}

export interface Song {
  id: number;
  title: string;
  artist: string;
  song_key: string;
  notes: string;
  created_at: number;
  links: SongLink[];
}

export interface Query {
  search?: string;
  kind?: AssetKind | null;
  source_id?: number | null;
  /** Narrower than `source_id`: one file within a source. */
  file_id?: number | null;
  song_id?: number | null;
  tags?: string[];
  include_archived?: boolean;
  limit?: number | null;
  /** Engine labels to keep — `MODEL`, `ZEN-Core`. Empty keeps every one. */
  engines?: string[];
  /** Models and expansions to keep, as the facets name them. Empty keeps every one. */
  models?: string[];
  origin?: Origin | null;
  plays?: Plays | null;
  /** Omit assets that need a bundled expansion not installed on this instrument. */
  hide_uninstalled_expansions?: boolean;
  /** Tones only: keep those no scene plays, or those some scene does. */
  used_by?: UsedBy | null;
}

export type UsedBy = "any" | "unused" | "used";

/** How sure a zone's link to a library tone is. Never show a name for `unresolved`. */
export type Confidence = "exact" | "probable" | "unresolved";

export interface ZoneLink {
  scene_id: number;
  /** 1-based, as `ZoneDetail.number`. */
  zone: number;
  tone_id: number | null;
  confidence: Confidence;
  /** The linked tone is archived. */
  archived: boolean;
}

/** Whether a scene sounds as the expansion inventory stands: loaded, owned-not-loaded, unowned. */
export type LoadState = "plays" | "loadable" | "missing";

/** An expansion an asset needs, and what the player holds of it. */
export interface NeededCode {
  code: string;
  holding: Holding;
}

/** Whether an asset plays, and the expansions that decide it. */
export interface LoadInfo {
  kind: AssetKind;
  state: LoadState;
  codes: NeededCode[];
  archived: boolean;
}

/** Where an asset came from: the instrument itself, or one of your files. */
export type Origin = "factory" | "user";

/** What an asset asks of the instrument it is loaded onto. */
export type Plays = "factory-only" | "needs-yours";

/** One value a facet takes, and how much of the scope it accounts for. */
export interface Facet {
  value: string;
  count: number;
}

/** What the current scope can be narrowed by. */
export interface Facets {
  engines: Facet[];
  models: Facet[];
  origins: Facet[];
  plays: Facet[];
}

/** Scene and tone totals for a scope, before its kind filter narrows the list. */
export interface KindCounts {
  scenes: number;
  tones: number;
}

export interface Stats {
  scenes: number;
  tones: number;
  sources: number;
  songs: number;
  samples: number;
}

/** Which installation has the library open. Mirrors `Installation` in the desktop crate. */
export type Installation = "personal" | "development";

/** What opening a library had to do to bring it up to this build. */
export interface Upgrade {
  from_format: number;
  to_format: number;
  /** The copy taken before anything was written, beside the library itself. */
  backup_path: string;
}

export interface WorkspaceInfo {
  path: string;
  name: string;
  installation: Installation;
  /** Null when the library was already current, which is every ordinary launch. */
  upgrade: Upgrade | null;
  stats: Stats;
}

/** How the panel groups a long list of expansions. Mirrors `fantom_core::expansions::Family`. */
export type ExpansionFamily = "wave" | "super-natural" | "model" | "v-piano" | "other";

/**
 * One expansion in this library's inventory.
 *
 * `owned` and `installed` are independent: the FANTOM's slots are finite, so an expansion can be
 * bought and not loaded, and "buy it" and "load it" are different things to tell someone.
 */
/**
 * How far an expansion has got towards playing. Mirrors `fantom_core::requirements::Holding`.
 *
 * A ladder, not two flags: loading one you do not own is not a state anything acts on, while
 * owning one you have not loaded is the whole reason the note is worth keeping.
 */
export type Holding = "unowned" | "owned" | "loaded";

export interface ExpansionEntry {
  code: string;
  family: ExpansionFamily;
  /** The engine that plays it, when a catalog says. Empty for a code recorded by hand. */
  engine: string;
  sounds: number;
  state: Holding;
  /** Whether this build carries a catalog of its sounds. */
  catalogued: boolean;
}

/** The wire leaves empty fields off a row; give them back so a row reads like any other asset. */
function filled(rows: Partial<AssetRow>[]): AssetRow[] {
  return rows.map((row) => ({
    ...row,
    imported_name: row.imported_name || row.fantom_name,
    note: row.note ?? "",
    memo: row.memo ?? "",
    tags: row.tags ?? [],
    sources: row.sources ?? [],
  })) as AssetRow[];
}

/**
 * Answers that only change when the library does. A tone's engine, bank, category and
 * requirements are fixed once imported, and a facet count moves only when assets are added or
 * archived, so each is asked once and kept until something here says the library changed.
 */
const facetCache = new Map<string, Promise<Facets>>();
const toneCache = new Map<number, Promise<Asset>>();
const toneKept = new Map<number, Asset>();

/** Forget what the library said before it changed: an import, an archive, another library. */
export function forgetLibrary() {
  facetCache.clear();
  toneCache.clear();
  toneKept.clear();
  for (const forget of forgetters) forget();
}

const forgetters = new Set<() => void>();

/** Run `forget` whenever the library changes, for a cache kept elsewhere. */
export function onForgetLibrary(forget: () => void) {
  forgetters.add(forget);
}

export const api = {
  openWorkspace: (path: string, create: boolean) => {
    forgetLibrary();
    return invoke<WorkspaceInfo>("open_workspace", { path, create });
  },
  resumeWorkspace: () => invoke<WorkspaceInfo | null>("resume_workspace"),
  workspaceInfo: () => invoke<WorkspaceInfo>("workspace_info"),
  closeWorkspace: () => {
    forgetLibrary();
    return invoke<void>("close_workspace");
  },
  isWorkspace: (path: string) => invoke<boolean>("is_workspace", { path }),
  defaultWorkspacePath: () => invoke<string | null>("default_workspace_path"),
  appInstallation: () => invoke<Installation>("app_installation"),

  importFiles: (paths: string[], info: SourceInfo) =>
    invoke<ImportReport>("import_files", { paths, info }).finally(forgetLibrary),

  listAssets: (query: Query) =>
    invoke<Partial<AssetRow>[]>("list_assets", { query }).then(filled),
  countAssets: (query: Query) => invoke<KindCounts>("count_assets", { query }),
  /** Remembered until the library changes, so reopening the picker asks nothing. */
  listFacets: (query: Query) => {
    const key = JSON.stringify(query);
    let found = facetCache.get(key);
    if (!found) {
      found = invoke<Facets>("list_facets", { query });
      facetCache.set(key, found);
      found.catch(() => facetCache.delete(key));
    }
    return found;
  },
  zoneLinksForScene: (sceneId: number) =>
    invoke<ZoneLink[]>("zone_links_for_scene", { sceneId }),
  scenesUsing: (toneId: number) => invoke<ZoneLink[]>("scenes_using", { toneId }),
  /** The scenes that play a tone, named, in one call. */
  usedIn: (toneId: number, limit: number) => invoke<UsedIn>("used_in", { toneId, limit }),
  /** Tone id to how many scenes play it; a tone no scene plays is absent. */
  toneUseCounts: () => invoke<Record<number, number>>("tone_use_counts"),
  /** Scenes and tones that name an expansion; any other asset is absent, and plays. */
  loadStates: () => invoke<Record<number, LoadInfo>>("load_states"),
  getAsset: (id: number) => invoke<Asset>("get_asset", { id }),
  /** A tone never changes once imported, so one asked for twice is fetched once. */
  getTone: (id: number) => {
    let found = toneCache.get(id);
    if (!found) {
      found = invoke<Asset>("get_asset", { id });
      toneCache.set(id, found);
      found.then((tone) => toneKept.set(id, tone)).catch(() => toneCache.delete(id));
    }
    return found;
  },
  /** The tone `getTone` already fetched, to show at once, or undefined. */
  peekTone: (id: number) => toneKept.get(id),
  listSources: (includeArchived = false) =>
    invoke<Source[]>("list_sources", { includeArchived }),
  listFiles: (sourceId: number) => invoke<LibraryFile[]>("list_files", { sourceId }),
  listTags: () => invoke<Tag[]>("list_tags"),
  listSongs: (search = "") => invoke<Song[]>("list_songs", { search }),
  listExpansions: () => invoke<ExpansionEntry[]>("list_expansions"),
  setExpansion: (code: string, holding: Holding) => invoke<void>("set_expansion", { code, holding }),
  getStats: () => invoke<Stats>("get_stats"),

  renameAsset: (id: number, name: string) => invoke<void>("rename_asset", { id, name }),
  setAssetNote: (id: number, note: string) => invoke<void>("set_asset_note", { id, note }),
  archiveAsset: (id: number, archived: boolean) =>
    invoke<void>("archive_asset", { id, archived }).finally(forgetLibrary),
  archiveSource: (id: number, archived: boolean) =>
    invoke<void>("archive_source", { id, archived }).finally(forgetLibrary),
  addTag: (assetId: number, tag: string) => invoke<void>("add_tag", { assetId, tag }),
  removeTag: (assetId: number, tag: string) => invoke<void>("remove_tag", { assetId, tag }),
  /** The reason a name would be rejected, or null when the FANTOM would take it. */
  checkName: (name: string) => invoke<string | null>("check_name", { name }),

  createSong: (song: Omit<Song, "id" | "created_at" | "links">) =>
    invoke<number>("create_song", { song }),
  updateSong: (id: number, song: Omit<Song, "id" | "created_at" | "links">) =>
    invoke<void>("update_song", { id, song }),
  deleteSong: (id: number) => invoke<void>("delete_song", { id }),
  linkSong: (songId: number, assetId: number, note = "") =>
    invoke<void>("link_song", { songId, assetId, note }),
  unlinkSong: (songId: number, assetId: number) =>
    invoke<void>("unlink_song", { songId, assetId }),
};

/** Tauri rejects with whatever the command returned; ours are always strings. */
export function message(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return String(error);
}

/** Menu items that stand in for something the window can already do. */
export type MenuAction =
  | "open-library"
  | "close-library"
  | "import"
  | "reveal-library"
  | "find";

/**
 * Run `handler` when a menu item is chosen.
 *
 * The menu emits rather than acting, so a shortcut and a button end up in the same code. Returns
 * the unsubscribe function Tauri hands back.
 */
export function onMenu(handler: (action: MenuAction) => void) {
  return listen<MenuAction>("menu", (event) => handler(event.payload));
}
