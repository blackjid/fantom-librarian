import { useEffect, useRef, useState } from "react";
import { api, onForgetLibrary, type Asset, type AssetRow, type SceneDetail, type SceneRowDetail, type ZoneDetail, type ZoneLink, type ZoneState } from "@/lib/api";
import { TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { ColHeader } from "@/components/ColHeader";
import { note, plural } from "@/lib/format";
import { engineAccent, sceneAccent } from "@/lib/accent";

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
export function firstUsedZone(scene: AssetRow): number | null {
  if (scene.detail.kind !== "scene") return null;
  return scene.detail.zones.find((zone) => zone.state !== "unused")?.number ?? null;
}

/** The expansions a scene points at and does not carry, as the codes banks are named by. */
export function neededCodes(detail: Pick<SceneRowDetail, "external_refs" | "requirements">): string[] {
  // A reference reads `SN-AP EXSN01 PC 001 "Recording Grand"`: engine, bank, then the address.
  const banks = detail.external_refs.map((ref) => ref.split(" ")[1] ?? ref);
  const waves = detail.requirements.wave_expansions.map((e) => e.product ?? `group id ${e.id}`);
  return [...new Set([...banks, ...waves])];
}

/** The wave expansions a tone's own samples come from, as product codes. */
export function toneWaveCodes(tone: Asset): string[] {
  return tone.detail.requirements.wave_expansions.map((e) => e.product ?? `group id ${e.id}`);
}

/** The scene's needed expansions that this zone is the reason for: its bank, or its tone's waves. */
export function zoneNeedCodes(bank: string, sceneNeeds: string[], waves: string[]): string[] {
  return [...new Set([...(sceneNeeds.includes(bank) ? [bank] : []), ...waves.filter((w) => sceneNeeds.includes(w))])];
}

/** A tone's wave codes never change while the library is open, so each is fetched once. */
const waveCache = new Map<number, string[]>();
onForgetLibrary(() => waveCache.clear());

/** How long a selection rests before what hangs off it is fetched, so holding a key asks nothing. */
export const SETTLE = 100;

/** Per zone, the wave expansions its linked tone needs; fills in as the tones load. */
function useWaveCodes(links: Record<number, ZoneLink>): Record<number, string[]> {
  const [codes, setCodes] = useState<Record<number, string[]>>({});
  useEffect(() => {
    let live = true;
    const wanted = Object.values(links)
      .filter((l) => l.tone_id !== null && l.confidence !== "unresolved")
      .slice(0, 16);
    const have = (): Record<number, string[]> =>
      Object.fromEntries(wanted.flatMap((l) => (waveCache.has(l.tone_id!) ? [[l.zone, waveCache.get(l.tone_id!)!]] : [])));
    setCodes(have());
    const timer = setTimeout(() => {
      for (const l of wanted) {
        if (waveCache.has(l.tone_id!)) continue;
        api
          .getTone(l.tone_id!)
          .then((tone) => {
            waveCache.set(l.tone_id!, toneWaveCodes(tone));
            if (live) setCodes(have());
          })
          .catch(() => {});
      }
    }, SETTLE);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [links]);
  return codes;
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
  const sceneColor = sceneAccent(detail.color);
  const waves = useWaveCodes(links);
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
      <div
        className="flex flex-col gap-0.5 border-b-2 px-3 py-2"
        style={sceneColor ? { borderBottomColor: `color-mix(in oklch, ${sceneColor} 55%, transparent)` } : undefined}
      >
        <h3 className="flex items-center gap-2 text-[15px] leading-5 font-medium" title={scene.fantom_name} data-selectable>
          {sceneColor && (
            <span className="size-3 shrink-0 rounded-[4px]" style={{ background: sceneColor }} aria-hidden />
          )}
          <span className="truncate">{scene.fantom_name}</span>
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
          className="relative flex flex-col gap-px px-1.5 py-1.5 outline-none"
        >
          {zones.map((z) => (
            <ZoneRow
              key={z.number}
              zone={z}
              link={links[z.number]}
              selected={z.number === zone && !onFold}
              needs={zoneNeedCodes(z.bank, needs, waves[z.number] ?? [])}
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
        <Legend
          states={detail.zones.filter((z) => !fold || z.state !== "unused").map((z) => z.state)}
        />
      </div>
    </>
  );
}

/** What each key-strip style means, under the rows; only the styles this scene uses. */
function Legend({ states }: { states: ZoneState[] }) {
  const present = (["on", "muted", "grouped", "off"] as const).filter((state) => states.includes(state));
  if (present.every((state) => state === "on")) return null;
  return (
    <p
      className="flex flex-wrap items-center gap-x-4 gap-y-1 px-[18px] py-2 font-mono text-[11px] text-muted-foreground"
      aria-label="Key strip styles"
    >
      {present.map((state) => (
        <span key={state} className="flex items-center gap-1.5">
          <span className="block w-14">
            <KeyStrip low={40} high={88} state={state} plain />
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
const RANGE = "w-[11rem] shrink-0";

/** The axis above the rows: a label at every C, and the keyboard as a dim reference. */
function KeyAxis() {
  const cs = Array.from({ length: 8 }, (_, i) => 24 + i * 12);
  return (
    <div className="sticky top-0 z-10 flex gap-2 border-b bg-panel px-[18px] pt-1 pb-1.5" aria-hidden>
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
        <div className="keys keys-axis relative mt-0.5 h-3">
          <div className="absolute inset-0 keys-white" />
          {NOTES_ALL.filter((n) => BLACK.has(n % 12)).map((n) => (
            <span
              key={n}
              className="keys-notch absolute top-0"
              style={{ left: pct(left(n)), width: pct(BLACK_WIDTH), height: "55%" }}
            />
          ))}
        </div>
      </div>
      <span className={RANGE} />
    </div>
  );
}

/** Key-strip lit amount by state; the colour is the zone's engine accent, neutral off or unused. */
const LIT: Record<ZoneState, { c: string | null; a: number }> = {
  on: { c: null, a: 100 },
  muted: { c: null, a: 45 },
  grouped: { c: null, a: 80 },
  off: { c: "var(--foreground)", a: 25 },
  unused: { c: "var(--foreground)", a: 14 },
};

/** A zone this narrow is drawn as a block and a tick, so it can still be seen. */
const NARROW = 3;

/**
 * The FANTOM's own key strip: keys of one width with no gaps, the range shown by brightness alone.
 * Outside the range is a dim track; inside is a lit run with the black keys as shallow notches.
 */
function KeyStrip({
  low,
  high,
  state,
  accent,
  plain = false,
}: {
  low: number;
  high: number;
  state: ZoneState;
  /** The engine's colour; the legend swatches stay neutral. */
  accent?: string;
  /** No notches, for a swatch too small to show them. */
  plain?: boolean;
}) {
  const lit = LIT[state];
  const from = Math.max(0, whitesBelow(low) - (BLACK.has(low % 12) ? BLACK_WIDTH / 2 : 0));
  const to = Math.min(WHITES, whitesBelow(high) + (BLACK.has(high % 12) ? BLACK_WIDTH / 2 : 1));
  const narrow = high - low + 1 <= NARROW;
  const mid = (from + to) / 2;
  const style = narrow
    ? { left: pct(mid), width: 6, marginLeft: -3 }
    : { left: pct(from), width: pct(to - from) };
  return (
    <span
      className="keys relative block h-2.5 w-full"
      style={{ "--lit-c": lit.c ?? accent ?? "var(--foreground)", "--lit-a": `${lit.a}%` } as React.CSSProperties}
    >
      <span className="absolute inset-0 keys-out" />
      <span className={cn("keys-lit absolute top-0 bottom-0", state === "grouped" && "keys-hatch")} style={style} />
      {!narrow &&
        !plain &&
        NOTES_ALL.filter((n) => BLACK.has(n % 12) && n >= low && n <= high).map((n) => (
          <span
            key={n}
            className="keys-notch absolute top-0"
            style={{ left: pct(left(n)), width: pct(BLACK_WIDTH), height: "55%" }}
          />
        ))}
      {narrow && <span className="keys-tick absolute top-0 bottom-0 w-px" style={{ left: pct(mid) }} />}
    </span>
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
  /** The expansions this zone is why the scene needs. */
  needs: string[];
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
    zone.velocity_low > 1 || zone.velocity_high < 127 ? `v${zone.velocity_low}–${zone.velocity_high}` : null;
  const span = low === high ? note(low) : `${note(low)}–${note(high)}`;
  const keys = [span, velocity].filter(Boolean).join(" ");
  const side = [
    keys,
    groups.length > 0 ? groups.map((g) => `G${g}`).join(" ") : null,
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
          <span className="flex max-w-[40%] shrink-0 items-center gap-1.5 font-mono text-[11px] text-muted-foreground sel-muted">
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ background: engineAccent(zone.engine, zone.bank) }}
              aria-hidden
            />
            <span className="truncate">
              {zone.engine} · {zone.bank}
            </span>
          </span>
          {needs.length > 0 && (
            <TriangleAlert
              className="size-3 shrink-0 text-warn sel-warn"
              role="img"
              aria-label={`Needs ${needs.join(", ")}`}
            />
          )}
        </span>
        <span className="flex items-center gap-2" role="img" aria-label={`Keys ${side}`}>
          <span className={GUTTER} />
          <span className="min-w-0 flex-1">
            <KeyStrip low={low} high={high} state={zone.state} accent={engineAccent(zone.engine, zone.bank)} />
          </span>
          <span
            className={cn(
              RANGE,
              "truncate text-right font-mono text-[10px] leading-none whitespace-nowrap text-muted-foreground sel-muted",
            )}
            title={side}
          >
            {side}
          </span>
        </span>
      </button>
    </li>
  );
}
