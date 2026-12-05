import { useRef, useState } from "react";
import type { Asset, SceneDetail, ZoneDetail, ZoneLink, ZoneState } from "@/lib/api";
import { TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { ColHeader } from "@/components/ColHeader";
import { note, plural } from "@/lib/format";

/** How each zone state reads. */
export const ZONE_STATE: Record<ZoneState, { label: string; hint: string; className: string }> = {
  on: { label: "on", hint: "Switched on and sounding.", className: "text-muted-foreground" },
  muted: { label: "muted", hint: "Switched on but muted.", className: "text-muted-foreground" },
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
        <ColHeader title="Zones" />
        <p className="px-3 py-2 text-xs text-muted-foreground">Select a scene to see its zones.</p>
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
      <ColHeader title="Zones" meta={zones.length} />
      <div className="flex flex-col gap-0.5 border-b px-3 py-2">
        <h3 className="truncate text-[15px] leading-5 font-medium" title={scene.fantom_name} data-selectable>
          {scene.fantom_name}
        </h3>
        <p className="truncate font-mono text-[11px] text-muted-foreground" title={scene.memo}>
          {detail.bpm.toFixed(2)} BPM
          {scene.memo && ` · ${scene.memo}`}
        </p>
        {needs.length > 0 && (
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-warn">
            <TriangleAlert className="size-3 shrink-0" aria-hidden />
            <span className="truncate">Needs expansion: {needs.join(", ")}</span>
          </p>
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
          className="relative flex flex-col outline-none"
        >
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
            <li id="zone-fold" role="option" aria-selected={onFold} className="relative">
              <button
                type="button"
                tabIndex={-1}
                data-selected={onFold}
                onClick={() => {
                  setShowUnused(true);
                  setOnFold(false);
                  if (unused[0]) onZone(unused[0].number);
                }}
                className="sel-row flex h-8 w-full items-center px-3 text-left text-xs text-muted-foreground outline-none hover:text-foreground"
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

/** What each key-strip style means, one line under the rows. */
function Legend() {
  return (
    <p
      className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t px-3 py-1.5 font-mono text-[11px] text-muted-foreground"
      aria-label="Key strip styles"
    >
      {(["on", "muted", "grouped", "off"] as const).map((state) => (
        <span key={state} className="flex items-center gap-1.5">
          <span className="block w-8">
            <KeyStrip low={60} high={71} state={state} />
          </span>
          {{ on: "on", muted: "muted", grouped: "by group", off: "off" }[state]}
        </span>
      ))}
    </p>
  );
}

/**
 * The axis is the instrument's own keyboard, A0 to C8: 52 white keys of equal width. A note sits
 * where its key does; a zone beyond either end is clipped.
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
/** A key's left edge on the axis, in white-key widths. */
const left = (n: number) => whitesBelow(n) - (BLACK.has(n % 12) ? BLACK_WIDTH / 2 : 0);
const pct = (x: number) => `${(x / WHITES) * 100}%`;
const NOTES_ALL = Array.from({ length: HIGHEST - LOWEST + 1 }, (_, i) => LOWEST + i);

/** Rows share one grid: a number gutter, the key track, and the range text. */
const GUTTER = "w-5 shrink-0";
const RANGE = "w-[6.75rem] shrink-0";

/** The axis above the rows: a label at every C, and the keyboard as a dim reference. */
function KeyAxis() {
  const cs = Array.from({ length: 8 }, (_, i) => 24 + i * 12);
  return (
    <div className="sticky top-0 z-10 flex gap-2 border-b bg-panel px-3 pt-1 pb-1.5" aria-hidden>
      <span className={GUTTER} />
      <div className="min-w-0 flex-1">
        <div className="relative h-3.5 font-mono text-[10px] leading-[14px] text-muted-foreground">
          {cs.map((n) => (
            <span
              key={n}
              className="absolute top-0 h-full border-l border-border pl-0.5"
              style={{ left: pct(left(n)) }}
            >
              {note(n)}
            </span>
          ))}
        </div>
        <svg
          viewBox={`0 0 ${WHITES} 10`}
          preserveAspectRatio="none"
          shapeRendering="crispEdges"
          className="mt-0.5 block h-3 w-full"
        >
          {NOTES_ALL.filter((n) => !BLACK.has(n % 12)).map((n) => (
            <rect key={n} x={left(n) + 0.06} y={0} width={0.88} height={10} className="fill-foreground/12" />
          ))}
          {NOTES_ALL.filter((n) => BLACK.has(n % 12)).map((n) => (
            <rect key={n} x={left(n)} y={0} width={BLACK_WIDTH} height={6} className="fill-background" />
          ))}
        </svg>
      </div>
      <span className={RANGE} />
    </div>
  );
}

/** Key-strip colour by state: the data colour and how much of it is lit. */
const LIT: Record<ZoneState, { c: string; a: number }> = {
  on: { c: "var(--tone)", a: 100 },
  muted: { c: "var(--tone)", a: 42 },
  grouped: { c: "var(--tone)", a: 70 },
  off: { c: "var(--foreground)", a: 28 },
  unused: { c: "var(--foreground)", a: 16 },
};

/**
 * A mini keyboard across A0–C8: the keys inside the range are lit, the rest dim. A zone waiting
 * on a group lights every other key, so it reads as hatched.
 */
function KeyStrip({ low, high, state }: { low: number; high: number; state: ZoneState }) {
  const lit = LIT[state];
  const inside = (n: number) => n >= low && n <= high;
  return (
    <svg
      viewBox={`0 0 ${WHITES} 10`}
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
      className="keystrip block h-2.5 w-full"
      style={{ "--lit-c": lit.c, "--lit-a": `${lit.a}%` } as React.CSSProperties}
    >
      {NOTES_ALL.filter((n) => !BLACK.has(n % 12)).map((n) => {
        const on = inside(n) && (state !== "grouped" || whitesBelow(n) % 2 === 0);
        return (
          <rect
            key={n}
            x={left(n) + 0.06}
            y={0}
            width={0.88}
            height={10}
            style={{ fill: on ? "var(--lit-w)" : inside(n) ? "var(--w-mid)" : "var(--w-out)" }}
          />
        );
      })}
      {NOTES_ALL.filter((n) => BLACK.has(n % 12)).map((n) => (
        <rect
          key={n}
          x={left(n)}
          y={0}
          width={BLACK_WIDTH}
          height={6}
          style={{ fill: inside(n) ? "var(--b-in)" : "var(--b-out)" }}
        />
      ))}
    </svg>
  );
}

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
  const velocity =
    zone.velocity_low > 1 || zone.velocity_high < 127
      ? ` · v${zone.velocity_low}–${zone.velocity_high}`
      : "";
  const keys = `${note(low)} · ${note(high)}${velocity}`;
  const meta = [
    `${zone.engine} · ${zone.bank}`,
    groups.length > 0 ? groups.map((g) => `G${g}`).join("·") : null,
    zone.state !== "on" ? state.label : null,
  ]
    .filter(Boolean)
    .join(" · ");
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
        data-selected={selected}
        onClick={onSelect}
        title={state.hint}
        className={cn(
          "sel-row flex h-10 w-full flex-col justify-center gap-1 px-3 text-left outline-none",
          zone.state === "unused" && "text-muted-foreground",
        )}
      >
        <span className="flex items-center gap-2">
          <span className={cn(GUTTER, "font-mono text-[11px] text-muted-foreground sel-muted")}>{zone.number}</span>
          {unresolved ? (
            // The address is all the zone knows: no name, since none is certain.
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground sel-muted">
              {zoneAddress(zone)}
            </span>
          ) : (
            <span className="min-w-0 flex-1 truncate text-[13px] leading-4">
              {probable && <span className="text-muted-foreground sel-muted">≈ </span>}
              {zone.tone}
              {link?.archived && <span className="text-muted-foreground sel-muted"> · archived</span>}
            </span>
          )}
          <span className="max-w-[55%] shrink-0 truncate font-mono text-[11px] text-muted-foreground sel-muted">
            {meta}
          </span>
          {needs && (
            <TriangleAlert
              className="size-3 shrink-0 text-warn sel-warn"
              role="img"
              aria-label={`Needs ${zone.bank}`}
            />
          )}
        </span>
        <span className="flex items-center gap-2" role="img" aria-label={`Keys ${keys}`}>
          <span className={GUTTER} />
          <span className="min-w-0 flex-1">
            <KeyStrip low={low} high={high} state={zone.state} />
          </span>
          <span
            className={cn(
              RANGE,
              "text-right font-mono text-[10px] leading-none whitespace-nowrap text-muted-foreground sel-muted",
            )}
          >
            {keys}
          </span>
        </span>
      </button>
    </li>
  );
}
