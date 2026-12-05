import { useEffect, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowLeft, Disc3, Search, X } from "lucide-react";
import type { Asset, LoadInfo, LoadState, Song } from "@/lib/api";
import { blockingLabel, infoOf, matchNote } from "@/lib/needs";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { plural } from "@/lib/format";

/** What the user actually narrowed by, so the empty state can name it back to them. */
function describeFilter(search: string, tags: string[]): string {
  const parts = [];
  if (search) parts.push(`“${search}”`);
  if (tags.length > 0) parts.push(tags.map((t) => `#${t}`).join(" "));
  return parts.join(" + ");
}

/** The load mark on a scene row: plays, needs an owned expansion loaded, or needs one not owned. */
export const LOAD_MARK: Record<LoadState, { mark: string; label: string; className: string }> = {
  plays: { mark: "●", label: "Plays", className: "text-emerald-500" },
  loadable: {
    mark: "◐",
    label: "Needs an owned expansion loaded",
    className: "text-amber-500",
  },
  missing: {
    mark: "○",
    label: "Needs an expansion you do not own",
    className: "text-destructive",
  },
};

/** The first two tones a scene's zones play, as the zones name them. */
export function zoneSummary(asset: Asset): string {
  if (asset.detail.kind !== "scene") return "";
  return asset.detail.zones
    .filter((zone) => zone.state !== "unused" && zone.tone !== "—")
    .slice(0, 2)
    .map((zone) => zone.tone)
    .join(" / ");
}

/**
 * What tells one tone from another of the same name: a built-in sound by its bank, one from a file
 * by the pack it came in and where it sat there.
 */
function toneSummary(asset: Asset): string {
  if (asset.detail.kind !== "tone") return "";
  if (asset.origin === "factory") {
    return [asset.detail.engine, asset.detail.bank, asset.detail.category].filter(Boolean).join(" · ");
  }
  const source = asset.sources[0];
  return [
    source?.source_name,
    asset.detail.engine,
    asset.detail.category,
    source && `slot ${source.slot + 1}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * The middle pane: scenes in the library, tones in the explorer. Each view fills it with one
 * kind, so this list never mixes them and every row means the same thing.
 */
export function AssetList({
  width,
  assets,
  loading,
  selectedId,
  onSelect,
  search,
  onSearch,
  activeTags,
  onClearTag,
  title,
  total,
  onClearScope,
  narrowed,
  onClearFilters,
  songs,
  subtitle,
  searchRef,
  focusAsk,
  loadInfo,
  useCounts,
  onBack,
  backLabel,
  searchPlaceholder = "Search names and notes…",
  emptyExtra,
  banner,
}: {
  /** Dragged by the shell, which owns the bounds. */
  width: number;
  assets: Asset[];
  loading: boolean;
  selectedId: number | null;
  onSelect: (asset: Asset) => void;
  search: string;
  onSearch: (value: string) => void;
  activeTags: string[];
  onClearTag: (tag: string) => void;
  title: string;
  /** The scope's own count of this kind, to read the shown count against. */
  total?: number;
  /** Set when a source or file limits the list: shows a way to let it go. */
  onClearScope?: () => void;
  /** Any filter beyond search and tags is on. */
  narrowed: boolean;
  onClearFilters: () => void;
  songs: Song[];
  subtitle?: string;
  /** Lets the Find menu item put the caret in the search box. */
  searchRef?: React.RefObject<HTMLInputElement | null>;
  /** A change in either count asks for focus: the list after a hop, the search after a view switch. */
  focusAsk?: { list: number; search: number };
  /** Rows show their mark and the expansion they wait on from here. */
  loadInfo: Record<number, LoadInfo>;
  /** Tone rows show how many scenes play them from here. */
  useCounts?: Record<number, number>;
  onBack?: () => void;
  backLabel?: string;
  searchPlaceholder?: string;
  /** Shown in the empty state when nothing is filtering the list. */
  emptyExtra?: React.ReactNode;
  /** A line under the title, e.g. the tones a source holds that this list does not show. */
  banner?: React.ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const filtered = Boolean(search) || activeTags.length > 0 || narrowed;
  /** Set while the arrows walk the list, so the row stays at the edge instead of jumping to the middle. */
  const stepping = useRef(false);

  const wantList = useRef(false);
  useEffect(() => {
    if (focusAsk?.list) wantList.current = true;
  }, [focusAsk?.list]);
  // Rows may arrive after the ask does, so every render gets to honour it.
  useEffect(() => {
    if (wantList.current && listRef.current) {
      listRef.current.focus();
      wantList.current = false;
    }
  });
  useEffect(() => {
    if (focusAsk?.search) {
      searchRef?.current?.focus();
      searchRef?.current?.select();
    }
  }, [focusAsk?.search]);

  // A whole backup is a couple of thousand sounds. Only the visible slice is in the DOM, which is
  // what keeps this list scrolling at the same speed however big the library gets.
  const virtual = useVirtualizer({
    count: assets.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 30,
    overscan: 12,
    getItemKey: (index) => assets[index]?.id ?? index,
  });

  // Keep the selected row on screen when the arrows walk it past either edge.
  useEffect(() => {
    if (selectedId === null) return;
    const index = assets.findIndex((asset) => asset.id === selectedId);
    if (index >= 0) virtual.scrollToIndex(index, { align: stepping.current ? "auto" : "center" });
    stepping.current = false;
    // Rows may arrive after the selection does (cross-navigation), so they count as a trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, assets, loading]);

  /** Arrow keys walk the list; Home and End jump to its ends. */
  function onKeyDown(event: React.KeyboardEvent) {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[event.key];
    const index = assets.findIndex((asset) => asset.id === selectedId);

    let next: number;
    if (step !== undefined) {
      next = index < 0 ? (step > 0 ? 0 : assets.length - 1) : index + step;
    } else if (event.key === "Enter" || event.key === "ArrowRight") {
      // On into the detail pane: a scene's zones, when it has them.
      const zone = document.querySelector<HTMLElement>("[data-zone-row][tabindex='0']");
      if (zone) {
        event.preventDefault();
        zone.focus();
      }
      return;
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = assets.length - 1;
    } else {
      // A printable key starts a search: the field takes it as typed.
      if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
        searchRef?.current?.focus();
      }
      return;
    }

    event.preventDefault();
    stepping.current = true;
    const target = assets[Math.min(Math.max(next, 0), assets.length - 1)];
    if (target) onSelect(target);
  }

  return (
    // The panel's surface and corners belong to the wrapper, which holds the detail card too.
    <div style={{ width }} className="flex h-full shrink-0 flex-col">
      <div className="flex flex-col p-3">
        {onBack && (
          <Button variant="ghost" size="sm" className="mb-1 -ml-2 self-start" onClick={onBack}>
            <ArrowLeft data-icon="inline-start" />
            <span className="truncate">{backLabel ?? "Back"}</span>
          </Button>
        )}
        <div className="flex min-w-0 flex-col">
          <div className="flex min-w-0 items-center gap-1.5">
            <h2 className="truncate text-sm font-medium" title={subtitle ?? title}>
              {title}
            </h2>
            {onClearScope && (
              <button
                type="button"
                onClick={onClearScope}
                aria-label="Show everything"
                title="Show everything"
                className="shrink-0 rounded-full p-0.5 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            )}
            {loading && assets.length > 0 && <Spinner className="ml-auto size-3.5 shrink-0" />}
            {total !== undefined && (
              <span
                className={cn(
                  "shrink-0 text-xs text-muted-foreground tabular-nums",
                  !(loading && assets.length > 0) && "ml-auto",
                )}
              >
                {assets.length === total ? total : `${assets.length} of ${total}`}
              </span>
            )}
          </div>
          {subtitle && (
            <span className="truncate text-xs text-muted-foreground" title={subtitle}>
              {subtitle}
            </span>
          )}
        </div>

        {banner}

        <div className="relative mt-2">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchRef}
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            placeholder={searchPlaceholder}
            className="pl-8"
            onKeyDown={(e) => {
              // Down out of the search field lands on the list without a mouse.
              if (e.key === "ArrowDown") {
                e.preventDefault();
                listRef.current?.focus();
                if (!assets.some((a) => a.id === selectedId) && assets[0]) onSelect(assets[0]);
              }
              // Escape drops the search and the field with it.
              if (e.key === "Escape") {
                onSearch("");
                e.currentTarget.blur();
              }
            }}
          />
        </div>

        {/* Only the tag chips live here now; the kind is a place in the sidebar, not a filter. */}
        {activeTags.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {activeTags.map((tag) => (
              <Badge key={tag} variant="secondary" className="gap-1">
                {tag}
                {/* The chip stays small; only the target grows to 24×24. */}
                <button
                  type="button"
                  onClick={() => onClearTag(tag)}
                  aria-label={`Clear ${tag}`}
                  className="relative rounded-full after:absolute after:-inset-[6px] after:content-['']"
                >
                  <X className="size-3" />
                </button>
              </Badge>
            ))}
          </div>
        )}
      </div>

      <div
        ref={scrollRef}
        aria-busy={loading}
        className={cn(
          "scroll-region flex-1 transition-opacity",
          loading && assets.length > 0 && "opacity-60",
        )}
      >
        {loading && assets.length === 0 ? (
          <div className="flex flex-col gap-2 p-3">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : assets.length === 0 ? (
          <Empty className="py-16">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Search />
              </EmptyMedia>
              <EmptyTitle>
                {search || activeTags.length > 0
                  ? `No results for ${describeFilter(search, activeTags)}`
                  : filtered
                    ? "Nothing here matches"
                    : "Nothing here"}
              </EmptyTitle>
              <EmptyDescription>
                {filtered
                  ? "Nothing matches."
                  : "Import a pack or a backup to fill your library."}
              </EmptyDescription>
            </EmptyHeader>
            {!filtered && emptyExtra && <EmptyContent>{emptyExtra}</EmptyContent>}
            {/* An empty result the user cannot leave is a dead end: the way out goes with it. */}
            {filtered && (
              <EmptyContent>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    onSearch("");
                    for (const tag of activeTags) onClearTag(tag);
                    onClearFilters();
                  }}
                >
                  Clear filters
                </Button>
              </EmptyContent>
            )}
          </Empty>
        ) : (
          <ul
            ref={listRef}
            tabIndex={0}
            role="listbox"
            data-main-list
            aria-label="Library"
            aria-activedescendant={selectedId ? `asset-${selectedId}` : undefined}
            onKeyDown={onKeyDown}
            style={{ height: virtual.getTotalSize() }}
            // No ring anywhere: a ring around this element lands off-screen — it is as tall as
            // the whole virtual run — and the selected row's fill is the cue.
            className="relative p-1.5 outline-none"
          >
            {virtual.getVirtualItems().map((item) => {
              const asset = assets[item.index];
              if (!asset) return null;
              return (
                <Row
                  key={item.key}
                  ref={virtual.measureElement}
                  index={item.index}
                  offset={item.start}
                  asset={asset}
                  selected={asset.id === selectedId}
                  load={infoOf(loadInfo, asset.id)}
                  uses={useCounts ? (useCounts[asset.id] ?? 0) : undefined}
                  matched={matchNote(asset, search, songs)}
                  onSelect={() => {
                    // Focus belongs to the list, not the row: one focus ring, and the arrows
                    // keep working after a click.
                    listRef.current?.focus();
                    onSelect(asset);
                  }}
                />
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

function Row({
  ref,
  index,
  offset,
  asset,
  selected,
  load,
  uses,
  matched,
  onSelect,
}: {
  /** The virtualizer measures each row, so rows may be any height. */
  ref: (element: HTMLElement | null) => void;
  index: number;
  offset: number;
  asset: Asset;
  selected: boolean;
  load: LoadInfo;
  /** Scenes playing this tone; set on tone rows in the explorer. */
  uses?: number;
  /** Why the row matched the search when its name did not. */
  matched: string;
  onSelect: () => void;
}) {
  // A scene says what it plays and whether it will; a tone says what it runs on and, in the
  // explorer, how many scenes play it. The rest is a click away in the detail pane.
  const summary =
    matched ||
    (asset.detail.kind === "scene"
      ? zoneSummary(asset)
      : toneSummary(asset));
  // A tone says which expansion it lives in even when that plays; a scene only when it blocks.
  const needs =
    load.state !== "plays"
      ? blockingLabel(load)
      : asset.detail.kind === "tone"
        ? (load.codes[0]?.code ?? "")
        : "";
  const mark = LOAD_MARK[load.state];

  return (
    <li
      ref={ref}
      id={`asset-${asset.id}`}
      data-index={index}
      role="option"
      aria-selected={selected}
      className="absolute top-0 left-0 w-full px-1.5"
      style={{ transform: `translateY(${offset}px)` }}
    >
      <button
        type="button"
        onClick={onSelect}
        tabIndex={-1}
        className={cn(
          // A row carries no kind mark of its own: the list is one kind at a time, and the
          // sidebar already says which. Selection is a background, nothing more.
          "flex w-full items-start gap-2 rounded-md px-2 py-1 text-left transition-colors outline-none",
          selected ? "bg-accent" : "hover:bg-accent/50",
          asset.archived_at && "opacity-50",
        )}
      >
        {mark && (
          <span
            role="img"
            aria-label={mark.label}
            title={mark.label}
            className={cn("mt-px shrink-0 text-sm leading-5", mark.className)}
          >
            {mark.mark}
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-sm font-medium text-foreground">
              {asset.fantom_name}
            </span>
            {asset.tags.map((tag) => (
              <Badge key={tag} variant="secondary" className="shrink-0 text-[10px]">
                {tag}
              </Badge>
            ))}
            {uses !== undefined && (
              <span
                className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums"
                title={`Played by ${plural(uses, "scene")}`}
              >
                {uses === 0 ? "unused" : `used in ${uses}`}
              </span>
            )}
          </span>
          {(summary || needs) && (
            <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
              <span className="truncate">{summary}</span>
              {needs && <span className="ml-auto shrink-0 font-mono text-[10px]">{needs}</span>}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

/** Nothing selected yet — the detail pane's resting state. */
export function NoSelection() {
  return (
    <Empty className="h-full">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Disc3 />
        </EmptyMedia>
        <EmptyTitle>Nothing selected</EmptyTitle>
        <EmptyDescription>
          Pick a scene or a tone to see its zones, where it came from, and what it needs.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}
