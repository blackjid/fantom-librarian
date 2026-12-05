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
    className: "text-tone",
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
          <p className="mt-1 text-xs text-amber-500">⚠ Needs expansion: {needs.join(", ")}</p>
        )}
        {detail.groups.length > 0 && (
          <p className="mt-1 flex flex-wrap gap-x-3 font-mono text-[11px] text-muted-foreground">
            {detail.groups.map((group) => (
              <span key={group.number} title="A keyboard group: the zones it switches on">
                G{group.number} {group.zones.join(" ")}
              </span>
            ))}
          </p>
        )}
      </div>

      <div className="scroll-region min-h-0 flex-1">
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
          className="flex flex-col p-1.5 outline-none"
        >
          {zones.map((z) => (
            <ZoneRow
              key={z.number}
              zone={z}
              link={links[z.number]}
              selected={z.number === zone && !onFold}
              needs={needs.includes(z.bank)}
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
              className="px-1.5"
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
                  "w-full rounded-md px-2.5 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:text-foreground",
                  onFold && "bg-accent/60 text-foreground",
                )}
              >
                {plural(unused.length, "unused zone")}
              </button>
            </li>
          )}
        </ul>
      </div>
    </>
  );
}

function ZoneRow({
  zone,
  link,
  selected,
  needs,
  onSelect,
}: {
  zone: ZoneDetail;
  link: ZoneLink | undefined;
  selected: boolean;
  needs: boolean;
  onSelect: () => void;
}) {
  const state = ZONE_STATE[zone.state];
  const unresolved = link && (link.confidence === "unresolved" || link.tone_id === null);
  const probable = link?.confidence === "probable";
  return (
    <li id={`zone-${zone.number}`} role="option" aria-selected={selected} className="px-1.5">
      <button
        type="button"
        tabIndex={-1}
        onClick={onSelect}
        title={state.hint}
        className={cn(
          "grid w-full grid-cols-[1.25rem_minmax(0,1fr)_auto_auto] items-baseline gap-x-3 rounded-md px-2.5 py-1 text-left text-sm transition-colors outline-none",
          selected
            ? "bg-accent group-data-[focused=true]/col:shadow-[inset_2px_0_0_var(--primary)]"
            : "hover:bg-accent/50",
          zone.state === "unused" && "text-muted-foreground",
        )}
      >
        <span className="text-xs text-muted-foreground tabular-nums">{zone.number}</span>
        <span className="flex min-w-0 items-baseline gap-1.5">
          {unresolved ? (
            // The address is all the zone knows: no name, since none is certain.
            <span className="truncate font-mono text-xs text-muted-foreground">{zoneAddress(zone)}</span>
          ) : (
            <span className="truncate font-medium">
              {probable && <span className="font-normal text-muted-foreground">≈ </span>}
              {zone.tone}
            </span>
          )}
          {link?.archived && <span className="shrink-0 text-xs text-muted-foreground">archived</span>}
          {needs && (
            <span className="shrink-0 text-amber-500" role="img" aria-label={`Needs ${zone.bank}`} title={`Needs ${zone.bank}`}>
              ⚠
            </span>
          )}
        </span>
        <span className="hidden text-xs whitespace-nowrap text-muted-foreground @min-[34rem]:inline">
          {zone.engine} · {zone.bank} · {note(zone.key_low)}–{note(zone.key_high)}
        </span>
        <span className={cn("w-14 text-right text-xs whitespace-nowrap", state.className)}>
          {state.label}
        </span>
      </button>
    </li>
  );
}
