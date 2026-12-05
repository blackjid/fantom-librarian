import { useState } from "react";
import {
  Archive,
  Boxes,
  ChevronRight,
  Database,
  Disc3,
  FileMusic,
  Import,
  Music4,
  Package,
  Piano,
  Tag as TagIcon,
  TriangleAlert,
  Waves,
} from "lucide-react";
import type { Facets, LoadState, Origin, Role, Source, Tag, UsedBy } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { fileLabel } from "@/lib/format";

/** Roles get an icon apiece, because "a backup" and "a scene export" behave nothing alike. */
const ROLE_ICON: Record<Role, React.ComponentType<{ className?: string }>> = {
  backup: Database,
  "scene-bank": FileMusic,
  "tone-bank": Package,
  "sample-bank": Waves,
  unknown: FileMusic,
};

/**
 * The places the main window can be. Scenes are the library; the tone explorer is a workbench
 * with its own filters, reached from a zone or from here.
 */
export type View = "library" | "explorer" | "songs" | "expansions";

/**
 * Which imported material a library or explorer view is limited to. The files are one flat list —
 * a source is the pack they arrived in, not a folder to open.
 */
export type Scope =
  | { by: "all" }
  | { by: "source"; id: number }
  | { by: "file"; id: number; sourceId: number };

/** How many rows sit at each load mark, for the Will load chips. */
export type LoadCounts = { plays: number; loadable: number; missing: number };

const WILL_LOAD: { value: LoadState; mark: string; label: string }[] = [
  { value: "plays", mark: "●", label: "Plays" },
  { value: "loadable", mark: "◐", label: "Owned, not loaded" },
  { value: "missing", mark: "○", label: "Not owned" },
];

export function Sidebar({
  width,
  view,
  onView,
  scope,
  onScope,
  sceneCount,
  toneCount,
  songCount,
  expansionsToLoad,
  sources,
  tags,
  activeTags,
  onToggleTag,
  facets,
  type,
  bank,
  origin,
  usedBy,
  willLoad,
  loadCounts,
  needsCode,
  onNeedsCode,
  onType,
  onBank,
  onOrigin,
  onUsedBy,
  onWillLoad,
  onImport,
}: {
  /** Dragged by the shell, which owns the bounds. */
  width: number;
  view: View;
  onView: (view: View) => void;
  scope: Scope;
  onScope: (scope: Scope) => void;
  sceneCount: number;
  toneCount: number;
  songCount: number;
  /** Expansions the player owns and has not loaded: the ones a scene may be waiting on. */
  expansionsToLoad: number;
  sources: Source[];
  tags: Tag[];
  activeTags: string[];
  onToggleTag: (tag: string) => void;
  /** What this view, in this scope, can be narrowed by — with what each value would leave. */
  facets: Facets;
  type: string | null;
  bank: string | null;
  origin: Origin | null;
  usedBy: UsedBy;
  willLoad: LoadState | null;
  loadCounts: LoadCounts;
  /** An expansion the list is limited to needing, from a link in the inventory. */
  needsCode: string | null;
  onNeedsCode: (code: string | null) => void;
  onType: (type: string) => void;
  onBank: (bank: string) => void;
  onOrigin: (origin: Origin) => void;
  onUsedBy: (usedBy: UsedBy) => void;
  onWillLoad: (state: LoadState | null) => void;
  onImport: () => void;
}) {
  // Every imported file, in one run, each still knowing the pack it came from.
  const files = sources.flatMap((source) => source.files.map((file) => ({ file, source })));
  // Songs and the expansion inventory take over the main panel, so there is nothing to filter.
  const browsing = view === "library" || view === "explorer";

  return (
    <div
      style={{ width }}
      className="flex h-full shrink-0 flex-col text-sidebar-foreground"
    >
      <div className="scroll-region flex-1">
        <nav className="flex flex-col gap-5 p-3 pt-4">
          <div className="flex flex-col gap-0.5">
            <Row
              icon={Disc3}
              iconClassName="text-scene"
              label="Scenes"
              count={sceneCount}
              active={view === "library"}
              onClick={() => onView("library")}
            />
            <Row
              icon={Piano}
              iconClassName="text-tone"
              label="Tone explorer"
              count={toneCount}
              active={view === "explorer"}
              onClick={() => onView("explorer")}
            />
            <Row
              icon={Music4}
              label="Songs"
              count={songCount}
              active={view === "songs"}
              onClick={() => onView("songs")}
            />
            <Row
              icon={Boxes}
              label="Expansions"
              count={expansionsToLoad}
              countMark={expansionsToLoad > 0 ? "◐" : undefined}
              active={view === "expansions"}
              onClick={() => onView("expansions")}
            />
          </div>

          {browsing && (
            <Section title="Will load">
              <div className="flex flex-wrap gap-1 px-1">
                <Chip label="Any" active={willLoad === null} onClick={() => onWillLoad(null)} />
                {WILL_LOAD.map(({ value, mark, label }) => (
                  <Chip
                    key={value}
                    label={`${mark} ${label}`}
                    count={loadCounts[value]}
                    active={willLoad === value}
                    onClick={() => onWillLoad(value)}
                  />
                ))}
                {needsCode && (
                  <Chip
                    label={`Needs ${needsCode}`}
                    active
                    onClick={() => onNeedsCode(null)}
                  />
                )}
              </div>
            </Section>
          )}

          {view === "explorer" && facets.origins.length > 1 && (
            <Section title="Comes from">
              <div className="flex flex-wrap gap-1 px-1">
                {facets.origins.map((facet) => (
                  <Chip
                    key={facet.value}
                    label={facet.value === "factory" ? "The instrument" : "My files"}
                    count={facet.count}
                    active={origin === facet.value}
                    onClick={() => onOrigin(facet.value as Origin)}
                  />
                ))}
              </div>
            </Section>
          )}

          {view === "explorer" && (
            <Section title="Used by">
              <div className="flex flex-wrap gap-1 px-1">
                {(
                  [
                    ["any", "Any"],
                    ["unused", "No scene"],
                    ["used", "1+ scenes"],
                  ] as const
                ).map(([value, label]) => (
                  <Chip
                    key={value}
                    label={label}
                    active={usedBy === value}
                    onClick={() => onUsedBy(value)}
                  />
                ))}
              </div>
            </Section>
          )}

          {browsing && facets.engines.length > 0 && (
            <Section title="Type" collapsible>
              {facets.engines.map((facet) => {
                const open = facet.value === type;
                return (
                  <div key={facet.value} className="flex flex-col gap-0.5">
                    <FacetRow
                      label={facet.value}
                      count={facet.count}
                      // The open type reads as chosen only until one of its banks is.
                      active={open && bank === null}
                      expanded={open}
                      onClick={() => onType(facet.value)}
                    />
                    {/* The backend narrows the bank facet to the chosen type already. */}
                    {open &&
                      facets.models.map((model) => (
                        <FacetRow
                          key={model.value}
                          label={model.value.slice(facet.value.length + 1)}
                          title={model.value}
                          count={model.count}
                          active={bank === model.value}
                          indent
                          onClick={() => onBank(model.value)}
                        />
                      ))}
                  </div>
                );
              })}
            </Section>
          )}

          <Section title="Sources" collapsible>
            {files.length === 0 ? (
              <p className="px-2 py-1 text-xs text-muted-foreground">Nothing imported yet.</p>
            ) : (
              files.map(({ file, source }) => {
                const active = browsing && scope.by === "file" && scope.id === file.id;
                return (
                <Row
                  key={file.id}
                  icon={fileIcon(file.status, file.role, Boolean(source.archived_at))}
                  iconClassName={file.status === "invalid" ? "text-destructive" : undefined}
                  // Five packs can each hold a `FANTOM.SVD`; the pack names them apart. A pack with
                  // several files adds the file. No count: a file holds scenes and tones, and the
                  // view shows one kind.
                  label={
                    source.files.length > 1
                      ? `${source.name} · ${fileLabel(file.file_name)}`
                      : source.name
                  }
                  title={`${source.name} — ${file.file_name}`}
                  active={active}
                  dim={Boolean(source.archived_at)}
                  onClick={() =>
                    onScope(
                      active ? { by: "all" } : { by: "file", id: file.id, sourceId: source.id },
                    )
                  }
                />
                );
              })
            )}
          </Section>

          {browsing && tags.length > 0 && (
            <Section title="Tags">
              <div className="flex flex-wrap gap-1 px-1">
                {tags.map((tag) => (
                  <Chip
                    key={tag.name}
                    icon={TagIcon}
                    label={tag.name}
                    count={tag.count}
                    active={activeTags.includes(tag.name)}
                    onClick={() => onToggleTag(tag.name)}
                  />
                ))}
              </div>
            </Section>
          )}
        </nav>
      </div>

      <div className="p-3">
        <Button className="w-full" onClick={onImport}>
          <Import data-icon="inline-start" />
          Import
        </Button>
      </div>
    </div>
  );
}

function Section({
  title,
  collapsible,
  children,
}: {
  title: string;
  /** A long run of files is worth folding away; a wrap of tag chips is not. */
  collapsible?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const heading = "px-2 text-[11px] font-medium tracking-wider text-muted-foreground uppercase";

  if (!collapsible) {
    return (
      <div className="flex flex-col gap-1">
        <h2 className={heading}>{title}</h2>
        {children}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <h2>
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          aria-expanded={open}
          className={cn(heading, "flex w-full items-center gap-1 py-0.5 hover:text-foreground")}
        >
          {title}
          <ChevronRight className={cn("size-3 transition-transform", open && "rotate-90")} />
        </button>
      </h2>
      {open && children}
    </div>
  );
}

/**
 * Type and bank are one long list apiece, and a wrap of pills makes their values hard to scan and
 * their counts impossible to compare. A row each, counts in a column, reads like the instrument's
 * own bank lists. A type opens in place onto its banks, indented under it.
 */
function FacetRow({
  label,
  title,
  count,
  active,
  expanded,
  indent,
  onClick,
}: {
  label: string;
  /** What hovering says, where the label is a shortening of the value it filters by. */
  title?: string;
  count: number;
  active: boolean;
  /** Set on a type row: whether its banks are showing. A bank row leaves it unset. */
  expanded?: boolean;
  indent?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title ?? label}
      aria-pressed={active}
      aria-expanded={expanded}
      className={cn(
        "flex w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-1 text-sm transition-colors",
        indent && "pl-7",
        active
          ? "bg-sidebar-accent text-sidebar-accent-foreground"
          : expanded
            ? "text-foreground hover:bg-sidebar-accent/60"
            : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground",
      )}
    >
      {expanded !== undefined && (
        <ChevronRight
          className={cn("size-3 shrink-0 transition-transform", expanded && "rotate-90")}
        />
      )}
      <span className="truncate">{label}</span>
      <span className="ml-auto shrink-0 text-xs tabular-nums">{count}</span>
    </button>
  );
}

/** One value of a facet: press it to narrow by it, press it again to let it go. */
function Chip({
  icon: Icon,
  label,
  count,
  active,
  onClick,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  label: string;
  count?: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "inline-flex min-h-6 items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors",
        active
          ? "border-transparent bg-primary text-primary-foreground"
          : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
      )}
    >
      {Icon && <Icon className="size-3" />}
      {label}
      {count !== undefined && <span className="tabular-nums">{count}</span>}
    </button>
  );
}

function Row({
  icon: Icon,
  iconClassName,
  label,
  count,
  countMark,
  active,
  onClick,
  dim,
  title,
}: {
  icon: React.ComponentType<{ className?: string }>;
  /** Scenes and tones carry their hue here too, so the nav matches the rows it leads to. */
  iconClassName?: string;
  label: string;
  /** What hovering says, when the label is a shortening of something longer. */
  title?: string;
  count?: number;
  /** A mark after the count, where the count means something specific. */
  countMark?: string;
  active: boolean;
  onClick: () => void;
  dim?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title ?? label}
      aria-current={active ? "true" : undefined}
      className={cn(
        // Selection is the fill alone, as in the asset list.
        "flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors",
        active
          ? "bg-sidebar-accent text-sidebar-accent-foreground"
          : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground",
        dim && "opacity-50",
      )}
    >
      <Icon className={cn("size-4 shrink-0", iconClassName)} />
      <span className="truncate">{label}</span>
      <span className="ml-auto shrink-0 text-xs tabular-nums">
        {count}
        {countMark && ` ${countMark}`}
      </span>
    </button>
  );
}

function fileIcon(status: string, role: Role, archived: boolean) {
  if (status === "invalid") return TriangleAlert;
  if (archived) return Archive;
  return ROLE_ICON[role] ?? FileMusic;
}
