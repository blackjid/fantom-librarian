import { useCallback, useEffect, useRef, useState } from "react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { open } from "@tauri-apps/plugin-dialog";
import { Check, ChevronDown, FolderOpen, Settings2, Upload } from "lucide-react";
import {
  api,
  message,
  onMenu,
  type Asset,
  type AssetRow,
  type ImportReport,
  type Song,
  type Source,
  type WorkspaceInfo,
  type ZoneLink,
} from "@/lib/api";
import { Welcome } from "@/components/Welcome";
import { AssetList } from "@/components/AssetList";
import { firstUsedZone, SETTLE, ZoneColumn } from "@/components/ZoneColumn";
import { matchZone } from "@/lib/needs";
import { TonePane } from "@/components/TonePane";
import { TonePicker } from "@/components/TonePicker";
import { ImportDialog } from "@/components/ImportDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { plural } from "@/lib/format";
import { isTyping, shortcutFree } from "@/lib/keys";

/** Where a scene jump left from, so Back can return to it. */
interface Spot {
  sceneId: number;
  zone: number | null;
  search: string;
  sourceId: number | null;
}

/** The three columns, left to right: a scene leads to its zones, a zone to its tone. */
type Column = "scenes" | "zones" | "tone";

export default function App() {
  const [workspace, setWorkspace] = useState<WorkspaceInfo | null>(null);
  const [resuming, setResuming] = useState(true);
  const [slowResume, setSlowResume] = useState(false);

  const [search, setSearch] = useState("");
  const [sourceId, setSourceId] = useState<number | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  /** Scenes per import, for the From menu. */
  const [sourceCounts, setSourceCounts] = useState<Record<number, number>>({});
  /** Every song, only to say why a scene matched a search. */
  const [songs, setSongs] = useState<Song[]>([]);
  /** A scene opened by a jump stays selected even when the search hides it, until the search changes. */
  const [pinned, setPinned] = useState<number | null>(null);
  const trail = useRef<Spot[]>([]);
  const [scenes, setScenes] = useState<AssetRow[]>([]);
  /** The scenes of the chosen import, when one is chosen; otherwise the library's own count. */
  const [sourceScenes, setSourceScenes] = useState(0);
  const [loading, setLoading] = useState(false);
  /** The query the rows on screen answer, so a selection is only judged against fresh rows. */
  const [loadedFor, setLoadedFor] = useState("");
  /** The selected scene in full, which is what the zones and the tone pane read. */
  const [scene, setScene] = useState<Asset | null>(null);
  /**
   * A scene chosen from the list whose full record has not arrived. The list marks it at once; the
   * zones go on showing the last scene until it lands, so holding a key down walks the list
   * without asking for every scene it passes.
   */
  const [pending, setPending] = useState<{ row: AssetRow; zone: number | null } | null>(null);
  const selectedRow: AssetRow | null = pending?.row ?? scene;
  const selectedId = selectedRow?.id ?? null;
  const [zone, setZone] = useState<number | null>(null);
  const [links, setLinks] = useState<Record<number, ZoneLink>>({});
  const [column, setColumn] = useState<Column>("scenes");
  const [picking, setPicking] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  /** The backup path of an upgrade notice the user has read and closed. */
  const [dismissedUpgrade, setDismissedUpgrade] = useState<string | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);
  const sceneList = useRef<HTMLUListElement>(null);
  const zoneList = useRef<HTMLUListElement>(null);
  const toneColumn = useRef<HTMLElement>(null);
  /** A change asks the column in `column` for focus. */
  const [focusAsk, setFocusAsk] = useState(0);

  const queryKey = `${sourceId}|${search}`;
  const zoneDetail =
    (scene?.detail.kind === "scene" && scene.detail.zones.find((z) => z.number === zone)) || null;

  /** Select a scene from a list row; its full record follows once the selection rests. */
  const choose = useCallback((row: AssetRow | null, at?: number) => {
    if (!row) {
      setPending(null);
      setScene(null);
      setZone(null);
      return;
    }
    setPending({ row, zone: at ?? firstUsedZone(row) });
  }, []);

  /** Select a scene already held in full, as a jump does. */
  const show = useCallback((asset: Asset, at?: number) => {
    setPending(null);
    setScene(asset);
    setZone(at ?? firstUsedZone(asset));
  }, []);

  useEffect(() => {
    if (!pending) return;
    let live = true;
    // Nothing on screen yet, or the very scene already shown, needs no wait.
    const timer = setTimeout(
      () => {
        api
          .getAsset(pending.row.id)
          .then((full) => {
            if (!live) return;
            setScene(full);
            setZone(pending.zone);
            setPending(null);
          })
          .catch((e) => {
            if (!live) return;
            setPending(null);
            setError(message(e));
          });
      },
      scene && scene.id !== pending.row.id ? SETTLE : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [pending]);

  const reset = useCallback(() => {
    setSearch("");
    setSourceId(null);
    setScenes([]);
    setPinned(null);
    trail.current = [];
    setLoadedFor("");
    choose(null);
    setColumn("scenes");
  }, [choose]);

  const pickWorkspace = useCallback(async () => {
    const picked = await open({ directory: true, multiple: false, title: "Open a library" });
    if (typeof picked !== "string") return;
    try {
      setWorkspace(await api.openWorkspace(picked, !(await api.isWorkspace(picked))));
      reset();
    } catch (e) {
      setError(message(e));
    }
  }, [reset]);

  const closeWorkspace = useCallback(async () => {
    await api.closeWorkspace();
    setWorkspace(null);
    reset();
  }, [reset]);

  /** Put the caret in the scene search, which is the way in. */
  const find = useCallback(() => {
    setColumn("scenes");
    searchRef.current?.focus();
    searchRef.current?.select();
  }, []);

  /** Move to a column and give it focus. */
  const go = useCallback((to: Column) => {
    setColumn(to);
    setFocusAsk((n) => n + 1);
  }, []);

  // Menu items do nothing of their own; they reach the same handlers the window uses.
  useEffect(() => {
    const unlisten = onMenu((action) => {
      switch (action) {
        case "import":
          setImporting(true);
          break;
        case "open-library":
          void pickWorkspace();
          break;
        case "close-library":
          void closeWorkspace();
          break;
        case "reveal-library":
          if (workspace) void revealItemInDir(workspace.path);
          break;
        case "find":
          find();
          break;
      }
    });
    return () => {
      void unlisten.then((off) => off());
    };
  }, [pickWorkspace, closeWorkspace, find, workspace?.path]);

  // Reopen last session's library, so the app lands where it was left.
  useEffect(() => {
    const slow = setTimeout(() => setSlowResume(true), 150);
    api
      .resumeWorkspace()
      .then(setWorkspace)
      // A library that will not open is the one thing the welcome screen must not stand in for.
      .catch((e) => setError(message(e)))
      .finally(() => {
        clearTimeout(slow);
        setResuming(false);
      });
    return () => clearTimeout(slow);
  }, []);

  const reloadMeta = useCallback(async () => {
    if (!workspace) return;
    try {
      const [nextSources, stats, nextSongs] = await Promise.all([
        api.listSources(),
        api.getStats(),
        api.listSongs().catch(() => []),
      ]);
      const counts = await Promise.all(nextSources.map((s) => api.countAssets({ source_id: s.id })));
      setSourceCounts(Object.fromEntries(nextSources.map((s, i) => [s.id, counts[i]!.scenes])));
      setSongs(nextSongs);
      setSources(nextSources);
      setWorkspace((current) => (current ? { ...current, stats } : current));
    } catch (e) {
      setError(message(e));
    }
  }, [workspace?.path]);

  useEffect(() => {
    void reloadMeta();
  }, [reloadMeta]);

  /** Only the newest request may land: a slow answer to an older query must not overwrite it. */
  const latest = useRef(0);
  const reloadScenes = useCallback(async () => {
    if (!workspace) return;
    const mine = ++latest.current;
    setLoading(true);
    try {
      const list = await api.listAssets({ kind: "scene", search, source_id: sourceId });
      if (mine !== latest.current) return;
      setScenes(list);
      setLoadedFor(queryKey);
      setError(null);
    } catch (e) {
      if (mine === latest.current) setError(message(e));
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [workspace?.path, search, sourceId, queryKey]);

  // How many scenes the chosen import holds changes with the import, not with what is typed.
  useEffect(() => {
    if (!workspace) return;
    let live = true;
    api
      .countAssets({ source_id: sourceId })
      .then((counts) => live && setSourceScenes(counts.scenes))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [workspace?.path, sourceId, sources]);

  // Typing should not fire a query per keystroke over a library of thousands. One character
  // matches nearly everything, so it waits longest: the next key is almost always on its way.
  useEffect(() => {
    const wait = search.trim().length === 1 ? 300 : search ? 180 : 0;
    const timer = setTimeout(() => void reloadScenes(), wait);
    return () => clearTimeout(timer);
  }, [reloadScenes, search]);

  // A scene that the search or import has dropped moves to the first result, so the zones never
  // describe something the list does not show. Only fresh rows are judged.
  useEffect(() => {
    if (loading || loadedFor !== queryKey) return;
    // Nothing selected (an empty result just ended) also takes the first scene.
    if (scenes[0] && (selectedId === null || (selectedId !== pinned && !scenes.some((a) => a.id === selectedId)))) {
      choose(scenes[0], matchZone(scenes[0], search, songs));
    } else if (selectedId !== null && selectedId !== pinned && !scenes.some((a) => a.id === selectedId)) {
      choose(null);
    }
  }, [scenes, loading, loadedFor, queryKey, selectedId, pinned, choose, search, songs]);

  // The zones' tone links, for the rows and for the tone pane.
  useEffect(() => {
    let live = true;
    setLinks({});
    if (scene) {
      api
        .zoneLinksForScene(scene.id)
        .then((found) => live && setLinks(Object.fromEntries(found.map((l) => [l.zone, l]))))
        .catch(() => {});
    }
    return () => {
      live = false;
    };
  }, [scene?.id]);

  // Focus follows a request to enter a column, unless it is already inside it.
  useEffect(() => {
    if (!focusAsk) return;
    const target =
      column === "scenes"
        ? (sceneList.current ?? searchRef.current)
        : column === "zones"
          ? zoneList.current
          : toneColumn.current?.querySelector<HTMLElement>("[data-nav]");
    const root = column === "scenes" ? sceneList.current?.closest("section") : toneColumn.current;
    if (target && !(column !== "zones" && root?.contains(document.activeElement))) target.focus();
  }, [focusAsk]);

  // A library opens on its search, so the first key typed finds a scene.
  useEffect(() => {
    if (workspace) searchRef.current?.focus();
  }, [workspace?.path]);

  // Global keys: / and ⌘F find. Neither fires in another text field or behind a popup.
  const zoneRef = useRef(zoneDetail);
  zoneRef.current = zoneDetail;
  const finding = useRef(find);
  finding.current = find;
  useEffect(() => {
    if (!workspace) return;
    const onKey = (event: KeyboardEvent) => {
      if (!shortcutFree(event)) return;
      const typing = isTyping(event.target);
      const command = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
      if (command && event.key.toLowerCase() === "f" && (!typing || event.target === searchRef.current)) {
        event.preventDefault();
        finding.current();
      } else if (
        !typing &&
        trail.current.length > 0 &&
        ((event.key === "[" && command) || (event.key === "ArrowLeft" && event.altKey && !event.metaKey && !event.ctrlKey))
      ) {
        event.preventDefault();
        void backing.current();
      } else if ((event.key === "b" || event.key === "B") && !command && !event.altKey && !typing) {
        // Browse similar tones for the selected zone, from any column.
        if (zoneRef.current) {
          event.preventDefault();
          setPicking(true);
        }
      } else if (event.key === "/" && !command && !event.altKey && !typing) {
        event.preventDefault();
        finding.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [workspace?.path]);

  /** To a scene and one of its zones. The search and import stay as they are. */
  const jump = async (sceneId: number, at: number | null) => {
    const asset = await api.getAsset(sceneId);
    setPinned(sceneId);
    show(asset, at ?? undefined);
    setPicking(false);
    go("zones");
  };

  /** From a tone's Used in list: remember where this came from. */
  const openScene = async (sceneId: number, at: number) => {
    try {
      const from = selectedId !== null && { sceneId: selectedId, zone, search, sourceId };
      await jump(sceneId, at);
      if (from) trail.current.push(from);
    } catch (e) {
      setError(message(e));
    }
  };

  /** ⌘[ or Alt+←: back to the scene and zone a jump left. */
  const back = async () => {
    const spot = trail.current.pop();
    if (!spot) return;
    try {
      setSearch(spot.search);
      setSourceId(spot.sourceId);
      await jump(spot.sceneId, spot.zone);
    } catch (e) {
      setError(message(e));
    }
  };
  const backing = useRef(back);
  backing.current = back;

  const browse = () => {
    if (zoneDetail) setPicking(true);
  };

  // Reopening is a local database read and usually beats the eye. Showing the spinner only once
  // it is genuinely slow keeps a flash of one off every launch.
  if (resuming) {
    return slowResume ? (
      <div className="flex h-screen items-center justify-center">
        <Spinner />
      </div>
    ) : (
      <div className="h-screen" />
    );
  }

  if (!workspace) {
    return <Welcome onOpen={setWorkspace} />;
  }

  const source = sources.find((s) => s.id === sourceId);
  // A jump to a scene the search hides still shows it, so the list agrees with the zones.
  const shown =
    selectedRow && selectedRow.id === pinned && !scenes.some((a) => a.id === selectedRow.id)
      ? [selectedRow, ...scenes]
      : scenes;
  const total = sourceId === null ? workspace.stats.scenes : sourceScenes;
  /** A column the user clicked in empty space of takes focus itself, so keys keep working. */
  const claim = (to: Column) => (event: React.FocusEvent) => {
    if (event.target === event.currentTarget) go(to);
  };
  const frame =
    "surface group/col flex min-h-0 flex-col overflow-hidden rounded-2xl bg-panel";

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      {/* `deep`, not a bare attribute: bare drags only on the header element itself, so a drag
          starting on a child span does nothing. Clickable children still block the drag. */}
      <header
        data-tauri-drag-region="deep"
        className="flex h-11 shrink-0 items-center gap-3 pr-3 pl-20"
      >
        <span className="text-sm font-medium">{workspace.name}</span>
        {/* Standing, so it cannot sit in the content flow — but it is a real warning, so it keeps
            the destructive colour rather than reading as another piece of chrome. */}
        {workspace.installation === "development" && (
          <Badge
            variant="outline"
            className="h-4 shrink-0 border-destructive/40 px-1.5 font-mono text-[10px] tracking-wide text-destructive uppercase"
            title="The development installation. Changes it makes to this library are real — keep your own library in the installed app."
          >
            Dev
          </Badge>
        )}
        <span className="truncate font-mono text-[11px] text-muted-foreground" title={workspace.path}>
          {workspace.path}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setImporting(true)}>
            <Upload data-icon="inline-start" />
            Import…
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Library menu">
                <Settings2 />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuGroup>
                <DropdownMenuItem onSelect={() => void revealItemInDir(workspace.path)}>
                  <FolderOpen />
                  Reveal library folder
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void closeWorkspace()}>
                  Close library
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {report && <ImportSummary report={report} onDismiss={() => setReport(null)} />}
      {workspace.upgrade && dismissedUpgrade !== workspace.upgrade.backup_path && (
        <Alert className="m-3 w-auto">
          <AlertTitle>Library brought up to date</AlertTitle>
          <AlertDescription>
            <div className="flex flex-col items-start gap-2">
              <span>
                Upgraded from format {workspace.upgrade.from_format} to{" "}
                {workspace.upgrade.to_format}. A copy of the library as it was is kept at{" "}
                <span className="font-mono">{workspace.upgrade.backup_path}</span> — delete it once
                you are happy.
              </span>
              <Button
                size="xs"
                variant="outline"
                onClick={() => setDismissedUpgrade(workspace.upgrade?.backup_path ?? null)}
              >
                Got it
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}

      {error && (
        <Alert variant="destructive" className="m-3 w-auto">
          <AlertTitle>Something went wrong</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {/* Three columns on one chassis, split by hairlines. The cursor fill marks the focused one. */}
      <div className="scroll-region-x flex min-h-0 flex-1 gap-2 overflow-x-auto px-2 pb-1">
        <section
          data-focused={column === "scenes"}
          tabIndex={-1}
          onFocus={claim("scenes")}
          onFocusCapture={() => setColumn("scenes")}
          className={cn(frame, "w-80 shrink-0 outline-none")}
        >
          <AssetList
            assets={shown}
            songs={songs}
            loading={loading}
            selectedId={selectedId}
            onSelect={(asset) => choose(asset, matchZone(asset, search, songs))}
            onEnter={() => {
              if (!scene && !pending) return;
              if (zone === null && scene && !pending) setZone(firstUsedZone(scene));
              go("zones");
            }}
            search={search}
            onSearch={(value) => {
              setPinned(null);
              setSearch(value);
            }}
            onEscape={() => (sceneList.current ?? searchRef.current)?.[sceneList.current ? "focus" : "blur"]()}
            title="Scenes"
            total={total}
            narrowed={sourceId !== null}
            onClearFilters={() => {
              setPinned(null);
              setSourceId(null);
            }}
            searchRef={searchRef}
            listRef={sceneList}
            keepB={zoneDetail !== null}
            searchPlaceholder="Search scenes, zone tones…"
            label="Scenes"
            empty={
              sourceId !== null && !search
                ? {
                    title: "0 scenes from this import",
                    description: "Its tones are reached through the zones of the scenes that play them.",
                  }
                : undefined
            }
            banner={
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="xs"
                    className="-ml-2 max-w-full self-start font-mono text-[11px] text-muted-foreground hover:bg-transparent hover:text-foreground"
                  >
                    <span className="truncate">From: {source?.name ?? "All imports"}</span>
                    <ChevronDown data-icon="inline-end" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="max-h-80 w-72 overflow-y-auto">
                  <DropdownMenuGroup>
                    <DropdownMenuItem
                      className="text-xs"
                      onSelect={() => {
                        setPinned(null);
                        setSourceId(null);
                      }}
                    >
                      <Check className={cn(sourceId !== null && "invisible")} />
                      All imports
                      <span className="ml-auto pl-3 font-mono text-[11px] text-muted-foreground">
                        {plural(workspace.stats.scenes, "scene")}
                      </span>
                    </DropdownMenuItem>
                    {sources.map((s) => {
                      const count = sourceCounts[s.id] ?? 0;
                      return (
                        <DropdownMenuItem
                          key={s.id}
                          disabled={count === 0 && sourceId !== s.id}
                          className="text-xs data-[disabled]:opacity-100 data-[disabled]:text-muted-foreground"
                          onSelect={() => {
                            setPinned(null);
                            setSourceId(s.id);
                          }}
                        >
                          <Check className={cn(sourceId !== s.id && "invisible")} />
                          <span className="truncate">{s.name}</span>
                          <span className="ml-auto pl-3 font-mono text-[11px] whitespace-nowrap text-muted-foreground">
                            {count === 0 ? "no scenes" : plural(count, "scene")}
                          </span>
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            }
          />
        </section>

        <section
          data-focused={column === "zones"}
          tabIndex={-1}
          onFocus={claim("zones")}
          onFocusCapture={() => setColumn("zones")}
          className={cn(frame, "@container min-w-[18rem] flex-1 outline-none")}
        >
          <ZoneColumn
            scene={scene}
            zone={zone}
            onZone={setZone}
            links={links}
            listRef={zoneList}
            onForward={() => go("tone")}
            onBack={() => go("scenes")}
            onBrowse={browse}
          />
        </section>

        <section
          ref={toneColumn}
          data-focused={column === "tone"}
          tabIndex={-1}
          onFocus={claim("tone")}
          onFocusCapture={() => setColumn("tone")}
          className={cn(frame, "w-[24rem] shrink-0 outline-none")}
        >
          <TonePane
            scene={scene}
            zone={zoneDetail}
            link={zone === null ? undefined : links[zone]}
            onOpenScene={(id, at) => void openScene(id, at)}
            onBrowse={browse}
            onBack={() => go("zones")}
          />
        </section>
      </div>

      <footer className="flex h-[22px] shrink-0 items-center justify-end gap-1 px-3 font-mono text-[11px] text-muted-foreground">
        <span>
          {shown.length === total ? plural(total, "scene") : `${shown.length} of ${plural(total, "scene")}`}
        </span>
        <span>·</span>
        <span>{plural(workspace.stats.tones, "tone")}</span>
        <span>·</span>
        <span>{plural(workspace.stats.samples, "sample")}</span>
      </footer>

      {picking && zoneDetail && (
        <TonePicker
          zone={zoneDetail}
          toneId={links[zoneDetail.number]?.confidence === "unresolved" ? null : (links[zoneDetail.number]?.tone_id ?? null)}
          onClose={() => {
            setPicking(false);
            go("zones");
          }}
          onOpenScene={(id, at) => void openScene(id, at)}
        />
      )}

      <ImportDialog
        open={importing}
        onOpenChange={setImporting}
        onImported={async (next) => {
          setReport(next);
          setSourceId(next.source_id);
          await reloadMeta();
        }}
      />
    </div>
  );
}

/** What an import actually did — including what it declined to do. */
function ImportSummary({ report, onDismiss }: { report: ImportReport; onDismiss: () => void }) {
  const nothingNew =
    report.scenes_added === 0 && report.tones_added === 0 && report.samples_catalogued === 0;

  return (
    <Alert className="m-3 w-auto">
      <AlertTitle>Imported “{report.source_name}”</AlertTitle>
      <AlertDescription>
        <div className="flex flex-col gap-2">
          <p>
            {plural(report.files_imported, "file")} · {plural(report.scenes_added, "new scene")} ·{" "}
            {plural(report.tones_added, "new tone")} ·{" "}
            {plural(report.samples_catalogued, "sample")}
            {report.assets_consolidated > 0 &&
              ` · ${report.assets_consolidated} matched material already in your library`}
            {report.files_skipped > 0 && ` · ${report.files_skipped} already imported`}
            {report.files_invalid > 0 && ` · ${plural(report.files_invalid, "file")} unusable`}
          </p>
          {nothingNew && report.assets_consolidated > 0 && (
            <p className="text-muted-foreground">
              Everything here was already in your library; the new source now shares it.
            </p>
          )}
          {report.warnings.length > 0 && (
            <details>
              <summary className="cursor-pointer text-xs">
                {plural(report.warnings.length, "note")} about this import
              </summary>
              <ul className="mt-1 flex flex-col gap-0.5 font-mono text-xs" data-selectable>
                {report.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </details>
          )}
          <Button size="sm" variant="outline" className="self-start" onClick={onDismiss}>
            Dismiss
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
