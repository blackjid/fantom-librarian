import { sceneAccent } from "@/lib/accent";
import { useEffect, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Search, TriangleAlert } from "lucide-react";
import type { AssetRow, LoadState, Song } from "@/lib/api";
import { neededCodes } from "@/components/ZoneColumn";
import { matchNote } from "@/lib/needs";
import { categoryName } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ColHeader } from "@/components/ColHeader";
import { Spinner } from "@/components/ui/spinner";

/** Scene and tone rows are one fixed height, so the rhythm is even. */
const ROW = 40;

/** The load mark on a scene row: plays, needs an owned expansion loaded, or needs one not owned. */
export const LOAD_MARK: Record<LoadState, { mark: string; label: string; className: string }> = {
  plays: { mark: "●", label: "Plays", className: "text-emerald-500" },
  loadable: {
    mark: "◐",
    label: "Needs an owned expansion loaded",
    className: "text-warn",
  },
  missing: {
    mark: "○",
    label: "Needs an expansion you do not own",
    className: "text-destructive",
  },
};

/** The first two tones a scene's zones play, as the zones name them. */
export function zoneSummary(asset: AssetRow): string {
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
export function toneSummary(asset: AssetRow): string {
  if (asset.detail.kind !== "tone") return "";
  // One shape for both: engine, then the bank or pack, then the category. Slots are for the preview.
  const where = asset.origin === "factory" ? asset.detail.bank : asset.sources[0]?.source_name;
  const category = asset.detail.category ? categoryName(asset.detail.category) : null;
  return [asset.detail.engine, where, category].filter(Boolean).join(" · ");
}


/**
 * A searchable, virtualized list of one kind of asset: the scenes column, and the tone picker.
 * The caller owns focus, through the two refs, and the selection.
 */
export function AssetList({
  assets,
  loading,
  selectedId,
  onSelect,
  onEnter,
  openOnClick,
  search,
  onSearch,
  onEscape,
  title,
  total,
  narrowed,
  onClearFilters,
  searchRef,
  listRef,
  searchPlaceholder = "Search names and notes…",
  label,
  empty,
  banner,
  songs = [],
  currentId,
  keepB,
  summarize,
}: {
  assets: AssetRow[];
  loading: boolean;
  selectedId: number | null;
  onSelect: (asset: AssetRow) => void;
  /** Enter or → on a row, which is also a click when `openOnClick` is set. */
  onEnter?: (asset: AssetRow) => void;
  openOnClick?: boolean;
  search: string;
  onSearch: (value: string) => void;
  /** Escape in the search field, after it has cleared the text. */
  onEscape?: () => void;
  title: string;
  /** The count the shown one is read against. */
  total?: number;
  /** Something besides the search is narrowing the list. */
  narrowed?: boolean;
  onClearFilters?: () => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
  listRef: React.RefObject<HTMLUListElement | null>;
  searchPlaceholder?: string;
  /** Names the list for assistive technology. */
  label: string;
  /** Replaces the empty state's words when a narrowing explains it. */
  empty?: { title: string; description?: string };
  /** Under the search field: a source menu, or the picker's chips. */
  banner?: React.ReactNode;
  /** Songs, so a row that matched through one can say so. */
  songs?: Song[];
  /** A row to mark as the one in play. */
  currentId?: number | null;
  /** B is a shortcut here (browse similar tones), so it does not start a search. */
  keepB?: boolean;
  /** Replaces a row's second line, for a caller whose filters already say part of it. */
  summarize?: (asset: AssetRow) => string;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const filtered = Boolean(search) || Boolean(narrowed);
  /** Set while the arrows walk the list, so the row stays at the edge instead of jumping to the middle. */
  const stepping = useRef(false);

  // A whole backup is a couple of thousand sounds. Only the visible slice is in the DOM, which is
  // what keeps this list scrolling at the same speed however big the library gets.
  const virtual = useVirtualizer({
    count: assets.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW,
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
      const current = assets[index];
      if (current && onEnter) {
        event.preventDefault();
        onEnter(current);
      }
      return;
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = assets.length - 1;
    } else {
      // A printable key starts a search: the field takes it as typed.
      const reserved = keepB && (event.key === "b" || event.key === "B");
      if (event.key.length === 1 && !reserved && !event.metaKey && !event.ctrlKey && !event.altKey) {
        searchRef.current?.focus();
      }
      return;
    }

    event.preventDefault();
    stepping.current = true;
    const target = assets[Math.min(Math.max(next, 0), assets.length - 1)];
    if (target) onSelect(target);
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ColHeader
        title={title}
        meta={
          <>
            {loading && assets.length > 0 && <Spinner className="mr-2 inline size-3 align-[-2px]" />}
            {total !== undefined && (assets.length === total ? total : `${assets.length} of ${total}`)}
          </>
        }
      />
      <div className="flex flex-col gap-1.5 border-b px-3 py-2">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchRef}
            value={search}
            onChange={(e) => onSearch(e.target.value)}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="pl-7"
            onKeyDown={(e) => {
              // Down out of the search field lands on the list without a mouse.
              if (e.key === "ArrowDown") {
                e.preventDefault();
                listRef.current?.focus();
                if (!assets.some((a) => a.id === selectedId) && assets[0]) onSelect(assets[0]);
              }
              // Escape drops the search and hands focus on.
              if (e.key === "Escape") {
                onSearch("");
                onEscape?.();
              }
            }}
          />
        </div>

        {banner}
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
          <div aria-hidden>
            {Array.from({ length: 10 }).map((_, i) => (
              <div key={i} className="border-b border-border/60" style={{ height: ROW }} />
            ))}
          </div>
        ) : assets.length === 0 ? (
          <div className="flex flex-col items-start gap-2 px-3 py-4 text-xs text-muted-foreground">
            <p>
              {empty ? (
                <>
                  <span className="text-foreground">{empty.title}</span>
                  {empty.description && ` — ${empty.description}`}
                </>
              ) : search ? (
                <span className="text-foreground">Nothing matches “{search}”.</span>
              ) : filtered ? (
                <span className="text-foreground">Nothing matches.</span>
              ) : (
                <>
                  <span className="text-foreground">Nothing here</span> — Import a pack or a backup to fill your library.
                </>
              )}
            </p>
            {/* An empty result the user cannot leave is a dead end: the way out goes with it. */}
            {filtered && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  onSearch("");
                  onClearFilters?.();
                }}
              >
                {narrowed ? "Clear filters" : "Clear search"}
              </Button>
            )}
          </div>
        ) : (
          <ul
            ref={listRef}
            tabIndex={0}
            role="listbox"
            data-main-list
            aria-label={label}
            aria-activedescendant={selectedId ? `asset-${selectedId}` : undefined}
            onKeyDown={onKeyDown}
            style={{ height: virtual.getTotalSize() }}
            // No ring anywhere: a ring around this element lands off-screen — it is as tall as
            // the whole virtual run — and the selected row's fill is the cue.
            className="relative outline-none"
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
                  current={asset.id === currentId}
                  matched={matchNote(asset, search, songs)}
                  summarize={summarize}
                  onSelect={() => {
                    // Focus belongs to the list, not the row: one focus ring, and the arrows
                    // keep working after a click.
                    listRef.current?.focus();
                    onSelect(asset);
                    if (openOnClick) onEnter?.(asset);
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
  current,
  matched,
  summarize,
  onSelect,
}: {
  /** The virtualizer measures each row, so rows may be any height. */
  ref: (element: HTMLElement | null) => void;
  index: number;
  offset: number;
  asset: AssetRow;
  selected: boolean;
  current: boolean;
  /** Why the row matched the search when its name did not. */
  matched: string;
  summarize?: (asset: AssetRow) => string;
  onSelect: () => void;
}) {
  // A scene says what it plays; a tone says what it runs on. The rest is a column away.
  const codes = asset.detail.kind === "scene" ? neededCodes(asset.detail) : [];
  const needs = codes.length > 1 ? `${codes[0]} +${codes.length - 1}` : (codes[0] ?? "");
  const swatch = asset.detail.kind === "scene" ? sceneAccent(asset.detail.color) : null;
  const summary =
    matched || (summarize ? summarize(asset) : asset.detail.kind === "scene" ? zoneSummary(asset) : toneSummary(asset));

  return (
    <li
      ref={ref}
      id={`asset-${asset.id}`}
      data-index={index}
      role="option"
      aria-selected={selected}
      className="absolute top-0 left-0 w-full px-1.5"
      style={{ transform: `translateY(${offset}px)`, height: ROW }}
    >
      <button
        type="button"
        onClick={onSelect}
        tabIndex={-1}
        data-selected={selected}
        className={cn(
          "sel-row flex w-full flex-col justify-center px-3 text-left outline-none",
          asset.archived_at && "opacity-50",
        )}
        style={{ height: ROW }}
      >
        <span className="flex items-center gap-2">
          {swatch && (
            <span className="sel-swatch size-2.5 shrink-0 rounded-[3px]" style={{ background: swatch }} aria-hidden />
          )}
          <span className="truncate text-[13px] leading-4">{asset.fantom_name}</span>
          {current && (
            <span className="ml-auto shrink-0 font-mono text-[11px] text-muted-foreground sel-muted">current</span>
          )}
          {needs && (
            <span
              className="ml-auto flex shrink-0 items-center gap-1 font-mono text-[11px] text-warn sel-warn"
              title={`Needs expansion: ${needs}`}
            >
              <TriangleAlert className="size-3" aria-hidden />
              {needs}
            </span>
          )}
        </span>
        <span className="truncate text-[11px] leading-4 text-muted-foreground sel-muted">{summary || "—"}</span>
      </button>
    </li>
  );
}
