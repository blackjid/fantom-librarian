import { useEffect, useRef, useState } from "react";
import { api, message, type Asset, type Facet, type ZoneDetail } from "@/lib/api";
import { cn } from "@/lib/utils";
import { AssetList } from "@/components/AssetList";
import { toneLine, UsedIn } from "@/components/TonePane";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * Browse the library's tones from a zone, to look at alternatives to what it plays. The Type
 * (engine) filter lives here and nowhere else. It starts on the zone's own Type and bank, and
 * assigns nothing: the library is read-only.
 */
export function TonePicker({
  zone,
  onClose,
  onOpenScene,
}: {
  zone: ZoneDetail;
  /** The dialog is closing; focus is the caller's to put back. */
  onClose: () => void;
  onOpenScene: (sceneId: number, zone: number) => void;
}) {
  const [type, setType] = useState<string | null>(zone.engine);
  const [bank, setBank] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [engines, setEngines] = useState<Facet[]>([]);
  const [models, setModels] = useState<Facet[]>([]);
  const [ready, setReady] = useState(false);
  const [tones, setTones] = useState<Asset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [highlighted, setHighlighted] = useState<number | null>(null);
  const [preview, setPreview] = useState<Asset | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  /** The zone's bank is only a starting point, applied once when its Type's banks arrive. */
  const preset = useRef(true);

  useEffect(() => {
    api
      .listFacets({ kind: "tone" })
      .then((found) => setEngines(found.engines))
      .catch((e) => setError(message(e)));
  }, []);

  useEffect(() => {
    let live = true;
    if (!type) {
      setModels([]);
      setReady(true);
      return;
    }
    api
      .listFacets({ kind: "tone", engines: [type] })
      .then((found) => {
        if (!live) return;
        setModels(found.models);
        if (preset.current) {
          const own = `${zone.engine} ${zone.bank}`;
          if (found.models.some((m) => m.value === own)) setBank(own);
          preset.current = false;
        }
        setReady(true);
      })
      .catch((e) => live && setError(message(e)));
    return () => {
      live = false;
    };
  }, [type, zone.engine, zone.bank]);

  // Only the newest answer may land, and typing waits a beat so a query is not sent per key.
  useEffect(() => {
    if (!ready) return;
    let live = true;
    setLoading(true);
    const timer = setTimeout(
      () => {
        api
          .listAssets({
            kind: "tone",
            search,
            engines: type ? [type] : [],
            models: bank ? [bank] : [],
          })
          .then((found) => live && (setTones(found), setError(null)))
          .catch((e) => live && setError(message(e)))
          .finally(() => live && setLoading(false));
      },
      search ? 180 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [ready, search, type, bank]);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="flex h-[min(38rem,85vh)] flex-col gap-0 p-0 sm:max-w-4xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          searchRef.current?.focus();
        }}
        // Focus goes back to the zone, which the caller puts there.
        onCloseAutoFocus={(event) => event.preventDefault()}
        // Escape clears the search first, and only then closes.
        onEscapeKeyDown={(event) => {
          if (search) {
            event.preventDefault();
            setSearch("");
          }
        }}
      >
        <DialogHeader className="p-4 pr-12">
          <DialogTitle>Browse similar tones</DialogTitle>
          <DialogDescription>
            Zone {zone.number} plays {zone.tone}, {zone.engine} · {zone.bank}.
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 border-t">
          <div className="w-[24rem] shrink-0 border-r">
            <AssetList
              assets={tones}
              loading={loading}
              selectedId={highlighted}
              onSelect={(tone) => setHighlighted(tone.id)}
              onEnter={setPreview}
              openOnClick
              search={search}
              onSearch={setSearch}
              title="Tones"
              total={tones.length}
              narrowed={Boolean(type || bank)}
              onClearFilters={() => {
                setType(null);
                setBank(null);
              }}
              searchRef={searchRef}
              listRef={listRef}
              searchPlaceholder="Search tones…"
              label="Tones"
              banner={
                <div className="mt-2 flex flex-col gap-1.5">
                  <Chips
                    label="Type"
                    values={engines.map((e) => ({ value: e.value, label: e.value }))}
                    chosen={type}
                    onChoose={(value) => {
                      setType(value);
                      setBank(null);
                    }}
                  />
                  {type && models.length > 0 && (
                    <Chips
                      label="Bank"
                      values={models.map((m) => ({
                        value: m.value,
                        label: m.value.startsWith(`${type} `) ? m.value.slice(type.length + 1) : m.value,
                      }))}
                      chosen={bank}
                      onChoose={setBank}
                    />
                  )}
                </div>
              }
            />
          </div>

          <div className="scroll-region min-w-0 flex-1 p-4">
            {error ? (
              <p className="text-sm text-destructive">{error}</p>
            ) : preview ? (
              <div className="flex flex-col gap-5">
                <div className="flex flex-col gap-1">
                  <h3 className="text-base font-semibold" data-selectable>
                    {preview.fantom_name}
                  </h3>
                  <p className="text-xs text-muted-foreground">{toneLine(preview)}</p>
                </div>
                <UsedIn toneId={preview.id} onOpenScene={onOpenScene} />
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                Press Enter on a tone to see which scenes play it.
              </p>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** A row of toggle chips: one tab stop, ← and → move along, choosing the chosen one clears it. */
function Chips({
  label,
  values,
  chosen,
  onChoose,
}: {
  label: string;
  values: { value: string; label: string }[];
  chosen: string | null;
  onChoose: (value: string | null) => void;
}) {
  const group = useRef<HTMLDivElement>(null);
  const stop = values.some((v) => v.value === chosen) ? chosen : values[0]?.value;
  return (
    <div
      ref={group}
      role="group"
      aria-label={label}
      className="flex flex-wrap gap-1"
      onKeyDown={(event) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
        if (step === undefined) return;
        const chips = [...(group.current?.querySelectorAll<HTMLElement>("button") ?? [])];
        const at = chips.indexOf(document.activeElement as HTMLElement);
        event.preventDefault();
        chips[Math.min(Math.max(at + step, 0), chips.length - 1)]?.focus();
      }}
    >
      {values.map((v) => (
        <button
          key={v.value}
          type="button"
          aria-pressed={v.value === chosen}
          tabIndex={v.value === stop ? 0 : -1}
          onClick={() => onChoose(v.value === chosen ? null : v.value)}
          className={cn(
            "rounded-full border px-2 py-0.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
            v.value === chosen
              ? "border-primary/50 bg-primary/15 text-foreground"
              : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
          )}
        >
          {v.label}
        </button>
      ))}
    </div>
  );
}
