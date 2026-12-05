import { useEffect, useState } from "react";
import { ArrowUpRight, Check, Copy, Search } from "lucide-react";
import { api, type Asset, type ZoneDetail, type ZoneLink } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { neededCodes, zoneAddress } from "@/components/ZoneColumn";
import { categoryName, note, pan, plural, range, signed } from "@/lib/format";

const SHOWN_SCENES = 12;

/** What a tone is, in one line: the engine, where it sits on the panel, and its category. */
export function toneLine(tone: Asset): string {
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
  const [uses, setUses] = useState<{ scene: Asset; zones: number[] }[] | null>(null);
  const [total, setTotal] = useState(0);
  useEffect(() => {
    let live = true;
    setUses(null);
    void (async () => {
      const links = await api.scenesUsing(toneId);
      const byScene = new Map<number, number[]>();
      for (const link of links) byScene.set(link.scene_id, [...(byScene.get(link.scene_id) ?? []), link.zone]);
      const shown = [...byScene].slice(0, SHOWN_SCENES);
      const scenes = await Promise.all(shown.map(([id]) => api.getAsset(id)));
      if (!live) return;
      setTotal(byScene.size);
      setUses(shown.map(([, zones], i) => ({ scene: scenes[i]!, zones })));
    })().catch(() => live && setUses([]));
    return () => {
      live = false;
    };
  }, [toneId]);

  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
        Used in {plural(uses === null ? 0 : total, "scene")}
      </h3>
      {uses === null ? null : uses.length === 0 ? (
        <p className="text-sm text-muted-foreground">No scene plays this tone.</p>
      ) : (
        <ul className="flex flex-col">
          {uses.map(({ scene, zones }) => (
            <li key={scene.id}>
              <button
                type="button"
                data-nav
                onClick={() => onOpenScene(scene.id, zones[0]!)}
                className="group flex w-full items-baseline gap-2 rounded-md px-2 py-1 -mx-2 text-left text-sm outline-none hover:bg-accent/50 focus-visible:bg-accent"
              >
                <span className="truncate">{scene.fantom_name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {scene.id === currentScene && "this scene · "}zone{zones.length === 1 ? "" : "s"}{" "}
                  {zones.join(", ")}
                </span>
                <ArrowUpRight className="ml-auto size-3.5 shrink-0 self-center text-muted-foreground" />
              </button>
            </li>
          ))}
          {total > uses.length && (
            <li className="py-1 text-xs text-muted-foreground">and {total - uses.length} more</li>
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
  useEffect(() => {
    let live = true;
    setTone(null);
    if (toneId !== null) {
      api
        .getAsset(toneId)
        .then((found) => live && setTone(found))
        .catch(() => {});
    }
    return () => {
      live = false;
    };
  }, [toneId]);

  if (!zone || !scene) {
    return (
      <>
        <h2 className="p-3 text-sm font-medium">Tone</h2>
        <p className="px-4 py-2 text-sm text-muted-foreground">Select a zone to see its tone.</p>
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
  const needs = scene.detail.kind === "scene" && neededCodes(scene.detail).includes(zone.bank);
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
      <h2 className="p-3 text-sm font-medium">Tone</h2>
      <div className="scroll-region min-h-0 flex-1">
        <div className="flex flex-col gap-5 px-4 pt-1 pb-4">
          <section className="flex flex-col gap-1">
            {unresolved ? (
              <>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-base font-semibold" data-selectable>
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
                <p className="text-sm text-muted-foreground">
                  {absent ? "Not in this scene’s file" : "Not in your library"}
                </p>
              </>
            ) : (
              <>
                <h3 className="flex items-baseline gap-1.5 text-base font-semibold" data-selectable>
                  {probable && (
                    <span className="font-normal text-muted-foreground" title="Matched by name; it may not be the tone this zone plays">
                      ≈
                    </span>
                  )}
                  <span className="truncate">{zone.tone}</span>
                  {link?.archived && (
                    <span className="shrink-0 text-xs font-normal text-muted-foreground">archived</span>
                  )}
                </h3>
                <p className="min-h-4 text-xs text-muted-foreground">
                  {tone ? toneLine(tone) : `${zone.engine} · ${zone.bank}`}
                </p>
                {needs && (
                  <p className="text-xs text-warn">⚠ Needs expansion {zone.bank}</p>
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
            <kbd className="ml-1 font-mono text-[10px] text-muted-foreground">B</kbd>
          </Button>

          <section className="flex flex-col gap-1.5">
            <h3 className="text-xs font-medium tracking-wider text-muted-foreground uppercase">
              Zone {zone.number}
            </h3>
            <dl className="grid grid-cols-[auto_1fr_auto_1fr] gap-x-4 gap-y-1 text-sm">
              <Setting name="Key" value={`${note(zone.key_low)}–${note(zone.key_high)}`} />
              <Setting name="Velocity" value={range(zone.velocity_low, zone.velocity_high)} />
              <Setting name="Level" value={String(zone.level)} />
              <Setting name="Pan" value={pan(zone.pan)} />
              <Setting name="Transpose" value={signed(zone.transpose)} />
              <Setting name="Octave" value={signed(zone.octave)} />
              <Setting name="Channel" value={String(zone.midi_channel)} />
              <Setting name="Arpeggio" value={zone.arpeggio ? "on" : "off"} />
            </dl>
          </section>

          {toneId !== null && <UsedIn toneId={toneId} onOpenScene={onOpenScene} currentScene={scene.id} />}
        </div>
      </div>
    </div>
  );
}

function Setting({ name, value }: { name: string; value: string }) {
  return (
    <>
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="font-mono tabular-nums">{value}</dd>
    </>
  );
}
