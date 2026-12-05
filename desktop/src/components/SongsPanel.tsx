import { createContext, useContext, useEffect, useRef, useState } from "react";
import { ArrowLeft, Music4, Plus, Search, Trash2, Unlink } from "lucide-react";
import { api, message, type AssetRow, type LoadInfo, type Song } from "@/lib/api";
import { LOAD_MARK, zoneSummary } from "@/components/AssetList";
import { Picker } from "@/components/Picker";
import { infoOf, worstLoad } from "@/lib/needs";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { plural } from "@/lib/format";

/** What the picker needs from the shell without threading it through every level. */
const LoadContext = createContext<{ loadInfo: Record<number, LoadInfo> }>({ loadInfo: {} });

/**
 * Songs are cover-band context, not a setlist manager: a song points at the scenes and tones that
 * suit it, and nothing about a song is ever written into a FANTOM file.
 */
export function SongsPanel({
  songs,
  selectedId,
  onSelect,
  onChanged,
  loadInfo,
  onOpenTone,
  onOpenScene,
  onBack,
  backLabel,
  focusOn,
}: {
  songs: Song[];
  selectedId: number | null;
  onSelect: (id: number | null) => void;
  /** Where focus lands on arrival: the search field, or the selected song's row. */
  focusOn: "search" | "row";
  onBack?: () => void;
  backLabel?: string;
  onChanged: () => void;
  /** Each scene's mark, so a song can say whether its scenes will play. */
  loadInfo: Record<number, LoadInfo>;
  /** A linked tone opens in the tone explorer, a linked scene in the library. */
  onOpenTone: (id: number) => void;
  onOpenScene: (id: number) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const [noScene, setNoScene] = useState(false);
  const selected = songs.find((song) => song.id === selectedId) ?? null;
  // Arriving puts focus somewhere useful rather than leaving it on the page.
  useEffect(() => {
    const row =
      document.querySelector<HTMLElement>(`[data-song-row="${selectedId}"]`) ??
      document.querySelector<HTMLElement>("[data-song-row]");
    const field = document.querySelector<HTMLElement>("input[aria-label='Search songs']");
    (focusOn === "row" ? (row ?? field) : (field ?? row))?.focus();
  }, []);
  const sceneLinks = (song: Song) => song.links.filter((l) => l.asset_kind === "scene");
  const q = search.trim().toLowerCase();
  const shown = songs.filter(
    (song) =>
      (!noScene || sceneLinks(song).length === 0) &&
      (!q || `${song.title} ${song.artist}`.toLowerCase().includes(q)),
  );

  return (
    <LoadContext.Provider value={{ loadInfo }}>
    <div className="surface flex h-full min-w-0 flex-1 overflow-hidden rounded-2xl bg-panel">
      <div className="flex w-72 min-w-[15rem] flex-col">
        {onBack && (
          <div className="border-b px-3 pt-2 pb-1">
            <Button variant="ghost" size="sm" className="-ml-2" onClick={onBack}>
              <ArrowLeft data-icon="inline-start" />
              <span className="truncate">{backLabel ?? "Back"}</span>
            </Button>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 border-b p-3">
          <h2 className="text-sm font-medium">Songs</h2>
          <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
            <Plus data-icon="inline-start" />
            New
          </Button>
        </div>
        {songs.length > 0 && (
          <div className="flex flex-col gap-2 border-b p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search songs…"
                aria-label="Search songs"
                className="pl-8"
              />
            </div>
            <div className="flex gap-1">
              {(
                [
                  [false, "All"],
                  [true, "No scene"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={noScene === value}
                  onClick={() => setNoScene(value)}
                  className={cn(
                    "rounded-md border px-2 py-1 text-xs transition-colors",
                    noScene === value
                      ? "border-transparent bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="scroll-region flex-1">
          {songs.length === 0 ? (
            <p className="p-4 text-xs text-muted-foreground">
              No songs yet. A song links the sounds you use for it, so a Rhodes tone can belong to
              a song before a scene does.
            </p>
          ) : (
            <ul
              className="p-1.5"
              onKeyDown={(event) => {
                const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
                if (move === undefined) return;
                const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-song-row]")];
                const at = rows.findIndex((row) => row === document.activeElement);
                if (at < 0) return;
                event.preventDefault();
                rows[Math.min(Math.max(at + move, 0), rows.length - 1)]?.focus();
              }}
            >
              {shown.map((song) => {
                const worst = worstLoad(sceneLinks(song).map((l) => infoOf(loadInfo, l.asset_id).state));
                const mark = worst ? LOAD_MARK[worst] : null;
                return (
                <li key={song.id}>
                  <button
                    type="button"
                    data-song-row={song.id}
                    onClick={() => {
                      setCreating(false);
                      onSelect(song.id);
                    }}
                    className={cn(
                      "flex w-full flex-col gap-0.5 rounded-md px-2 py-2 text-left transition-colors",
                      song.id === selectedId ? "bg-accent" : "hover:bg-accent/50",
                    )}
                  >
                    <span className="flex items-center gap-2">
                      {mark && (
                        <span className={cn("shrink-0 text-sm", mark.className)} title={mark.label}>
                          {mark.mark}
                        </span>
                      )}
                      <span className="truncate text-sm font-medium">{song.title}</span>
                      {!worst && (
                        <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
                          no scene
                        </span>
                      )}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {[song.artist, song.song_key].filter(Boolean).join(" · ") || "—"}
                    </span>
                    {song.links.length > 0 && (
                      <span className="text-[10px] text-muted-foreground">
                        {[
                          sceneLinks(song).length > 0 && plural(sceneLinks(song).length, "scene"),
                          song.links.length > sceneLinks(song).length &&
                            plural(song.links.length - sceneLinks(song).length, "tone"),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    )}
                  </button>
                </li>
                );
              })}
              {shown.length === 0 && (
                <li className="p-3 text-xs text-muted-foreground">No songs match.</li>
              )}
            </ul>
          )}
        </div>
      </div>

      <div className="surface m-2 min-w-[20rem] flex-1 overflow-hidden rounded-lg bg-panel-raised">
        {creating ? (
          <SongForm
            onDone={(created) => {
              setCreating(false);
              onChanged();
              if (created !== null) onSelect(created);
            }}
          />
        ) : selected ? (
          <SongDetail
            song={selected}
            onChanged={onChanged}
            loadInfo={loadInfo}
            onOpenTone={onOpenTone}
            onOpenScene={onOpenScene}
            onDeleted={() => {
              onSelect(null);
              onChanged();
            }}
          />
        ) : (
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Music4 />
              </EmptyMedia>
              <EmptyTitle>No song selected</EmptyTitle>
              <EmptyDescription>
                Pick a song, or create one and link the scenes and tones you play it with.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </div>
    </div>
    </LoadContext.Provider>
  );
}

function SongForm({ onDone }: { onDone: (created: number | null) => void }) {
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [key, setKey] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setError(null);
    try {
      onDone(await api.createSong({ title, artist, song_key: key, notes }));
    } catch (e) {
      setError(message(e));
    }
  }

  return (
    <form
      className="flex flex-col gap-4 p-6"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <h2 className="text-lg font-semibold">New song</h2>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="song-title">Title</FieldLabel>
          <Input id="song-title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="song-artist">Original artist</FieldLabel>
            <Input id="song-artist" value={artist} onChange={(e) => setArtist(e.target.value)} />
          </Field>
          <Field>
            <FieldLabel htmlFor="song-key">Performance key</FieldLabel>
            <Input id="song-key" value={key} onChange={(e) => setKey(e.target.value)} />
            <FieldDescription>The key you play it in, which is often not the original.</FieldDescription>
          </Field>
        </div>
        <Field>
          <FieldLabel htmlFor="song-notes">Notes</FieldLabel>
          <Textarea id="song-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />
        </Field>
      </FieldGroup>

      {error && (
        <Alert variant="destructive">
          <AlertTitle>Could not save</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <div className="flex gap-2">
        <Button type="submit">Create song</Button>
        <Button type="button" variant="ghost" onClick={() => onDone(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function SongDetail({
  song,
  onChanged,
  onDeleted,
  loadInfo,
  onOpenTone,
  onOpenScene,
}: {
  song: Song;
  onChanged: () => void;
  onDeleted: () => void;
  loadInfo: Record<number, LoadInfo>;
  onOpenTone: (id: number) => void;
  onOpenScene: (id: number) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Which unlink button had focus when it was pressed, so focus stays near after the row goes. */
  const unlinked = useRef<number | null>(null);
  useEffect(() => {
    const at = unlinked.current;
    if (at === null) return;
    unlinked.current = null;
    const buttons = document.querySelectorAll<HTMLElement>("[data-unlink]");
    (buttons[Math.min(at, buttons.length - 1)] ??
      document.querySelector<HTMLElement>("input[aria-label='Link a scene or tone']"))?.focus();
  }, [song.links.length]);

  /** Every mutation here reports: a swallowed rejection looks exactly like a change that worked. */
  async function run(action: () => Promise<unknown>, after: () => void) {
    setError(null);
    try {
      await action();
      after();
    } catch (e) {
      setError(message(e));
    }
  }

  return (
    <div className="scroll-region h-full">
      <div className="flex flex-col gap-5 p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h2 className="truncate text-lg font-semibold">{song.title}</h2>
            <p className="text-sm text-muted-foreground">
              {[song.artist, song.song_key && `key of ${song.song_key}`]
                .filter(Boolean)
                .join(" · ") || "No artist or key recorded"}
            </p>
          </div>
          <Button variant="destructive" size="sm" onClick={() => setConfirming(true)}>
            <Trash2 data-icon="inline-start" />
            Delete
          </Button>
        </div>

        {/* Deleting a song takes its notes and every link with it, and nothing here undoes that. */}
        <Dialog open={confirming} onOpenChange={setConfirming}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Delete “{song.title}”?</DialogTitle>
              <DialogDescription>
                Its notes and {plural(song.links.length, "link")} go with it. The scenes and tones
                themselves stay in your library. This cannot be undone.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={() =>
                  void run(
                    () => api.deleteSong(song.id),
                    () => {
                      setConfirming(false);
                      onDeleted();
                    },
                  )
                }
              >
                Delete song
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {error && (
          <Alert variant="destructive">
            <AlertTitle>That change was not saved</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {song.notes && <p className="rounded-md bg-muted/50 p-3 text-sm">{song.notes}</p>}

        <section className="flex flex-col gap-2">
          <h3 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
            Linked scenes and tones
          </h3>
          {song.links.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing linked yet.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {song.links.map((link) => (
                <li
                  key={link.asset_id}
                  className="flex items-center gap-2 rounded-md border px-3 py-2"
                >
                  {link.asset_kind === "scene" ? (
                    <span
                      className={cn(
                        "shrink-0 text-sm",
                        LOAD_MARK[infoOf(loadInfo, link.asset_id).state].className,
                      )}
                      title={LOAD_MARK[infoOf(loadInfo, link.asset_id).state].label}
                    >
                      {LOAD_MARK[infoOf(loadInfo, link.asset_id).state].mark}
                    </span>
                  ) : (
                    <Badge variant="outline" className="shrink-0 text-[10px]">
                      {link.asset_kind}
                    </Badge>
                  )}
                  <button
                    type="button"
                    className="truncate text-sm font-medium underline-offset-2 hover:underline"
                    title={link.asset_kind === "tone" ? "Open in the tone explorer" : "Open scene"}
                    onClick={() =>
                      link.asset_kind === "tone"
                        ? onOpenTone(link.asset_id)
                        : onOpenScene(link.asset_id)
                    }
                  >
                    {link.asset_name}
                  </button>
                  {link.note && (
                    <span className="truncate text-xs text-muted-foreground">{link.note}</span>
                  )}
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="ml-auto shrink-0"
                    aria-label={`Unlink ${link.asset_name}`}
                    data-unlink
                    onClick={(event) => {
                      const all = [...document.querySelectorAll("[data-unlink]")];
                      unlinked.current = all.indexOf(event.currentTarget);
                      void run(() => api.unlinkSong(song.id, link.asset_id), onChanged);
                    }}
                  >
                    <Unlink />
                  </Button>
                </li>
              ))}
            </ul>
          )}

          <ScenePicker
            linked={song.links.map((l) => l.asset_id)}
            onPick={(scene) => void run(() => api.linkSong(song.id, scene.id), onChanged)}
          />
        </section>
      </div>
    </div>
  );
}

/** Link a scene or tone: type to search the library, pick with the arrows and Enter or a click. */
function ScenePicker({ linked, onPick }: { linked: number[]; onPick: (asset: AssetRow) => void }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<AssetRow[]>([]);
  const { loadInfo } = useContext(LoadContext);

  useEffect(() => {
    if (!query.trim()) return setFound([]);
    let live = true;
    const timer = setTimeout(() => {
      api
        .listAssets({ search: query, limit: 12 })
        .then((rows) => live && setFound(rows))
        .catch(() => {});
    }, 150);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query]);

  return (
    <Picker
      query={query}
      onQuery={setQuery}
      options={found.filter((asset) => !linked.includes(asset.id))}
      keyOf={(asset) => asset.id}
      onPick={onPick}
      placeholder="Link a scene or tone…"
      label="Link a scene or tone"
      render={(asset) => {
        const mark = LOAD_MARK[infoOf(loadInfo, asset.id).state];
        return (
          <span className="flex min-w-0 items-center gap-2">
            <span className={cn("shrink-0", mark.className)} title={mark.label}>
              {mark.mark}
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="truncate">
                {asset.fantom_name}
                <span className="ml-2 text-[10px] text-muted-foreground">{asset.kind}</span>
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {[assetSummary(asset), asset.sources[0]?.source_name].filter(Boolean).join(" · ")}
              </span>
            </span>
          </span>
        );
      }}
    />
  );
}

/** What a picker row says under the name: a scene's first tones, or where a tone lives. */
function assetSummary(asset: AssetRow): string {
  if (asset.detail.kind === "scene") return zoneSummary(asset);
  return [asset.detail.engine, asset.detail.bank].filter(Boolean).join(" ");
}
