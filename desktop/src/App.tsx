import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { open } from "@tauri-apps/plugin-dialog";
import { Boxes, FolderOpen, Settings2 } from "lucide-react";
import {
  api,
  message,
  onMenu,
  type Asset,
  type ExpansionEntry,
  type ImportReport,
  type Facets,
  type KindCounts,
  type LoadInfo,
  type LoadState,
  type Origin,
  type Query,
  type Song,
  type Source,
  type Tag,
  type UsedBy,
  type WorkspaceInfo,
} from "@/lib/api";
import { Welcome } from "@/components/Welcome";
import { Sidebar, type LoadCounts, type Scope, type View } from "@/components/Sidebar";
import { AssetList, NoSelection } from "@/components/AssetList";
import { AssetDetail } from "@/components/AssetDetail";
import { SongsPanel } from "@/components/SongsPanel";
import { ExpansionsPanel } from "@/components/ExpansionsPanel";
import { Resizer } from "@/components/Resizer";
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
import { fileLabel, plural } from "@/lib/format";
import { infoOf } from "@/lib/needs";
import { isTyping, overlayOpen, shortcutFree } from "@/lib/keys";

/** The two views that browse the catalog, each with its own filters and selection. */
type Mode = "library" | "explorer";

interface Filters {
  scope: Scope;
  search: string;
  tags: string[];
  /** One type, and one bank within it, as the sidebar's tree chooses them. */
  type: string | null;
  bank: string | null;
  origin: Origin | null;
  /** Explorer only. */
  usedBy: UsedBy;
  willLoad: LoadState | null;
  /** Only what needs this expansion, set by following a link from the inventory. */
  needsCode: string | null;
  /** Archived assets are listed too: set when a link opens one. */
  archived: boolean;
}

const NO_FILTERS: Filters = {
  scope: { by: "all" },
  search: "",
  tags: [],
  type: null,
  bank: null,
  origin: null,
  usedBy: "any",
  willLoad: null,
  needsCode: null,
  archived: false,
};

const NO_FACETS: Facets = { engines: [], models: [], origins: [], plays: [] };
const NO_ROWS = { assets: [] as Asset[], facets: NO_FACETS };

/** One step back: the view, what was selected in it, and the zone the hop started from. */
interface Trail {
  view: View;
  selectedId: number | null;
  zone?: number;
  label: string;
  /** The filters as the hop found them, so Back puts them back. */
  filters: Record<Mode, Filters>;
}

function backLabel(from: Asset | null, zone?: number): string {
  if (!from) return "Back";
  return `Back to “${from.fantom_name}”${zone ? ` · zone ${zone}` : ""}`;
}

/** Pane widths in px: where each starts, and how far it may go either way. */
const SIDEBAR = { initial: 240, min: 192, max: 320 };
const LIST = { initial: 416, min: 288, max: 544 };

export default function App() {
  const [workspace, setWorkspace] = useState<WorkspaceInfo | null>(null);
  const [resuming, setResuming] = useState(true);
  const [slowResume, setSlowResume] = useState(false);

  const [view, setView] = useState<View>("library");
  /** The last of the two browsing views, which the filters and the selection belong to. */
  const [lastBrowse, setLastBrowse] = useState<Mode>("library");
  const mode: Mode = view === "library" || view === "explorer" ? view : lastBrowse;
  // The library and the explorer each keep their own filters.
  const [allFilters, setAllFilters] = useState<Record<Mode, Filters>>({
    library: NO_FILTERS,
    explorer: NO_FILTERS,
  });
  const filters = allFilters[mode];
  const setFilters = useCallback(
    (patch: Partial<Filters>) => {
      setNotice(null);
      setAllFilters((current) => ({ ...current, [mode]: { ...current[mode], ...patch } }));
    },
    [mode],
  );
  const { scope, search, type, bank, origin, usedBy, willLoad, needsCode, archived } = filters;
  const activeTags = filters.tags;
  /** Where Back goes: each hop from a zone to a tone, a tone to a scene, or a song to either. */
  const [trail, setTrail] = useState<Trail[]>([]);
  const [focusZone, setFocusZone] = useState<number | null>(null);
  /** An expansion the inventory should bring to the eye, when it was opened from a scene. */
  const [focusCode, setFocusCode] = useState<string | null>(null);
  /** Counters the list and search field watch: a change asks them for focus. */
  const [focusAsk, setFocusAsk] = useState({ list: 0, search: 0 });
  const ask = (what: "list" | "search") =>
    setFocusAsk((current) => ({ ...current, [what]: current[what] + 1 }));
  /** Every scene's and tone's verdict and codes, fetched once and shared by every view. */
  const [loadInfo, setLoadInfo] = useState<Record<number, LoadInfo>>({});
  const [useCounts, setUseCounts] = useState<Record<number, number>>({});
  /** The scope's own scene and tone totals, before any filter narrows them. */
  const [scopeCounts, setScopeCounts] = useState<KindCounts>({ scenes: 0, tones: 0 });
  const [expansions, setExpansions] = useState<ExpansionEntry[]>([]);
  const toLoad = expansions.filter((e) => e.state === "owned").length;
  /** What the last cross-navigation had to clear to show its target. */
  const [notice, setNotice] = useState<string | null>(null);
  /** The query the rows on screen answer, so a selection is only judged against fresh rows. */
  const [loadedFor, setLoadedFor] = useState("");

  /** Each view keeps its last rows, so switching back shows them while fresh ones load. */
  const [rows, setRows] = useState<Record<Mode, typeof NO_ROWS>>({
    library: NO_ROWS,
    explorer: NO_ROWS,
  });
  const { assets, facets } = rows[mode];
  const [sources, setSources] = useState<Source[]>([]);
  const [songs, setSongs] = useState<Song[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [selection, setSelection] = useState<Record<Mode, Asset | null>>({
    library: null,
    explorer: null,
  });
  const selected = selection[mode];
  const select = useCallback(
    (asset: Asset | null) => setSelection((current) => ({ ...current, [mode]: asset })),
    [mode],
);
  const [selectedSong, setSelectedSong] = useState<number | null>(null);
  /** Where focus lands on entering Songs: the search field, or the row Back returns to. */
  const [songsFocus, setSongsFocus] = useState<"search" | "row">("search");

  const searchRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(SIDEBAR.initial);
  const [listWidth, setListWidth] = useState(LIST.initial);
  /** Width the detail pane has had to absorb because the list was already at a bound. */
  const spill = useRef(0);
  const [importing, setImporting] = useState(false);
  /** The backup path of an upgrade notice the user has read and closed. */
  const [dismissedUpgrade, setDismissedUpgrade] = useState<string | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);

  const pickWorkspace = useCallback(async () => {
    const picked = await open({ directory: true, multiple: false, title: "Open a library" });
    if (typeof picked !== "string") return;
    try {
      setWorkspace(await api.openWorkspace(picked, !(await api.isWorkspace(picked))));
      setSelection({ library: null, explorer: null });
      setRows({ library: NO_ROWS, explorer: NO_ROWS });
      setLoadInfo({});
      setLoadedFor("");
      setAllFilters({ library: NO_FILTERS, explorer: NO_FILTERS });
      setTrail([]);
      setView("library");
    } catch (e) {
      setError(message(e));
    }
  }, []);

  const closeWorkspace = useCallback(async () => {
    await api.closeWorkspace();
    setWorkspace(null);
    setSelection({ library: null, explorer: null });
    setRows({ library: NO_ROWS, explorer: NO_ROWS });
    setLoadInfo({});
    setLoadedFor("");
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
          if (view === "songs" || view === "expansions") setView(lastBrowse);
          ask("search");
          break;
      }
    });
    return () => {
      void unlisten.then((off) => off());
    };
  }, [pickWorkspace, closeWorkspace, workspace?.path, view, lastBrowse]);

  const spread = useCallback((delta: number) => {
    setListWidth((current) => {
      let remaining = delta;
      // What the detail last had to absorb comes back to it first, so growing the window
      // retraces the steps shrinking it took.
      if (spill.current !== 0 && Math.sign(spill.current) !== Math.sign(remaining)) {
        const repaid = Math.min(Math.abs(remaining), Math.abs(spill.current)) * Math.sign(remaining);
        spill.current += repaid;
        remaining -= repaid;
      }
      const room = remaining > 0 ? LIST.max - current : LIST.min - current;
      const taken = remaining > 0 ? Math.min(remaining, room) : Math.max(remaining, room);
      spill.current += remaining - taken;
      return current + taken;
    });
  }, []);

  // The sidebar keeps the width it was given; the window's is the list's to take, up to its
  // bounds, and the detail pane takes what is left over.
  useEffect(() => {
    let previous = window.innerWidth;
    const onResize = () => {
      const delta = window.innerWidth - previous;
      previous = window.innerWidth;
      if (delta !== 0) spread(delta);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [spread]);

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

  const reloadSidebar = useCallback(async () => {
    if (!workspace) return;
    try {
      const [nextSources, nextTags, nextSongs, stats] = await Promise.all([
        api.listSources(),
        api.listTags(),
        api.listSongs(),
        api.getStats(),
      ]);
      setSources(nextSources);
      setTags(nextTags);
      setSongs(nextSongs);
      setWorkspace((current) => (current ? { ...current, stats } : current));
    } catch (e) {
      setError(message(e));
    }
  }, [workspace?.path]);

  useEffect(() => {
    void reloadSidebar();
  }, [reloadSidebar]);

  /** The view's own filters; the kind is the view's, so it is added where the query is sent. */
  const baseQuery: Query = useMemo(
    () => ({
      search,
      source_id: scope.by === "source" ? scope.id : null,
      file_id: scope.by === "file" ? scope.id : null,
      tags: activeTags,
      engines: type ? [type] : [],
      models: bank ? [bank] : [],
      origin: mode === "explorer" ? origin : null,
      used_by: mode === "explorer" ? usedBy : null,
      include_archived: archived,
    }),
    [search, scope, activeTags.join(" "), type, bank, origin, usedBy, mode, archived],
  );
  const kind = mode === "library" ? "scene" : "tone";
  const queryKey = `${kind}:${JSON.stringify(baseQuery)}`;

  /** Only the newest request may land: a slow answer to an older query must not overwrite it. */
  const latest = useRef(0);
  const reloadAssets = useCallback(async () => {
    if (!workspace || (view !== "library" && view !== "explorer")) return;
    const mine = ++latest.current;
    setLoading(true);
    try {
      const [list, available, uses, totals] = await Promise.all([
        api.listAssets({ ...baseQuery, kind }),
        api.listFacets({ ...baseQuery, kind }),
        mode === "explorer" ? api.toneUseCounts() : null,
        api.countAssets({
          source_id: baseQuery.source_id,
          file_id: baseQuery.file_id,
        }),
      ]);
      if (mine !== latest.current) return;
      setRows((current) => ({ ...current, [mode]: { assets: list, facets: available } }));
      setLoadedFor(queryKey);
      if (uses) setUseCounts(uses);
      if (totals) setScopeCounts(totals);
      setError(null);
    } catch (e) {
      if (mine === latest.current) setError(message(e));
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [workspace?.path, view, mode, baseQuery, kind, queryKey]);

  // Rows kept while away may be stale on return, so none is judged fresh until reloaded.
  useEffect(() => {
    if (view !== "songs" && view !== "expansions") return;
    latest.current += 1;
    setLoadedFor("");
  }, [view]);

  /** Load marks change with the inventory, an import or another library, and nothing else. */
  const loadsSeq = useRef(0);
  const reloadLoads = useCallback(async () => {
    if (!workspace) return;
    const mine = ++loadsSeq.current;
    try {
      const next = await api.loadStates();
      if (mine === loadsSeq.current) setLoadInfo(next);
    } catch {
      // Marks are context; the views work without them.
    }
  }, [workspace?.path]);
  useEffect(() => {
    void reloadLoads();
  }, [reloadLoads]);

  const reloadExpansions = useCallback(async () => {
    if (!workspace) return;
    try {
      setExpansions(await api.listExpansions());
    } catch {
      // The inventory is context for marks and needs; the views work without it.
    }
  }, [workspace?.path]);
  useEffect(() => {
    void reloadExpansions();
  }, [reloadExpansions, view]);

  // What the inventory changed reaches every mark, here and in the views that read them.
  const inventoryChanged = useCallback(() => {
    void reloadExpansions();
    void reloadLoads();
  }, [reloadExpansions, reloadLoads]);

  // The rows that survive the Will load chip, and how many sit at each mark.
  const loadCounts = useMemo<LoadCounts>(() => {
    const out = { plays: 0, loadable: 0, missing: 0 };
    for (const a of assets) out[infoOf(loadInfo, a.id).state] += 1;
    return out;
  }, [assets, loadInfo]);
  const shown = useMemo(
    () =>
      willLoad || needsCode
        ? assets.filter((a) => {
            const info = infoOf(loadInfo, a.id);
            return (
              (!willLoad || info.state === willLoad) &&
              (!needsCode || info.codes.some((c) => c.code === needsCode))
            );
          })
        : assets,
    [assets, loadInfo, willLoad, needsCode],
  );

  // A selection that the filters have dropped moves to the first result, so the detail pane never
  // describes something the list does not show. Only fresh rows are judged.
  useEffect(() => {
    if (loading || loadedFor !== queryKey) return;
    if (!selected || !shown.some((a) => a.id === selected.id)) select(shown[0] ?? null);
  }, [shown, loading, loadedFor, queryKey, selected?.id]);

  // Typing should not fire a query per keystroke over a library of thousands.
  useEffect(() => {
    const timer = setTimeout(() => void reloadAssets(), search ? 180 : 0);
    return () => clearTimeout(timer);
  }, [reloadAssets, search]);

  // Keep the open detail pane in step with an edit made inside it.
  const refreshSelected = useCallback(async () => {
    if (!selected) return;
    try {
      select(await api.getAsset(selected.id));
    } catch {
      select(null);
    }
  }, [selected?.id, select]);

  const onChanged = useCallback(async () => {
    await Promise.all([refreshSelected(), reloadAssets(), reloadSidebar()]);
  }, [refreshSelected, reloadAssets, reloadSidebar]);

  const narrowed =
    scope.by !== "all" ||
    Boolean(type || bank || origin || willLoad || needsCode || archived) ||
    usedBy !== "any";

  /** What the list header calls the current scope, and the path beneath it when there is one. */
  const heading = useMemo(() => {
    const label = mode === "library" ? "Scenes" : "Tone explorer";
    if (scope.by === "source") {
      const source = sources.find((s) => s.id === scope.id);
      return { title: source?.name ?? "Source", subtitle: label };
    }
    if (scope.by === "file") {
      const source = sources.find((s) => s.files.some((f) => f.id === scope.id));
      const file = source?.files.find((f) => f.id === scope.id);
      const name = file?.file_name ?? "File";
      const multi = (source?.files.length ?? 0) > 1;
      return {
        title: source ? (multi ? `${source.name} · ${fileLabel(name)}` : source.name) : fileLabel(name),
        subtitle: name.includes("/") ? `${label} · ${name}` : label,
      };
    }
    return { title: label, subtitle: undefined };
  }, [scope, sources, mode]);

  /** Move to a place from the sidebar: a fresh start, so the way back is cleared. */
  const go = (next: View) => {
    setNotice(null);
    setSongsFocus("search");
    setView(next);
    setTrail([]);
    setFocusZone(null);
    setFocusCode(null);
    if (next === "library" || next === "explorer") {
      ask("search");
      setLastBrowse(next);
      setAllFilters((current) => ({
        ...current,
        [next]: { ...current[next], scope: { by: "all" } },
      }));
    }
  };

  /** The tone explorer, limited to what the library view is limited to. */
  const explore = () => {
    setAllFilters((current) => ({
      ...current,
      explorer: { ...current.explorer, scope: current.library.scope },
    }));
    setLastBrowse("explorer");
    setView("explorer");
    setTrail([]);
  };

  /** Remember where this is, so Back can return to it with its filters. */
  const pushTrail = (from: Pick<Trail, "zone" | "label">) =>
    setTrail((current) => [
      ...current,
      {
        view,
        selectedId: view === "library" || view === "explorer" ? (selected?.id ?? null) : null,
        filters: allFilters,
        ...from,
      },
    ]);

  /** Open an asset in the view that holds its kind, leaving a way back to where this was. */
  const openAsset = async (
    id: number,
    to: Mode,
    from: Omit<Trail, "view" | "selectedId" | "filters">,
  ) => {
    try {
      const asset = await api.getAsset(id);
      pushTrail(from);
      setSelection((current) => ({ ...current, [to]: asset }));
      // The target view may be filtered to something that hides the asset; arriving is not the
      // moment to leave the user looking at a list that does not contain what they asked for.
      const hidden = JSON.stringify(allFilters[to]) !== JSON.stringify(NO_FILTERS);
      if (asset.archived_at) {
        // An archived asset is not listed unless asked for, and it would be swapped for another.
        setAllFilters((current) => ({ ...current, [to]: { ...NO_FILTERS, archived: true } }));
        setNotice(`Showing archived assets to show ${asset.fantom_name}`);
      } else if (hidden) {
        setAllFilters((current) => ({ ...current, [to]: NO_FILTERS }));
        setNotice(`Filters cleared to show ${asset.fantom_name}`);
      } else {
        setNotice(null);
      }
      setFocusZone(null);
      setLastBrowse(to);
      setView(to);
      ask("list");
    } catch (e) {
      setError(message(e));
    }
  };
  const here = (zone?: number) =>
    view === "songs"
      ? "Back to Songs"
      : view === "expansions"
        ? "Back to Expansions"
        : backLabel(selected, zone);
  /** From a scene or tone to a song that holds it. */
  const openSong = (id: number) => {
    pushTrail({ label: here() });
    setNotice(null);
    setSelectedSong(id);
    setView("songs");
  };
  /** To the inventory, optionally bringing one expansion's row to the eye. */
  const openExpansions = (code?: string) => {
    pushTrail({ label: here() });
    setNotice(null);
    setFocusCode(code ?? null);
    setView("expansions");
  };
  /** From the inventory to the scenes that need one expansion. */
  const openScenesNeeding = (code: string) => {
    pushTrail({ label: here() });
    setNotice(null);
    setAllFilters((current) => ({ ...current, library: { ...NO_FILTERS, needsCode: code } }));
    setLastBrowse("library");
    setView("library");
    ask("list");
  };
  const openTone = (id: number, zone?: number) =>
    openAsset(id, "explorer", { zone, label: here(zone) });
  const openScene = (id: number, zone?: number) =>
    openAsset(id, "library", { zone, label: here(zone) });

  const back = async () => {
    const step = trail[trail.length - 1];
    if (!step) return;
    setNotice(null);
    setTrail((current) => current.slice(0, -1));
    setAllFilters(step.filters);
    setSongsFocus("row");
    setView(step.view);
    if (step.view === "library" || step.view === "explorer") {
      setLastBrowse(step.view);
      const to = step.view;
      try {
        const asset = step.selectedId === null ? null : await api.getAsset(step.selectedId);
        setSelection((current) => ({ ...current, [to]: asset }));
      } catch {
        setSelection((current) => ({ ...current, [to]: null }));
      }
    }
    setFocusZone(step.zone ?? null);
    setFocusCode(null);
    // A zone link takes focus when Back lands on the zone it left from; otherwise the list does.
    if ((step.view === "library" || step.view === "explorer") && !step.zone) ask("list");
  };

  const VIEW_KEYS: View[] = ["library", "explorer", "songs", "expansions"];
  /** Go to the search field, leaving a view that has none. */
  const find = () => {
    if (view === "songs") {
      const field = document.querySelector<HTMLInputElement>("input[aria-label='Search songs']");
      if (field) {
        field.focus();
        field.select();
        return;
      }
    }
    if (view === "songs" || view === "expansions") setView(lastBrowse);
    ask("search");
  };

  // Global keys: / and ⌘F find, ⌘1–4 switch views. None fires in a text field or behind a popup.
  // The menu carries the same accelerators, so these reach the same functions.
  const shortcuts = useRef({ go, find });
  shortcuts.current = { go, find };
  useEffect(() => {
    if (!workspace) return;
    const onKey = (event: KeyboardEvent) => {
      if (!shortcutFree(event)) return;
      const typing = isTyping(event.target);
      const command = (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey;
      if (command && event.key.toLowerCase() === "f" && (!typing || event.target === searchRef.current)) {
        event.preventDefault();
        shortcuts.current.find();
      } else if (event.key === "/" && !command && !event.altKey && !typing) {
        event.preventDefault();
        shortcuts.current.find();
      } else if (command && !typing && ["1", "2", "3", "4"].includes(event.key)) {
        event.preventDefault();
        shortcuts.current.go(VIEW_KEYS[Number(event.key) - 1]!);
      }
    };
    window.addEventListener("keydown", onKey);
    const unlisten = onMenu((action) => {
      if (overlayOpen()) return;
      if (action.startsWith("view-")) {
        shortcuts.current.go(action.slice(5) as View);
      }
    });
    return () => {
      window.removeEventListener("keydown", onKey);
      void unlisten.then((off) => off());
    };
  }, [workspace?.path]);

  // The list holds focus when a library opens, so the keyboard works from the first moment.
  useEffect(() => {
    if (workspace) ask("list");
  }, [workspace?.path]);

  // Back from the keyboard: ⌘[ anywhere, Alt+← and Backspace when no text field owns the key.
  const backRef = useRef(back);
  backRef.current = back;
  const hasTrail = trail.length > 0;
  useEffect(() => {
    if (!hasTrail) return;
    const onKey = (event: KeyboardEvent) => {
      if (!shortcutFree(event)) return;
      const typing = isTyping(event.target);
      const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
      const goBack =
        (event.metaKey && event.key === "[") ||
        (event.altKey && event.key === "ArrowLeft" && !typing) ||
        (event.key === "Backspace" && plain && !typing);
      if (!goBack) return;
      event.preventDefault();
      void backRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hasTrail]);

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
            className="shrink-0 border-destructive/40 text-[10px] tracking-wide text-destructive uppercase"
            title="The development installation. Changes it makes to this library are real — keep your own library in the installed app."
          >
            Dev
          </Badge>
        )}
        <span className="truncate text-xs text-muted-foreground" title={workspace.path}>
          {workspace.path}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Library menu">
                <Settings2 />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                <DropdownMenuItem onSelect={() => go("expansions")}>
                  <Boxes />
                  Expansion inventory
                </DropdownMenuItem>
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

      {/* Panes shrink to their floors, then the shell scrolls. The detail pane is the only
          `flex-1`, so without a floor it is the one that collapses to nothing. */}
      <div className="scroll-region-x flex min-h-0 flex-1 overflow-x-auto pr-2 pb-1.5">
        <Sidebar
          width={sidebarWidth}
          view={view}
          onView={go}
          scope={scope}
          onScope={(next) => {
            if (view === "songs" || view === "expansions") setView(lastBrowse);
            setFilters({ scope: next });
          }}
          sceneCount={workspace.stats.scenes}
          toneCount={workspace.stats.tones}
          songCount={songs.length}
          expansionsToLoad={toLoad}
          sources={sources}
          tags={tags}
          activeTags={activeTags}
          facets={facets}
          type={type}
          bank={bank}
          origin={origin}
          usedBy={usedBy}
          willLoad={willLoad}
          loadCounts={loadCounts}
          needsCode={needsCode}
          onNeedsCode={(code) => setFilters({ needsCode: code })}
          onType={(value) => setFilters({ type: type === value ? null : value, bank: null })}
          onBank={(value) => setFilters({ bank: bank === value ? null : value })}
          onOrigin={(next) => setFilters({ origin: origin === next ? null : next })}
          onUsedBy={(next) => setFilters({ usedBy: next })}
          onWillLoad={(next) => setFilters({ willLoad: willLoad === next ? null : next })}
          onToggleTag={(tag) =>
            setFilters({
              tags: activeTags.includes(tag)
                ? activeTags.filter((t) => t !== tag)
                : [...activeTags, tag],
            })
          }
          onImport={() => setImporting(true)}
        />

        <Resizer
          label="Sidebar width"
          width={sidebarWidth}
          onWidth={setSidebarWidth}
          onReset={() => setSidebarWidth(SIDEBAR.initial)}
          min={SIDEBAR.min}
          max={SIDEBAR.max}
        />

        {view === "expansions" ? (
          <ExpansionsPanel
            onError={setError}
            onChanged={inventoryChanged}
            loadInfo={loadInfo}
            focusCode={focusCode}
            onOpenScenes={openScenesNeeding}
            onBack={trail.length > 0 ? () => void back() : undefined}
            backLabel={trail[trail.length - 1]?.label}
          />
        ) : view === "songs" ? (
          <SongsPanel
            songs={songs}
            selectedId={selectedSong}
            onSelect={setSelectedSong}
            focusOn={songsFocus}
            onBack={trail.length > 0 ? () => void back() : undefined}
            backLabel={trail[trail.length - 1]?.label}
            onChanged={reloadSidebar}
            loadInfo={loadInfo}
            onOpenTone={(id) => void openTone(id)}
            onOpenScene={(id) => void openScene(id)}
          />
        ) : (
          // One panel holds both: the list is the panel's own surface, and the detail is a card
          // inset within it — contained by the list rather than butted against it.
          <div className="surface flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-2xl bg-panel">
            <AssetList
              width={listWidth}
              assets={shown}
              loading={loading}
              selectedId={selected?.id ?? null}
              onSelect={(asset) => {
                setFocusZone(null);
                select(asset);
              }}
              search={search}
              onSearch={(value) => setFilters({ search: value })}
              activeTags={activeTags}
              onClearTag={(tag) => setFilters({ tags: activeTags.filter((t) => t !== tag) })}
              title={heading.title}
              total={mode === "library" ? workspace.stats.scenes : workspace.stats.tones}
              onClearScope={scope.by !== "all" ? () => setFilters({ scope: { by: "all" } }) : undefined}
              narrowed={narrowed}
              onClearFilters={() =>
                setFilters({
                  scope: NO_FILTERS.scope,
                  type: null,
                  bank: null,
                  origin: null,
                  usedBy: "any",
                  willLoad: null,
                  needsCode: null,
                  archived: false,
                })
              }
              songs={songs}
              subtitle={heading.subtitle}
              searchRef={searchRef}
              focusAsk={focusAsk}
              loadInfo={loadInfo}
              useCounts={mode === "explorer" ? useCounts : undefined}
              onBack={trail.length > 0 ? () => void back() : undefined}
              backLabel={trail[trail.length - 1]?.label}
              searchPlaceholder={
                mode === "library" ? "Search scenes, songs, zone tones…" : "Search tones…"
              }
              banner={
                <>
                  {notice && (
                    <p className="mt-2 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
                      {notice}
                    </p>
                  )}
                  {mode === "library" && scope.by !== "all" && scopeCounts.tones > 0 ? (
                  <button
                    type="button"
                    onClick={explore}
                    className="mt-2 flex items-center gap-1 rounded-md bg-muted px-2 py-1 text-left text-xs text-muted-foreground hover:text-foreground"
                  >
                    +{plural(scopeCounts.tones, "tone")} in this source → Explore
                  </button>
                  ) : null}
                </>
              }
              emptyExtra={
                mode === "library" && scopeCounts.scenes === 0 && scopeCounts.tones > 0 ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={explore}
                  >
                    0 scenes · {plural(scopeCounts.tones, "tone")} → Explore tones
                  </Button>
                ) : undefined
              }
            />

            {/* The strip sits in the card's own margin, so dragging it costs no extra gap. */}
            <Resizer
              label="List width"
              width={listWidth}
              onWidth={(next) => {
                spill.current = 0;
                setListWidth(next);
              }}
              onReset={() => {
                spill.current = 0;
                setListWidth(LIST.initial);
              }}
              min={LIST.min}
              max={LIST.max}
              tabbable={false}
              className="my-2"
            />

            <div className="surface my-2 mr-2 min-w-[22rem] flex-1 overflow-hidden rounded-lg bg-panel-raised">
              {selected ? (
                <AssetDetail
                  key={selected.id}
                  asset={selected}
                  onChanged={onChanged}
                  onOpenTone={(id, zone) => void openTone(id, zone)}
                  onOpenScene={(id, zone) => void openScene(id, zone)}
                  load={infoOf(loadInfo, selected.id)}
                  loads={loadInfo}
                  songs={songs.filter((song) => song.links.some((l) => l.asset_id === selected.id))}
                  onOpenExpansions={openExpansions}
                  allSongs={songs}
                  onOpenSong={openSong}
                  onSongsChanged={reloadSidebar}
                  focusZone={focusZone}
                />
              ) : (
                <NoSelection />
              )}
            </div>
          </div>
        )}
      </div>

      <footer className="flex h-6 shrink-0 items-center justify-end gap-1 pr-3 pl-3 text-[11px] tabular-nums text-muted-foreground">
        <span>{plural(workspace.stats.scenes, "scene")}</span>
        <span>·</span>
        <span>{plural(workspace.stats.tones, "tone")}</span>
        <span>·</span>
        <span>{plural(workspace.stats.samples, "sample")}</span>
      </footer>

      <ImportDialog
        open={importing}
        onOpenChange={setImporting}
        onImported={async (next) => {
          setReport(next);
          setAllFilters((current) => ({
            ...current,
            library: { ...current.library, scope: { by: "source", id: next.source_id } },
          }));
          setLastBrowse("library");
          setView("library");
          setTrail([]);
          await Promise.all([reloadSidebar(), reloadLoads()]);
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
