import { engineAccent } from "@/lib/accent";
import { useEffect, useState } from "react";
import { ArrowUpRight, Check, Copy, Search, TriangleAlert } from "lucide-react";
import { ColHeader } from "@/components/ColHeader";
import { api, type Asset, type AssetRow, type UsedIn as UsedInList, type ZoneDetail, type ZoneLink } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { neededCodes, SETTLE, toneWaveCodes, zoneAddress, zoneNeedCodes } from "@/components/ZoneColumn";
import { categoryName, note, pan, plural, range, signed } from "@/lib/format";

/** `PR-A 0189`: where a built-in tone sits on the panel. */
export function tonePrefix(tone: AssetRow): string {
  if (tone.detail.kind !== "tone") return "";
  const { bank, address } = tone.detail;
  return bank && address ? `${bank} ${String(address.pc + 1).padStart(4, "0")}` : (bank ?? "");
}

/** FANTOM parameter cells: the label above, the value below, hairlines between. */
export function Cells({
  cells,
  columns,
}: {
  cells: { label: string; value: string; dot?: string }[];
  columns: number;
}) {
  const fill = (columns - (cells.length % columns)) % columns;
  return (
    <dl
      className="grid gap-px overflow-hidden rounded-lg border bg-border"
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {cells.map((c) => (
        <div key={c.label} className="min-w-0 bg-panel px-2 py-1.5">
          <dt className="text-[10px] leading-3 tracking-wide text-muted-foreground uppercase">{c.label}</dt>
          <dd className="flex items-center gap-1.5 font-mono text-xs leading-4" title={c.value}>
            {c.dot && <span className="size-2 shrink-0 rounded-full" style={{ background: c.dot }} aria-hidden />}
            <span className="truncate">{c.value}</span>
          </dd>
        </div>
      ))}
      {Array.from({ length: fill }).map((_, i) => (
        <div key={`f${i}`} className="bg-panel" />
      ))}
    </dl>
  );
}

/** The three identity cells of a tone: type, bank, category. */
export function toneCells(tone: AssetRow | null, fallback: { engine: string; bank: string }) {
  const d = tone?.detail.kind === "tone" ? tone.detail : null;
  return [
    {
      label: "Type",
      value: d?.engine ?? fallback.engine,
      dot: d || fallback.engine !== "—" ? engineAccent(d?.engine ?? fallback.engine, d?.bank ?? fallback.bank) : undefined,
    },
    { label: "Bank", value: d?.bank ?? (tone ? "USER" : fallback.bank) },
    { label: "Category", value: d?.category ? categoryName(d.category) : "—" },
  ];
}

const SHOWN_SCENES = 12;

/** What a tone is, in one line: the engine, where it sits on the panel, and its category. */
export function toneLine(tone: AssetRow): string {
  if (tone.detail.kind !== "tone") return "";
  const { engine, bank, address, category } = tone.detail;
  return [engine, bank && address ? `${bank} ${address.pc + 1}` : bank, category && categoryName(category)]
    .filter(Boolean)
    .join(" · ");
}

/** The scenes that play a tone, each a way back into the scene list. */
export function UsedIn({
  toneId,
  onOpenScene,
  currentScene,
}: {
  toneId: number;
  onOpenScene: (sceneId: number, zone: number) => void;
  /** Marked as the one being looked at. */
  currentScene?: number;
}) {
  const [found, setFound] = useState<UsedInList | null>(null);
  // Resting on a tone is what asks; walking past one does not.
  useEffect(() => {
    let live = true;
    setFound(null);
    const timer = setTimeout(() => {
      api
        .usedIn(toneId, SHOWN_SCENES)
        .then((list) => live && setFound(list))
        .catch(() => live && setFound({ total: 0, scenes: [] }));
    }, SETTLE);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [toneId]);
  const uses = found && found.scenes.map(({ id, name, zones }) => ({ scene: { id, fantom_name: name }, zones }));
  const total = found?.total ?? 0;

  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-[11px] font-medium text-muted-foreground">
        Used in {uses === null ? "…" : plural(total, "scene")}
      </h3>
      {uses === null ? null : uses.length === 0 ? (
        <p className="text-xs text-muted-foreground">No scene plays this tone.</p>
      ) : (
        <ul className="-mx-3 flex flex-col">
          {uses.map(({ scene, zones }) => (
            <li key={scene.id}>
              <button
                type="button"
                data-nav
                onClick={() => onOpenScene(scene.id, zones[0]!)}
                className="group flex h-7 w-full items-center gap-2 px-3 text-left text-[13px] outline-none focus-visible:bg-cursor focus-visible:text-cursor-foreground"
              >
                <span className="truncate">{scene.fantom_name}</span>
                <span className="shrink-0 font-mono text-[11px] text-muted-foreground group-hover:text-foreground group-focus-visible:text-cursor-foreground/85">
                  {scene.id === currentScene && "this scene · "}Z{zones.join(",")}
                </span>
                <ArrowUpRight className="ml-auto size-3.5 shrink-0 opacity-0 group-hover:opacity-70 group-focus-visible:opacity-100" />
              </button>
            </li>
          ))}
          {total > uses.length && (
            <li className="px-3 py-1 text-[11px] text-muted-foreground">and {total - uses.length} more</li>
          )}
        </ul>
      )}
    </section>
  );
}

/**
 * The third column: the tone the selected zone plays and the zone's own settings. Only an exact
 * link reads as the tone; a probable one carries `≈`, and an unresolved one shows the address
 * the zone holds and no name at all.
 */
export function TonePane({
  scene,
  zone,
  link,
  onOpenScene,
  onBrowse,
  onBack,
}: {
  scene: Asset | null;
  zone: ZoneDetail | null;
  link: ZoneLink | undefined;
  onOpenScene: (sceneId: number, zone: number) => void;
  onBrowse: () => void;
  onBack: () => void;
}) {
  const toneId = link && link.confidence !== "unresolved" ? link.tone_id : null;
  const [tone, setTone] = useState<Asset | null>(null);
  const [copied, setCopied] = useState(false);
  // A tone is fetched once the selection rests on it, and never twice.
  useEffect(() => {
    let live = true;
    const kept = toneId === null ? undefined : api.peekTone(toneId);
    setTone(kept ?? null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (toneId !== null && !kept) {
      timer = setTimeout(() => {
        api
          .getTone(toneId)
          .then((found) => live && setTone(found))
          .catch(() => {});
      }, SETTLE);
    }
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [toneId]);

  if (!zone || !scene) {
    return (
      <>
        <ColHeader title="Tone" />
        <p className="px-3 py-2 text-xs text-muted-foreground">Select a zone to see its tone.</p>
      </>
    );
  }

  const address = zoneAddress(zone);
  const absent =
    scene.detail.kind === "scene" &&
    scene.detail.requirements.user_tones.some(
      (t) =>
        !t.present &&
        t.address.msb === zone.msb &&
        t.address.lsb === zone.lsb &&
        t.address.pc === zone.pc,
    );
  const needs =
    scene.detail.kind === "scene"
      ? zoneNeedCodes(zone.bank, neededCodes(scene.detail), tone ? toneWaveCodes(tone) : [])
      : [];
  const probable = link?.confidence === "probable";
  // Until the link has loaded, the zone's own name is the best there is.
  const unresolved = link !== undefined && toneId === null;

  /** ↑ and ↓ walk the actions; ← or Escape steps back; B opens the picker. */
  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "ArrowLeft" || event.key === "Escape") {
      event.preventDefault();
      onBack();
    } else if (event.key === "b" || event.key === "B") {
      event.preventDefault();
      onBrowse();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-nav]")];
      const at = items.indexOf(document.activeElement as HTMLElement);
      const next = items[at + (event.key === "ArrowDown" ? 1 : -1)];
      next?.focus();
    }
  }

  return (
    <div onKeyDown={onKeyDown} className="flex min-h-0 flex-1 flex-col">
      <ColHeader title="Tone" meta={`Zone ${zone.number}`} />
      <div className="scroll-region min-h-0 flex-1">
        <div className="flex flex-col gap-4 px-3 py-3">
          <section className="flex flex-col gap-2.5">
            {unresolved ? (
              <>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[15px] font-medium" data-selectable>
                    {address}
                  </span>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    data-nav
                    aria-label={`Copy address ${address}`}
                    title="Copy address"
                    onClick={() => {
                      void navigator.clipboard?.writeText(address);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1200);
                    }}
                  >
                    {copied ? <Check /> : <Copy />}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  {absent ? "Not in this scene’s file" : "Not in your library"}
                </p>
              </>
            ) : (
              <>
                <h3 className="flex items-baseline gap-2 text-[15px] leading-5 font-medium" data-selectable>
                  {tone && tonePrefix(tone) && (
                    <span className="shrink-0 font-mono text-[11px] font-normal text-muted-foreground">
                      {tonePrefix(tone)}
                    </span>
                  )}
                  {probable && (
                    <span className="font-normal text-muted-foreground" title="Matched by name; it may not be the tone this zone plays">
                      ≈
                    </span>
                  )}
                  <span className="truncate" title={zone.tone}>{zone.tone}</span>
                  {link?.archived && (
                    <span className="shrink-0 text-xs font-normal text-muted-foreground">archived</span>
                  )}
                </h3>
                <Cells cells={toneCells(tone, zone)} columns={3} />
                {needs.length > 0 && (
                  <p className="flex items-center gap-1.5 text-xs text-warn">
                    <TriangleAlert className="size-3 shrink-0" aria-hidden />
                    Needs {needs.join(", ")}
                  </p>
                )}
                {probable && (
                  <p className="text-xs text-muted-foreground">
                    Matched by name; it may not be the tone this zone plays.
                  </p>
                )}
              </>
            )}
          </section>

          <Button variant="outline" size="sm" data-nav className="self-start" onClick={onBrowse}>
            <Search data-icon="inline-start" />
            Browse similar tones
            <kbd className="ml-1 rounded-md border px-1 font-mono text-[10px] leading-4 text-muted-foreground">B</kbd>
          </Button>

          <section className="flex flex-col gap-1">
            <h3 className="text-[11px] font-medium text-muted-foreground">Zone {zone.number}</h3>
            <Cells
              columns={4}
              cells={[
                { label: "Key", value: `${note(zone.key_low)}–${note(zone.key_high)}` },
                { label: "Vel", value: range(zone.velocity_low, zone.velocity_high) },
                { label: "Lev", value: String(zone.level) },
                { label: "Pan", value: pan(zone.pan) },
                { label: "Trans", value: signed(zone.transpose) },
                { label: "Oct", value: signed(zone.octave) },
                { label: "Ch", value: String(zone.midi_channel) },
                { label: "Arp", value: zone.arpeggio ? "on" : "off" },
              ]}
            />
          </section>

          {toneId !== null && <UsedIn toneId={toneId} onOpenScene={onOpenScene} currentScene={scene.id} />}
        </div>
      </div>
    </div>
  );
}
