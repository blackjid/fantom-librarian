import { Fragment, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  ArrowUpRight,
  Check,
  Copy,
  Package,
  Pencil,
  Plus,
  Tag as TagIcon,
  X,
} from "lucide-react";
import {
  api,
  message,
  type Asset,
  type LoadInfo,
  type Song,
  type SceneDetail,
  type ZoneDetail,
  type ZoneLink,
  type ZoneState,
} from "@/lib/api";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { LOAD_MARK } from "@/components/AssetList";
import { Picker } from "@/components/Picker";
import { blocking, infoOf } from "@/lib/needs";
import { date, note, pan, plural, range, signed } from "@/lib/format";

/**
 * The right-hand pane. Everything the library knows about one asset: what it is, what it needs,
 * where it came from, and the handful of things v1 lets you change about it.
 */
export function AssetDetail({
  asset,
  onChanged,
  onOpenTone,
  onOpenScene,
  focusZone,
  load,
  loads,
  songs,
  allSongs,
  onOpenSong,
  onSongsChanged,
  onOpenExpansions,
}: {
  asset: Asset;
  /** Whether it sounds as the expansion inventory stands, and the codes that decide it. */
  load: LoadInfo;
  /** Every asset's verdict, for the scenes a tone is used in. */
  loads: Record<number, LoadInfo>;
  /** Songs this asset is linked to. */
  songs: Song[];
  /** Every song, for the picker that adds this asset to one. */
  allSongs: Song[];
  onOpenSong: (songId: number) => void;
  onSongsChanged: () => void;
  /** Open the inventory, bringing one expansion's row to the eye. */
  onOpenExpansions: (code?: string) => void;
  onChanged: () => void;
  /** Open a tone in the explorer, remembering the zone it was opened from. */
  onOpenTone: (toneId: number, zone?: number) => void;
  onOpenScene: (sceneId: number, zone?: number) => void;
  /** A zone to bring to the eye, when the pane was reached by coming back to it. */
  focusZone?: number | null;
}) {
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex h-full flex-col">
      <Header
        asset={asset}
        onChanged={onChanged}
        onError={setError}
        load={load}
        songs={songs}
        allSongs={allSongs}
        onOpenSong={onOpenSong}
        onSongsChanged={onSongsChanged}
      />
      {error && (
        <Alert variant="destructive" className="mx-4 mb-2 w-auto">
          <AlertTitle>That change was not saved</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <Tabs
        defaultValue={asset.detail.kind === "scene" ? "zones" : "overview"}
        className="flex min-h-0 flex-1 flex-col"
      >
        <TabsList className="mx-4">
          {asset.detail.kind === "scene" && <TabsTrigger value="zones">Zones</TabsTrigger>}
          <TabsTrigger value="overview">Overview</TabsTrigger>
          {asset.sources.length > 0 && (
            <TabsTrigger value="sources">
              Sources
              <Badge variant="secondary" className="ml-1.5 text-[10px]">
                {asset.sources.length}
              </Badge>
            </TabsTrigger>
          )}
        </TabsList>

        <div className="scroll-region min-h-0 flex-1">
          <TabsContent value="overview" className="m-0 flex flex-col gap-5 p-4">
            <Overview
              asset={asset}
              onChanged={onChanged}
              onError={setError}
              onOpenScene={onOpenScene}
              loads={loads}
            />
          </TabsContent>

          {asset.detail.kind === "scene" && (
            <TabsContent value="zones" className="m-0 p-4">
              <Zones
                sceneId={asset.id}
                detail={asset.detail}
                onOpenTone={onOpenTone}
                focusZone={focusZone ?? null}
                load={load}
                onOpenExpansions={onOpenExpansions}
              />
            </TabsContent>
          )}

          {asset.sources.length > 0 && (
            <TabsContent value="sources" className="m-0 p-4">
              <Sources asset={asset} />
            </TabsContent>
          )}
        </div>
      </Tabs>
    </div>
  );
}

function Header({
  asset,
  onChanged,
  onError,
  load,
  songs,
  allSongs,
  onOpenSong,
  onSongsChanged,
}: {
  asset: Asset;
  onChanged: () => void;
  onError: (error: string | null) => void;
  load: LoadInfo;
  songs: Song[];
  allSongs: Song[];
  onOpenSong: (songId: number) => void;
  onSongsChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(asset.fantom_name);
  const [nameError, setNameError] = useState<string | null>(null);
  const [addingSong, setAddingSong] = useState(false);
  const addSongRef = useRef<HTMLButtonElement>(null);

  // A different asset in the same pane must not inherit the last one's half-typed name.
  useEffect(() => {
    setEditing(false);
    setDraft(asset.fantom_name);
    setNameError(null);
    setAddingSong(false);
  }, [asset.id, asset.fantom_name]);

  // Scene names are hardware-verified, so they are editable. Tone renaming waits for a write
  // path that has been proved on the device.
  const renameable = asset.kind === "scene" && asset.origin === "user";

  async function check(value: string) {
    setDraft(value);
    setNameError(await api.checkName(value));
  }

  async function save() {
    onError(null);
    try {
      await api.renameAsset(asset.id, draft);
      setEditing(false);
      onChanged();
    } catch (e) {
      onError(message(e));
    }
  }

  return (
    <div className="flex flex-col gap-2 border-b p-4">
      <div className="flex items-start gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {editing ? (
            <div className="flex items-center gap-2">
              <Input
                value={draft}
                onChange={(e) => void check(e.target.value)}
                aria-invalid={Boolean(nameError)}
                autoFocus
                className="max-w-xs font-mono"
              />
              <Button size="sm" onClick={save} disabled={Boolean(nameError)}>
                <Check data-icon="inline-start" />
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <h1 className="truncate text-lg font-semibold" data-selectable>
                {asset.fantom_name}
              </h1>
              {renameable && (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  onClick={() => setEditing(true)}
                  aria-label="Rename"
                >
                  <Pencil />
                </Button>
              )}
            </div>
          )}
          {nameError && <p className="text-xs text-destructive">{nameError}</p>}
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Badge
              variant="outline"
              className={asset.kind === "scene" ? "text-scene" : "text-tone"}
            >
              {asset.kind}
            </Badge>
            <LoadBadge load={load} />
            {silence(asset) && <span title="From the zones' own settings, apart from the mark">{silence(asset)}</span>}
            {asset.engine && <span>{asset.engine}</span>}
            {asset.detail.kind === "scene" && (
              <>
                <span>·</span>
                <span>{asset.detail.bpm.toFixed(2)} BPM</span>
                <span>·</span>
                <span>level {asset.detail.level}</span>
              </>
            )}
            {/* A built-in sound has no record behind it; where it lives on the panel is the
                whole of what there is to say about finding it. */}
            {asset.detail.kind === "tone" && asset.detail.bank && asset.detail.address && (
              <>
                <span>·</span>
                <span>
                  {asset.detail.bank} {asset.detail.address.pc + 1}
                </span>
                {asset.detail.category && (
                  <>
                    <span>·</span>
                    <span>{asset.detail.category}</span>
                  </>
                )}
              </>
            )}
            {asset.origin === "factory" && (
              <>
                {asset.engine && <span>·</span>}
                <span>
                  {load.codes.length > 0
                    ? `in ${load.codes.map((c) => c.code).join(", ")} · ${HOLDING_WORDS[load.state]}`
                    : "in the instrument"}
                </span>
              </>
            )}
            {asset.imported_name !== asset.fantom_name && (
              <>
                <span>·</span>
                <span>imported as “{asset.imported_name}”</span>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            {songs.length > 0 && <span>Songs:</span>}
            {songs.map((song) => (
              <button
                key={song.id}
                type="button"
                onClick={() => onOpenSong(song.id)}
                className="underline underline-offset-2 hover:text-foreground"
              >
                {song.artist ? `${song.title} (${song.artist})` : song.title}
              </button>
            ))}
            <Button
              ref={addSongRef}
              size="xs"
              variant="outline"
              onClick={() => setAddingSong((open) => !open)}
            >
              <Plus data-icon="inline-start" />
              Add to song…
            </Button>
          </div>
          {addingSong && (
            <AddToSong
              asset={asset}
              songs={allSongs}
              onClose={() => {
                setAddingSong(false);
                addSongRef.current?.focus();
              }}
              onAdded={onSongsChanged}
              onError={onError}
            />
          )}
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={async () => {
            onError(null);
            try {
              await api.archiveAsset(asset.id, !asset.archived_at);
              onChanged();
            } catch (e) {
              onError(message(e));
            }
          }}
        >
          <Archive data-icon="inline-start" />
          {asset.archived_at ? "Restore" : "Archive"}
        </Button>
      </div>
    </div>
  );
}

/** What the load state says about an expansion a built-in sound lives in. */
const HOLDING_WORDS: Record<LoadInfo["state"], string> = {
  plays: "loaded",
  loadable: "owned, not loaded",
  missing: "not owned",
};

/**
 * What the zones say about sound, apart from the expansion mark: nothing switched on at all, or
 * zones that are on with their level at zero.
 */
function silence(asset: Asset): string {
  if (asset.detail.kind !== "scene") return "";
  const used = asset.detail.zones.filter((zone) => zone.state !== "unused");
  if (used.length === 0) return "";
  if (!used.some((zone) => zone.state === "on" || zone.state === "grouped")) return "nothing switched on";
  const silent = used.filter((zone) => (zone.state === "on" || zone.state === "grouped") && zone.level === 0);
  return silent.length > 0 ? `${plural(silent.length, "zone")} silent (level 0)` : "";
}

/** Pick a song to add this asset to: keyboard-usable, and the song is one click away afterwards. */
function AddToSong({
  asset,
  songs,
  onClose,
  onAdded,
  onError,
}: {
  asset: Asset;
  songs: Song[];
  onClose: () => void;
  onAdded: () => void;
  onError: (error: string | null) => void;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const options = songs
    .filter((song) => !song.links.some((l) => l.asset_id === asset.id))
    .filter((song) => !q || `${song.title} ${song.artist}`.toLowerCase().includes(q))
    .slice(0, 8);
  return (
    <div className="max-w-sm">
      <Picker
        autoFocus
        query={query}
        onQuery={setQuery}
        options={options}
        keyOf={(song) => song.id}
        label="Add to song"
        placeholder={songs.length === 0 ? "No songs yet — create one in Songs" : "Search songs…"}
        onClose={onClose}
        onPick={async (song) => {
          onError(null);
          try {
            await api.linkSong(song.id, asset.id);
            onAdded();
          } catch (e) {
            onError(message(e));
          }
        }}
        render={(song) => (
          <span className="flex flex-col">
            <span className="truncate">{song.title}</span>
            {song.artist && <span className="truncate text-xs text-muted-foreground">{song.artist}</span>}
          </span>
        )}
      />
    </div>
  );
}

/** A scene's verdict, in words: plays, load an owned expansion, or needs one not owned. */
function LoadBadge({ load: info }: { load: LoadInfo }) {
  const blocked = blocking(info)
    .map((n) => n.code)
    .join(", ");
  const load = info.state;
  const [mark, text, className] =
    load === "plays"
      ? ["●", "Plays", "text-emerald-500"]
      : load === "loadable"
        ? ["◐", `Load ${blocked}`.trim(), "text-amber-500"]
        : ["○", `Needs ${blocked}`.trim(), "text-destructive"];
  return (
    <Badge variant="outline" className={className}>
      {mark} {text}
    </Badge>
  );
}

function Overview({
  asset,
  onChanged,
  onError,
  onOpenScene,
  loads,
}: {
  asset: Asset;
  onChanged: () => void;
  onError: (error: string | null) => void;
  onOpenScene: (sceneId: number, zone?: number) => void;
  loads: Record<number, LoadInfo>;
}) {
  return (
    <>
      {asset.detail.kind === "tone" && (
        <UsedIn toneId={asset.id} onOpenScene={onOpenScene} loads={loads} />
      )}

      <Tags asset={asset} onChanged={onChanged} onError={onError} />

      {asset.memo && (
        <Block title="FANTOM memo" hint="Preserved as imported; not editable in this version.">
          <p className="rounded-md bg-muted/50 p-3 font-mono text-sm" data-selectable>
            {asset.memo}
          </p>
        </Block>
      )}

      <Note asset={asset} onChanged={onChanged} onError={onError} />

      {asset.detail.kind === "scene" && (
        <>
          <Block
            title="User tones it needs"
            hint="Included automatically when this scene goes into a package. Counted from every zone that can sound — muted, switched off, or recalled by a keyboard group — never from one left at the factory default."
          >
            {asset.detail.user_tones.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                None — every zone that can sound plays factory or expansion content.
              </p>
            ) : (
              <ul className="flex flex-col gap-1">
                {asset.detail.user_tones.map((tone) => (
                  <li key={tone} className="flex items-center gap-2 text-sm">
                    <Package className="size-3.5 text-muted-foreground" />
                    <span className="font-mono">{tone}</span>
                  </li>
                ))}
              </ul>
            )}
          </Block>

          {(asset.detail.external_refs.length > 0 || asset.detail.factory_refs.length > 0) && (
            <Block
              title="External requirements"
              hint="What its zones point at that lives in the instrument rather than in the file. Never substituted."
            >
              {asset.detail.external_refs.length > 0 && (
                <Alert>
                  <AlertTriangle />
                  <AlertTitle>
                    {plural(asset.detail.external_refs.length, "reference")} that must be installed
                  </AlertTitle>
                  <AlertDescription>
                    <ul className="flex flex-col gap-0.5 font-mono text-xs">
                      {asset.detail.external_refs.map((ref) => (
                        <li key={ref}>{ref}</li>
                      ))}
                    </ul>
                  </AlertDescription>
                </Alert>
              )}
              {/* A preset is a dependency, but every FANTOM has it — so it is worth one line and
                  no more. Listing them beside the ones to act on is what buries those. */}
              {asset.detail.factory_refs.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Also plays {plural(asset.detail.factory_refs.length, "factory sound")}, which every
                  FANTOM has.
                </p>
              )}
            </Block>
          )}
        </>
      )}

      {asset.detail.requirements.wave_expansions.length > 0 && (
        <Block
          title="Expansions it plays"
          hint="Read from the tones' own partials rather than from a bank address, so it holds wherever the expansion was installed. Never substituted — the destination must have it."
        >
          <ul className="flex flex-col gap-1">
            {asset.detail.requirements.wave_expansions.map((expansion) => (
              <li key={expansion.id} className="flex items-center gap-2 text-sm">
                <Package className="size-3.5 text-muted-foreground" />
                <span className="font-mono">{expansion.product ?? `group id ${expansion.id}`}</span>
              </li>
            ))}
          </ul>
        </Block>
      )}
    </>
  );
}

function Tags({
  asset,
  onChanged,
  onError,
}: {
  asset: Asset;
  onChanged: () => void;
  onError: (error: string | null) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const addRef = useRef<HTMLButtonElement>(null);
  /** Set when the field was left by key, so focus goes back to the button that opened it. */
  const refocus = useRef(false);
  useEffect(() => {
    if (!adding && refocus.current) {
      refocus.current = false;
      addRef.current?.focus();
    }
  }, [adding]);

  async function add() {
    const value = draft.trim();
    if (!value) return setAdding(false);
    onError(null);
    try {
      await api.addTag(asset.id, value);
      setDraft("");
      setAdding(false);
      onChanged();
    } catch (e) {
      onError(message(e));
    }
  }

  return (
    <Block title="Tags">
      <div className="flex flex-wrap items-center gap-1.5">
        {asset.tags.map((tag) => (
          <Badge key={tag} variant="secondary" className="gap-1">
            <TagIcon className="size-3" />
            {tag}
            <button
              type="button"
              aria-label={`Remove ${tag}`}
              className="relative rounded-full after:absolute after:-inset-[6px] after:content-['']"
              onClick={async () => {
                onError(null);
                try {
                  await api.removeTag(asset.id, tag);
                  onChanged();
                } catch (e) {
                  onError(message(e));
                }
              }}
            >
              <X className="size-3" />
            </button>
          </Badge>
        ))}

        {adding ? (
          <Input
            value={draft}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
            onBlur={add}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                refocus.current = true;
                void add();
              }
              if (e.key === "Escape") {
                refocus.current = true;
                setAdding(false);
              }
            }}
            className="h-6 w-32 text-xs"
            placeholder="new tag"
          />
        ) : (
          <Button ref={addRef} size="xs" variant="outline" onClick={() => setAdding(true)}>
            <Plus data-icon="inline-start" />
            Add
          </Button>
        )}
      </div>
    </Block>
  );
}

function Note({
  asset,
  onChanged,
  onError,
}: {
  asset: Asset;
  onChanged: () => void;
  onError: (error: string | null) => void;
}) {
  const [draft, setDraft] = useState(asset.note);
  useEffect(() => setDraft(asset.note), [asset.id, asset.note]);
  const dirty = draft !== asset.note;

  async function save(value: string) {
    onError(null);
    try {
      await api.setAssetNote(asset.id, value);
      onChanged();
    } catch (e) {
      onError(message(e));
    }
  }

  return (
    <Block title="Library note" hint="Yours, as long as you like. Never written to a FANTOM file.">
      <Textarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        // Leaving the field commits it: selecting another asset resets the draft.
        onBlur={() => {
          if (draft !== asset.note) void save(draft);
        }}
        rows={3}
        placeholder="What this is for, where it works, what you changed…"
      />
      {/* Both hold focus in the field, so pressing one does not fire the blur save first. */}
      {dirty && (
        <div className="flex gap-2">
          <Button size="sm" onMouseDown={(e) => e.preventDefault()} onClick={() => void save(draft)}>
            Save note
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setDraft(asset.note)}
          >
            Discard
          </Button>
        </div>
      )}
    </Block>
  );
}

/** How each zone state reads, and what it means for a package. */
const ZONE_STATE: Record<ZoneState, { label: string; hint: string; className: string }> = {
  on: { label: "on", hint: "Switched on and sounding.", className: "text-scene" },
  muted: { label: "muted", hint: "Switched on but muted.", className: "text-scene/70" },
  grouped: {
    label: "by group",
    hint: "Switched off now, but a keyboard group switches it on.",
    className: "text-tone",
  },
  off: {
    label: "off",
    hint: "Set up and then switched off — silent, but still part of the scene.",
    className: "",
  },
  unused: {
    label: "unused",
    hint: "Never configured: still exactly as the factory left it.",
    className: "",
  },
};

/** The scenes that play a tone, each a way back into the library. */
function UsedIn({
  toneId,
  onOpenScene,
  loads,
}: {
  toneId: number;
  onOpenScene: (sceneId: number, zone?: number) => void;
  loads: Record<number, LoadInfo>;
}) {
  const [uses, setUses] = useState<{ scene: Asset; zones: number[] }[] | null>(null);
  const [total, setTotal] = useState(0);
  useEffect(() => {
    let live = true;
    setUses(null);
    void (async () => {
      const links = await api.scenesUsing(toneId);
      const byScene = new Map<number, number[]>();
      for (const link of links) byScene.set(link.scene_id, [...(byScene.get(link.scene_id) ?? []), link.zone]);
      const shown = [...byScene].slice(0, SHOWN_SCENES);
      const scenes = await Promise.all(shown.map(([id]) => api.getAsset(id)));
      if (!live) return;
      setTotal(byScene.size);
      setUses(shown.map(([, zones], i) => ({ scene: scenes[i]!, zones })));
    })().catch(() => live && setUses([]));
    return () => {
      live = false;
    };
  }, [toneId]);

  return (
    <Block title={`Used in ${plural(uses === null ? 0 : total, "scene")}`}>
      {uses === null ? null : uses.length === 0 ? (
        <p className="text-sm text-muted-foreground">No scene plays this tone.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {uses.map(({ scene, zones }) => (
            <li key={scene.id}>
              <button
                type="button"
                onClick={() => onOpenScene(scene.id, zones[0])}
                className="inline-flex items-center gap-1 text-sm underline-offset-2 hover:underline"
              >
                <span className={LOAD_MARK[infoOf(loads, scene.id).state].className}>
                  {LOAD_MARK[infoOf(loads, scene.id).state].mark}
                </span>
                {scene.fantom_name}
                <ArrowUpRight className="size-3.5 text-muted-foreground" />
                <span className="text-xs text-muted-foreground">
                  zone{zones.length === 1 ? "" : "s"} {zones.join(", ")}
                </span>
              </button>
            </li>
          ))}
          {total > uses.length && (
            <li className="text-xs text-muted-foreground">and {total - uses.length} more</li>
          )}
        </ul>
      )}
    </Block>
  );
}

const SHOWN_SCENES = 50;

/**
 * A zone's tone as a way into the explorer. Only an exact link reads as the tone; a probable one
 * carries `≈`, and an unresolved one shows the address the zone holds and no name at all.
 */
function ToneCell({
  zone,
  link,
  absent,
  onOpenTone,
}: {
  zone: ZoneDetail;
  link: ZoneLink | undefined;
  /** The scene's own file points at this slot but holds no tone there. */
  absent: boolean;
  onOpenTone: (toneId: number, zone: number) => void;
}) {
  if (!link) {
    return (
      <span className="block max-w-40 truncate" title={zone.tone}>
        {zone.tone}
      </span>
    );
  }
  if (link.confidence === "unresolved" || link.tone_id === null) {
    const address = `${zone.msb}/${zone.lsb}/${zone.pc}`;
    return (
      <span className="inline-flex items-center gap-1 text-muted-foreground">
        <span title={absent ? "The tone is not in this file" : "No tone in the library at this address"}>
          {address}
        </span>
        <button
          type="button"
          aria-label={`Copy address ${address}`}
          title="Copy address"
          className="rounded p-0.5 hover:text-foreground"
          onClick={() => void navigator.clipboard?.writeText(address)}
        >
          <Copy className="size-3" />
        </button>
      </span>
    );
  }
  const probable = link.confidence === "probable";
  return (
    <button
      type="button"
      onClick={() => onOpenTone(link.tone_id!, zone.number)}
      tabIndex={-1}
      data-zone-link
      title={probable ? "Matched by name; it may not be the tone this zone plays" : "Open in the tone explorer"}
      className="inline-flex max-w-40 items-center gap-1 underline-offset-2 hover:underline"
    >
      {probable && <span className="text-muted-foreground">≈</span>}
      <span className="truncate">{zone.tone}</span>
      {link.archived && <span className="shrink-0 text-muted-foreground">· archived</span>}
      <ArrowUpRight className="size-3 shrink-0 text-muted-foreground" />
    </button>
  );
}

/** Columns that give way first when the pane is narrow. */
const LOW = ["pan", "tr", "oct", "ch"];
// Container queries, not viewport ones: the pane's own width is what the table has to fit.
const WIDE = "hidden @min-[48rem]:table-cell";
const MID = "hidden @min-[34rem]:table-cell";

function Zones({
  sceneId,
  detail,
  onOpenTone,
  focusZone,
  load,
  onOpenExpansions,
}: {
  sceneId: number;
  detail: SceneDetail;
  onOpenTone: (toneId: number, zone: number) => void;
  focusZone: number | null;
  load: LoadInfo;
  onOpenExpansions: (code?: string) => void;
}) {
  const { zones: allZones, groups } = detail;
  // Zones nobody set up still print the factory default; one row says how many, and opens them.
  const unusedZones = allZones.filter((zone) => zone.state === "unused");
  const [showUnused, setShowUnused] = useState(false);
  const collapse = unusedZones.length >= 2 && !showUnused;
  const zones = collapse ? allZones.filter((zone) => zone.state !== "unused") : allZones;
  const [links, setLinks] = useState<Record<number, ZoneLink>>({});
  const focusRef = useRef<HTMLTableRowElement>(null);
  const [linksReady, setLinksReady] = useState(false);
  // Roving tabindex: one row is a Tab stop, the arrows move among them, Enter opens its tone.
  const [activeRow, setActiveRow] = useState<number | null>(null);
  const body = useRef<HTMLTableSectionElement>(null);
  useEffect(() => {
    focusRef.current?.scrollIntoView({ block: "center" });
  }, [focusZone, sceneId]);
  // Coming back to a zone: focus lands on its link once the links are there to focus.
  const focused = useRef(false);
  useEffect(() => {
    focused.current = false;
  }, [focusZone, sceneId]);
  useEffect(() => {
    if (!focusZone || !linksReady || focused.current || !focusRef.current) return;
    focused.current = true;
    setActiveRow(focusZone);
    const link = focusRef.current.querySelector<HTMLElement>("[data-zone-link]");
    (link ?? focusRef.current).focus({ preventScroll: true });
  }, [focusZone, linksReady, sceneId, links]);
  const needs = blocking(load);

  useEffect(() => {
    let live = true;
    setLinks({});
    setLinksReady(false);
    api
      .zoneLinksForScene(sceneId)
      .then((found) => {
        if (!live) return;
        setLinks(Object.fromEntries(found.map((l) => [l.zone, l])));
        setLinksReady(true);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [sceneId]);

  // What a zone waits on, said where the zone is: an expansion that is not loaded.
  const waitingOn = (zone: ZoneDetail) => {
    if (zone.state === "unused") return null;
    const need = blocking(load).find((n) => n.code === zone.bank);
    if (!need) return null;
    return need.holding === "owned"
      ? `needs ${need.code} · owned, not loaded → load it in Expansions`
      : `needs ${need.code} · not owned`;
  };
  // A tone the file itself bundles is no warning; only one it points at and does not hold is.
  const absent = (zone: ZoneDetail) =>
    detail.requirements.user_tones.some(
      (tone) =>
        !tone.present &&
        tone.address.msb === zone.msb &&
        tone.address.lsb === zone.lsb &&
        tone.address.pc === zone.pc,
    );

  return (
    <div className="flex flex-col gap-4">
      {needs.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {needs.map((n) => (
            <span key={n.code} className="mr-3 inline-block">
              <button
                type="button"
                onClick={() => onOpenExpansions(n.code)}
                className="font-mono text-foreground underline-offset-2 hover:underline"
              >
                Needs {n.code}
              </button>{" "}
              · {n.holding === "owned" ? "owned, not loaded" : "not owned"}
            </span>
          ))}
          <button
            type="button"
            onClick={() => onOpenExpansions(needs[0]?.code)}
            className="underline underline-offset-2 hover:text-foreground"
          >
            Open Expansions
          </button>
        </p>
      )}
      {groups.length > 0 && (
        <section className="flex flex-col gap-2">
          <div className="flex flex-col gap-0.5">
            <h3 className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
              Keyboard groups
            </h3>
            <p className="text-xs text-muted-foreground">
              Each pad recalls one set of zone switches, so this scene holds several arrangements.
              A zone below marked <span className="text-tone">group</span> is off right now and
              plays when its group is selected.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {groups.map((group) => (
              <span
                key={group.number}
                className="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-xs"
              >
                <span className="text-muted-foreground">G{group.number}</span>
                <span>{group.zones.join(" ")}</span>
              </span>
            ))}
          </div>
        </section>
      )}

      {/* Fourteen columns outrun a narrow pane; the permanent gutter says the rest are there. */}
      <div className="scroll-region-x @container overflow-x-auto rounded-md border" data-selectable tabIndex={-1}>
      <table className="w-full text-xs">
        <thead className="bg-muted/50 text-muted-foreground">
          <tr>
            {["#", "state", "grp", "engine", "bank", "tone", "key", "vel", "lvl", "pan", "tr", "oct", "ch", "arp"].map(
              (head) => (
                <th
                  key={head}
                  className={cn(
                    "px-2 py-1.5 text-left font-medium whitespace-nowrap",
                    LOW.includes(head) && WIDE,
                    head === "engine" && MID,
                  )}
                >
                  {head}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody
          ref={body}
          className="font-mono"
          onKeyDown={(event) => {
            const rows = [...(body.current?.querySelectorAll<HTMLElement>("[data-zone-row]") ?? [])];
            const at = rows.findIndex((row) => row.contains(document.activeElement));
            if (at < 0) return;
            const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
            if (move !== undefined) {
              event.preventDefault();
              const next = rows[Math.min(Math.max(at + move, 0), rows.length - 1)]!;
              setActiveRow(Number(next.dataset.zoneRow));
              next.focus();
            } else if (event.key === "Enter") {
              const link = links[Number(rows[at]!.dataset.zoneRow)];
              if (link?.tone_id != null && link.confidence !== "unresolved") {
                event.preventDefault();
                onOpenTone(link.tone_id, link.zone);
              }
            } else if (event.key === "ArrowLeft" || event.key === "Escape") {
              event.preventDefault();
              document.querySelector<HTMLElement>("[data-main-list]")?.focus();
            }
          }}
        >
          {zones.map((zone) => (
            <Fragment key={zone.number}>
            <tr
              ref={focusZone === zone.number ? focusRef : undefined}
              data-zone-row={zone.number}
              tabIndex={(activeRow ?? zones[0]?.number) === zone.number ? 0 : -1}
              onFocus={() => setActiveRow(zone.number)}
              className={cn(
                // An unused zone still holds real values, so it stays legible: `muted-foreground`
                // against `foreground` is hierarchy enough without a second opacity layer.
                "border-t outline-none focus-visible:bg-accent/60",
                zone.state === "unused" ? "text-muted-foreground" : "text-foreground",
                focusZone === zone.number && "zone-flash",
              )}
            >
              <td className="px-2 py-1 tabular-nums">{zone.number}</td>
              <td
                className={cn("px-2 py-1 whitespace-nowrap", ZONE_STATE[zone.state].className)}
                title={ZONE_STATE[zone.state].hint}
              >
                {ZONE_STATE[zone.state].label}
                {(zone.state === "on" || zone.state === "grouped") && zone.level === 0 && (
                  <span className="ml-1 text-muted-foreground" title="Level 0: it sounds nothing">
                    · silent
                  </span>
                )}
              </td>
              <td className="px-2 py-1 whitespace-nowrap text-tone">
                {zone.groups.length > 0 ? zone.groups.join(",") : ""}
              </td>
              <td className={cn("px-2 py-1 whitespace-nowrap", MID)}>{zone.engine}</td>
              <td className={cn("px-2 py-1 whitespace-nowrap", zone.bank === "USER" && "text-tone")}>
                {zone.bank}
              </td>
              <td className="px-2 py-1">
                <ToneCell
                  zone={zone}
                  link={links[zone.number]}
                  absent={absent(zone)}
                  onOpenTone={onOpenTone}
                />
              </td>
              <td className="px-2 py-1 whitespace-nowrap">
                {note(zone.key_low)}–{note(zone.key_high)}
              </td>
              <td className="px-2 py-1 whitespace-nowrap">
                {range(zone.velocity_low, zone.velocity_high)}
              </td>
              <td className="px-2 py-1 tabular-nums">{zone.level}</td>
              <td className={cn("px-2 py-1", WIDE)}>{pan(zone.pan)}</td>
              <td className={cn("px-2 py-1 tabular-nums", WIDE)}>{signed(zone.transpose)}</td>
              <td className={cn("px-2 py-1 tabular-nums", WIDE)}>{signed(zone.octave)}</td>
              <td className={cn("px-2 py-1 tabular-nums", WIDE)}>{zone.midi_channel}</td>
              <td className="px-2 py-1">{zone.arpeggio ? "on" : "—"}</td>
            </tr>
            {waitingOn(zone) && (
              <tr className="font-sans text-muted-foreground">
                <td />
                <td colSpan={13} className="px-2 pb-1.5 text-[11px]">
                  {waitingOn(zone)}
                </td>
              </tr>
            )}
            </Fragment>
          ))}
          {collapse && (
            <tr className="border-t font-sans">
              <td colSpan={14} className="px-2 py-1.5">
                <button
                  type="button"
                  onClick={() => setShowUnused(true)}
                  className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                >
                  {unusedZones.length} unused zones — show
                </button>
              </td>
            </tr>
          )}
        </tbody>
        </table>
      </div>
    </div>
  );
}

function Sources({ asset }: { asset: Asset }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        The same material can arrive in several packs. Each one keeps its own record of where this
        was found; the library shows one canonical item.
      </p>
      {asset.sources.map((source) => (
        <div key={`${source.file_id}-${source.slot}`} className="rounded-md border p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-sm font-medium">{source.source_name}</span>
            <Badge variant="outline" className="shrink-0 font-mono text-[10px]">
              {asset.kind === "scene" ? `scene ${source.slot}` : `${source.area}[${source.slot}]`}
            </Badge>
          </div>
          <Separator className="my-2" />
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
            <dt className="text-muted-foreground">File</dt>
            <dd className="truncate font-mono">{source.file_name}</dd>
            <dt className="text-muted-foreground">Named</dt>
            <dd className="truncate font-mono">{source.name_at_import}</dd>
          </dl>
        </div>
      ))}
      <p className="text-xs text-muted-foreground">Added to the library {date(asset.created_at)}.</p>
    </div>
  );
}

function Block({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-col gap-0.5">
        <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          {title}
        </h3>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  );
}
