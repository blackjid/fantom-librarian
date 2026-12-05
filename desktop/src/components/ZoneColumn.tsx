import { useRef, useState } from "react";
import type { Asset, SceneDetail, ZoneDetail, ZoneLink, ZoneState } from "@/lib/api";
import { cn } from "@/lib/utils";
import { note, plural } from "@/lib/format";

/** How each zone state reads. */
export const ZONE_STATE: Record<ZoneState, { label: string; hint: string; className: string }> = {
  on: { label: "on", hint: "Switched on and sounding.", className: "text-muted-foreground" },
  muted: { label: "muted", hint: "Switched on but muted.", className: "text-scene/70" },
  grouped: {
    label: "by group",
    hint: "Switched off now, but a keyboard group switches it on.",
    className: "text-muted-foreground",
  },
  off: {
    label: "off",
    hint: "Set up and then switched off — silent, but still part of the scene.",
    className: "text-muted-foreground/70",
  },
  unused: {
    label: "unused",
    hint: "Never configured: still exactly as the factory left it.",
    className: "text-muted-foreground/70",
  },
};

/** The zone a scene opens on: the first one that was ever set up. */
export function firstUsedZone(scene: Asset): number | null {
  if (scene.detail.kind !== "scene") return null;
  return scene.detail.zones.find((zone) => zone.state !== "unused")?.number ?? null;
}

/** The expansions a scene points at and does not carry, as the codes banks are named by. */
export function neededCodes(detail: SceneDetail): string[] {
  // A reference reads `SN-AP EXSN01 PC 001 "Recording Grand"`: engine, bank, then the address.
  const banks = detail.external_refs.map((ref) => ref.split(" ")[1] ?? ref);
  const waves = detail.requirements.wave_expansions.map((e) => e.product ?? `group id ${e.id}`);
  return [...new Set([...banks, ...waves])];
}

/** The address a zone holds, for a tone the library cannot name. */
export function zoneAddress(zone: ZoneDetail): string {
  return `${zone.msb}/${zone.lsb}/${zone.pc}`;
}

/**
 * The scene's zones, one compact row each. Unused zones still print the factory default, so they
 * fold into one row that says how many. Arrows walk the rows; → or Enter goes on to the tone.
 */
export function ZoneColumn({
  scene,
  zone,
  onZone,
  links,
  listRef,
  onForward,
  onBack,
  onBrowse,
}: {
  scene: Asset | null;
  zone: number | null;
  onZone: (zone: number) => void;
  links: Record<number, ZoneLink>;
  listRef: React.RefObject<HTMLUListElement | null>;
  onForward: () => void;
  onBack: () => void;
  onBrowse: () => void;
}) {
  if (!scene || scene.detail.kind !== "scene") {
    return (
      <>
        <Header title="Zones" />
        <p className="px-4 py-2 text-sm text-muted-foreground">Select a scene to see its zones.</p>
      </>
    );
  }
  // Keyed by scene, so a folded row stays folded when the scene changes.
  return (
    <Zones
      key={scene.id}
      scene={scene}
      detail={scene.detail}
      zone={zone}
      onZone={onZone}
      links={links}
      listRef={listRef}
      onForward={onForward}
      onBack={onBack}
      onBrowse={onBrowse}
    />
  );
}

function Header({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 p-3">
      <h2 className="truncate text-sm font-medium">
        {title}
        {children}
      </h2>
    </div>
  );
}

function Zones({
  scene,
  detail,
  zone,
  onZone,
  links,
  listRef,
  onForward,
  onBack,
  onBrowse,
}: {
  scene: Asset;
  detail: SceneDetail;
  zone: number | null;
  onZone: (zone: number) => void;
  links: Record<number, ZoneLink>;
  listRef: React.RefObject<HTMLUListElement | null>;
  onForward: () => void;
  onBack: () => void;
  onBrowse: () => void;
}) {
  const unused = detail.zones.filter((z) => z.state === "unused");
  const [showUnused, setShowUnused] = useState(false);
  /** The folded row is a stop of its own, below the last zone. */
  const [onFold, setOnFold] = useState(false);
  const fold = unused.length >= 2 && !showUnused;
  const zones = fold ? detail.zones.filter((z) => z.state !== "unused") : detail.zones;
  const needs = neededCodes(detail);
  const rows = useRef<HTMLUListElement | null>(null);

  function keep(next: number) {
    onZone(next);
    // The row stays in view as the arrows walk past the edge.
    rows.current?.querySelector(`#zone-${next}`)?.scrollIntoView({ block: "nearest" });
  }

  function onKeyDown(event: React.KeyboardEvent) {
    const at = zones.findIndex((z) => z.number === zone);
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (at < zones.length - 1) keep(zones[at + 1]!.number);
        else if (fold) setOnFold(true);
        break;
      case "ArrowUp":
        event.preventDefault();
        if (onFold) setOnFold(false);
        else if (at > 0) keep(zones[at - 1]!.number);
        break;
      case "Home":
        event.preventDefault();
        setOnFold(false);
        if (zones[0]) keep(zones[0].number);
        break;
      case "End":
        event.preventDefault();
        if (zones.length > 0) keep(zones[zones.length - 1]!.number);
        break;
      case "Enter":
      case "ArrowRight":
        event.preventDefault();
        if (onFold) {
          setShowUnused(true);
          setOnFold(false);
          if (unused[0]) onZone(unused[0].number);
        } else if (zone !== null) onForward();
        break;
      case "ArrowLeft":
      case "Escape":
        event.preventDefault();
        onBack();
        break;
      case "b":
      case "B":
        if (!event.metaKey && !event.ctrlKey && !event.altKey && zone !== null) {
          event.preventDefault();
          onBrowse();
        }
        break;
    }
  }

  return (
    <>
      <div className="flex flex-col gap-0.5 p-3">
        <h2 className="truncate text-sm font-medium" title={scene.fantom_name}>
          {scene.fantom_name}
          <span className="font-normal text-muted-foreground"> · zones</span>
        </h2>
        <p className="truncate text-xs text-muted-foreground" title={scene.memo}>
          {detail.bpm.toFixed(2)} BPM
          {scene.memo && ` · ${scene.memo}`}
        </p>
        {needs.length > 0 && (
          <p className="mt-1 text-xs text-warn">⚠ Needs expansion: {needs.join(", ")}</p>
        )}
      </div>

      <div className="scroll-region min-h-0 flex-1">
        <KeyAxis />
        <ul
          ref={(el) => {
            rows.current = el;
            listRef.current = el;
          }}
          tabIndex={0}
          role="listbox"
          data-main-list
          aria-label="Zones"
          aria-activedescendant={onFold ? "zone-fold" : zone !== null ? `zone-${zone}` : undefined}
          onKeyDown={onKeyDown}
          className="relative flex flex-col px-4 pt-1 pb-2 outline-none"
        >
          <Octaves />
          {zones.map((z) => (
            <ZoneRow
              key={z.number}
              zone={z}
              link={links[z.number]}
              selected={z.number === zone && !onFold}
              needs={needs.includes(z.bank)}
              groups={detail.groups.filter((g) => g.zones.includes(z.number)).map((g) => g.number)}
              onSelect={() => {
                setOnFold(false);
                listRef.current?.focus();
                onZone(z.number);
              }}
            />
          ))}
          {fold && (
            <li
              id="zone-fold"
              role="option"
              aria-selected={onFold}
              className="relative"
            >
              <button
                type="button"
                tabIndex={-1}
                onClick={() => {
                  setShowUnused(true);
                  setOnFold(false);
                  if (unused[0]) onZone(unused[0].number);
                }}
                className={cn(
                  "-mx-2 w-[calc(100%+1rem)] rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:text-foreground",
                  onFold && "bg-accent/60 text-foreground",
                )}
              >
                {plural(unused.length, "unused zone")}
              </button>
            </li>
          )}
        </ul>
      </div>
      <Legend />
    </>
  );
}

/** What each bar style means, one calm line under the rows. */
function Legend() {
  const swatch = "inline-block h-2 w-4 shrink-0 rounded-[2px] align-middle";
  return (
    <p
      className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t px-4 py-2 text-[11px] text-muted-foreground"
      aria-label="Bar styles"
    >
      {(["on", "muted", "grouped", "off"] as const).map((state) => (
        <span key={state} className="flex items-center gap-1.5">
          <span className={cn(swatch, BAR[state])} aria-hidden />
          {{ on: "on", muted: "muted", grouped: "by group", off: "off" }[state]}
        </span>
      ))}
    </p>
  );
}

/**
 * The axis is the instrument's own keyboard, A0 to C8: 52 white keys of equal width. A note sits
 * where its key does, so a bar's ends land on real keys; anything beyond is clipped.
 */
const LOWEST = 21;
const HIGHEST = 108;
const WHITES = 52;
/** The notes that sit between two white keys. */
const BLACK = new Set([1, 3, 6, 8, 10]);
const BLACK_WIDTH = 0.6;
/** How many white keys lie below a note, counting from A0. */
const whitesBelow = (n: number) => {
  let count = 0;
  for (let k = LOWEST; k < n; k++) if (!BLACK.has(k % 12)) count++;
  return count;
};
/** A key's left and right edges on the axis, in white-key widths. */
const left = (n: number) => whitesBelow(n) - (BLACK.has(n % 12) ? BLACK_WIDTH / 2 : 0);
const right = (n: number) => whitesBelow(n) + (BLACK.has(n % 12) ? BLACK_WIDTH / 2 : 1);
const pct = (x: number) => `${(x / WHITES) * 100}%`;
const clamp = (n: number) => Math.min(Math.max(n, LOWEST), HIGHEST);

/** The axis above the rows: a label at every C, and the keyboard itself to read the notes by. */
function KeyAxis() {
  const cs = Array.from({ length: 8 }, (_, i) => 24 + i * 12);
  return (
    <div className="sticky top-0 z-10 bg-panel px-4 pt-1 pb-1.5" aria-hidden>
      <div className="relative h-4 text-[10px] leading-4 tabular-nums">
        {cs.map((n) => (
          <span
            key={n}
            className={cn(
              "absolute top-0 h-full pl-0.5",
              n === 108 ? "border-r pr-0.5" : "border-l",
              n === 60
                ? "border-foreground/50 font-medium text-foreground"
                : "border-border text-muted-foreground",
            )}
            style={n === 108 ? { right: 0 } : { left: pct(left(n)) }}
          >
            {note(n)}
          </span>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${WHITES} 10`}
        preserveAspectRatio="none"
        className="block h-3 w-full overflow-hidden rounded-[2px]"
      >
        {Array.from({ length: HIGHEST - LOWEST + 1 }, (_, i) => LOWEST + i)
          .filter((n) => !BLACK.has(n % 12))
          .map((n) => (
            <rect
              key={n}
              x={left(n)}
              y={0}
              width={1}
              height={10}
              className="fill-panel-raised stroke-border dark:fill-foreground/60 dark:stroke-panel"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        {Array.from({ length: HIGHEST - LOWEST + 1 }, (_, i) => LOWEST + i)
          .filter((n) => BLACK.has(n % 12))
          .map((n) => (
            <rect key={n} x={left(n)} y={0} width={BLACK_WIDTH} height={6} className="fill-foreground/80 dark:fill-background" />
          ))}
      </svg>
    </div>
  );
}

/** An octave line at every C, and a stronger one at middle C, behind the bars. */
function Octaves() {
  return (
    <div className="pointer-events-none absolute inset-y-0 right-4 left-4" aria-hidden>
      {Array.from({ length: 8 }, (_, i) => 24 + i * 12).map((n) => (
        <div
          key={n}
          className={cn("absolute inset-y-0 w-px", n === 60 ? "bg-foreground/20" : "bg-border")}
          style={{ left: pct(left(n)) }}
        />
      ))}
    </div>
  );
}

/** A bar by state: solid sounds, outlined is muted, hatched waits on a group, dim is off. */
const BAR: Record<ZoneState, string> = {
  on: "bg-tone/75",
  muted: "bg-tone/20 ring-1 ring-tone/60 ring-inset",
  grouped:
    "bg-[repeating-linear-gradient(135deg,color-mix(in_oklab,var(--tone)_60%,transparent)_0_2px,transparent_2px_5px)] ring-1 ring-tone/50 ring-inset",
  off: "bg-muted-foreground/30",
  unused: "bg-muted-foreground/15",
};

function ZoneRow({
  zone,
  link,
  selected,
  needs,
  groups,
  onSelect,
}: {
  zone: ZoneDetail;
  link: ZoneLink | undefined;
  selected: boolean;
  needs: boolean;
  /** The keyboard groups that switch this zone on. */
  groups: number[];
  onSelect: () => void;
}) {
  const state = ZONE_STATE[zone.state];
  const unresolved = link && (link.confidence === "unresolved" || link.tone_id === null);
  const probable = link?.confidence === "probable";
  const low = Math.min(zone.key_low, zone.key_high);
  const high = Math.max(zone.key_low, zone.key_high);
  // The bar is drawn on the 88 keys; a zone reaching past either end is clipped, with a hint.
  const first = clamp(low);
  const last = clamp(high);
  const clipLow = low < LOWEST;
  const clipHigh = high > HIGHEST;
  const x0 = left(first);
  const x1 = right(last);
  const velocity =
    zone.velocity_low > 1 || zone.velocity_high < 127
      ? ` · v${zone.velocity_low}–${zone.velocity_high}`
      : "";
  const keys = `${note(low)}–${note(high)}${velocity}`;
  // Wide bars carry their range; narrow ones put it on the roomier side.
  const inside = x1 - x0 >= 26;
  const labelRight = (x0 + x1) / 2 < WHITES / 2;
  return (
    <li
      id={`zone-${zone.number}`}
      role="option"
      aria-selected={selected}
      aria-label={unresolved ? zoneAddress(zone) : zone.tone}
      className="relative"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={unresolved ? zoneAddress(zone) : zone.tone}
        onClick={onSelect}
        title={state.hint}
        className={cn(
          "-mx-2 flex w-[calc(100%+1rem)] flex-col gap-1 rounded-md px-2 py-1.5 text-left text-sm transition-colors outline-none",
          selected
            ? "bg-accent/70 shadow-[inset_2px_0_0_var(--muted-foreground)] group-data-[focused=true]/col:bg-accent group-data-[focused=true]/col:shadow-[inset_2px_0_0_var(--primary)]"
            : "hover:bg-accent/40",
          zone.state === "unused" && "text-muted-foreground",
        )}
      >
        <span className="flex items-baseline gap-2">
          <span className="w-4 shrink-0 text-xs text-muted-foreground tabular-nums">{zone.number}</span>
          <span className="flex min-w-0 items-baseline gap-1.5">
            {unresolved ? (
              // The address is all the zone knows: no name, since none is certain.
              <span className="truncate font-mono text-xs text-muted-foreground">{zoneAddress(zone)}</span>
            ) : (
              <span className={cn("truncate", selected ? "font-semibold" : "font-medium")}>
                {probable && <span className="font-normal text-muted-foreground">≈ </span>}
                {zone.tone}
              </span>
            )}
            {link?.archived && <span className="shrink-0 text-xs text-muted-foreground">archived</span>}
            {groups.length > 0 && (
              <span
                className="shrink-0 rounded-[3px] border px-1 text-[10px] leading-4 text-muted-foreground"
                title={`Keyboard group ${groups.join(", ")} switches this zone on`}
              >
                {groups.map((g) => `G${g}`).join(" ")}
              </span>
            )}
            {needs && (
              <span className="shrink-0 text-warn" role="img" aria-label={`Needs ${zone.bank}`} title={`Needs ${zone.bank}`}>
                ⚠
              </span>
            )}
          </span>
          <span className="ml-auto shrink-0 text-xs whitespace-nowrap text-muted-foreground">
            {zone.engine} · {zone.bank}
            {zone.state !== "on" && <span className={cn("ml-2", state.className)}>{state.label}</span>}
          </span>
        </span>
        <span className="relative block h-3" role="img" aria-label={`Keys ${keys}`}>
          <span
            className={cn(
              "absolute inset-y-0 flex min-w-[3px] items-center overflow-hidden rounded-[2px]",
              BAR[zone.state],
              selected && "outline-2 -outline-offset-1 outline-foreground/60",
            )}
            style={{ left: pct(x0), width: pct(x1 - x0) }}
          >
            {clipLow && <span className="absolute left-0.5 text-[9px] leading-none" aria-hidden>←</span>}
            {clipHigh && <span className="absolute right-0.5 text-[9px] leading-none" aria-hidden>→</span>}
            {inside && (
              <span className="mx-auto rounded-[2px] bg-background/80 px-1 py-0.5 font-mono text-[10px] leading-none whitespace-nowrap text-foreground">
                {keys}
              </span>
            )}
          </span>
          {!inside && (
            <span
              className="absolute top-1/2 -translate-y-1/2 font-mono text-[10px] leading-none whitespace-nowrap text-muted-foreground"
              style={
                labelRight ? { left: `calc(${pct(x1)} + 4px)` } : { right: `calc(${pct(WHITES - x0)} + 4px)` }
              }
            >
              {keys}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}
