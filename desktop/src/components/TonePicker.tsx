import { useEffect, useMemo, useRef, useState } from "react";
import { api, message, type Asset, type Facet, type ZoneDetail } from "@/lib/api";
import { cn } from "@/lib/utils";
import { categoryName, categoryOrder } from "@/lib/format";
import { Check, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AssetList } from "@/components/AssetList";
import { toneLine, UsedIn } from "@/components/TonePane";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/** The bank chip for the user's own tones, which no built-in bank holds. */
const USER = "USER";


/**
 * Browse the library's tones from a zone, to look at alternatives to what it plays. It starts on
 * the zone's own engine, bank and category, and assigns nothing: the library is read-only.
 */
export function TonePicker({
  zone,
  toneId,
  onClose,
  onOpenScene,
}: {
  zone: ZoneDetail;
  /** The tone the zone plays, when the library has it. */
  toneId: number | null;
  /** The dialog is closing; focus is the caller's to put back. */
  onClose: () => void;
  onOpenScene: (sceneId: number, zone: number) => void;
}) {
  const [type, setType] = useState<string | null>(zone.engine);
  const [bank, setBank] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [engines, setEngines] = useState<Facet[]>([]);
  const [models, setModels] = useState<Facet[]>([]);
  const [ready, setReady] = useState(false);
  const [found, setFound] = useState<Asset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Asset | null>(null);
  const [current, setCurrent] = useState<Asset | null>(null);
  const [currentReady, setCurrentReady] = useState(toneId === null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  /** The zone's own bank and category are starting points, each applied once. */
  const presetBank = useRef(true);
  const presetCategory = useRef(true);

  useEffect(() => {
    api
      .listFacets({ kind: "tone" })
      .then((all) => setEngines(all.engines))
      .catch((e) => setError(message(e)));
    if (toneId !== null) {
      api
        .getAsset(toneId)
        .then(setCurrent)
        .catch(() => {})
        .finally(() => setCurrentReady(true));
    }
  }, [toneId]);

  useEffect(() => {
    let live = true;
    if (!type) {
      setModels([]);
      setReady(true);
      return;
    }
    api
      .listFacets({ kind: "tone", engines: [type] })
      .then((all) => {
        if (!live) return;
        setModels(all.models);
        if (presetBank.current) {
          const own = zone.bank === USER ? USER : `${zone.engine} ${zone.bank}`;
          if (own === USER || all.models.some((m) => m.value === own)) setBank(own);
          presetBank.current = false;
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
            models: bank && bank !== USER ? [bank] : [],
            origin: bank === USER ? "user" : null,
          })
          .then((tones) => live && (setFound(tones), setError(null)))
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

  // Categories come from what the engine and bank hold, so a chip never leads to nothing.
  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tone of found) {
      const c = tone.detail.kind === "tone" ? tone.detail.category : null;
      if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    return [...counts.keys()].sort((a, b) => categoryOrder(a) - categoryOrder(b));
  }, [found]);

  const currentCategory = current?.detail.kind === "tone" ? current.detail.category : null;
  useEffect(() => {
    if (loading || !currentReady || !presetCategory.current) return;
    presetCategory.current = false;
    if (currentCategory && categories.includes(currentCategory)) setCategory(currentCategory);
  }, [loading, currentReady, currentCategory, categories]);

  const tones = useMemo(
    () =>
      category === null
        ? found
        : found.filter((t) => t.detail.kind === "tone" && t.detail.category === category),
    [found, category],
  );
  const shown = preview ?? current;
  const focusSearch = () => searchRef.current?.focus();
  /** From a chip: ↓ goes to the list, and a printable key goes on into the search. */
  const fromChip = {
    onDown: () => {
      listRef.current?.focus();
      if (!tones.some((t) => t.id === preview?.id) && tones[0]) setPreview(tones[0]);
    },
    onType: (key: string) => {
      setSearch((value) => value + key);
      focusSearch();
    },
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="flex h-[min(42rem,88vh)] flex-col gap-0 p-0 sm:max-w-3xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          focusSearch();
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
          <div className="w-[27rem] shrink-0 border-r">
            <AssetList
              assets={tones}
              loading={loading}
              selectedId={preview?.id ?? null}
              onSelect={setPreview}
              search={search}
              onSearch={setSearch}
              title="Tones"
              total={found.length}
              narrowed={Boolean(type || bank || category)}
              onClearFilters={() => {
                setType(null);
                setBank(null);
                setCategory(null);
              }}
              searchRef={searchRef}
              listRef={listRef}
              searchPlaceholder="Search tones…"
              label="Tones"
              currentId={current?.id}
              ring
              banner={
                <div className="mt-2 flex flex-col gap-1.5">
                  <Chips
                    label="Engine"
                    values={engines.map((e) => ({ value: e.value, label: e.value }))}
                    chosen={type}
                    onChoose={(value) => {
                      setType(value);
                      setBank(null);
                      setCategory(null);
                    }}
                    onChosen={focusSearch}
                    {...fromChip}
                  />
                  {type && (
                    <Chips
                      label="Bank"
                      values={[
                        ...models.map((m) => ({
                          value: m.value,
                          label: m.value.startsWith(`${type} `) ? m.value.slice(type.length + 1) : m.value,
                        })),
                        { value: USER, label: USER },
                      ]}
                      chosen={bank}
                      onChoose={(value) => {
                        setBank(value);
                        setCategory(null);
                      }}
                      onChosen={focusSearch}
                    {...fromChip}
                    />
                  )}
                  {categories.length > 0 && (
                    <div className="flex items-center gap-2">
                      <span className="w-[3.25rem] shrink-0 text-[10px] tracking-wider text-muted-foreground uppercase">
                        Category
                      </span>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="outline" size="xs" className="min-w-0 max-w-full justify-between">
                            <span className="truncate">{category ? categoryName(category) : "All"}</span>
                            <ChevronDown data-icon="inline-end" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          align="start"
                          className="max-h-72 overflow-y-auto"
                          // The caret goes back to the search, not to the button.
                          onCloseAutoFocus={(event) => {
                            event.preventDefault();
                            focusSearch();
                          }}
                        >
                          <DropdownMenuItem onSelect={() => setCategory(null)}>
                            {category === null && <Check />}
                            All
                          </DropdownMenuItem>
                          {categories.map((c) => (
                            <DropdownMenuItem key={c} onSelect={() => setCategory(c)}>
                              {category === c && <Check />}
                              {categoryName(c)}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  )}
                  {current && (
                    <button
                      type="button"
                      onClick={() => setPreview(current)}
                      className="mt-0.5 flex min-w-0 items-baseline gap-2 rounded-md border px-2 py-1 text-left text-xs outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="shrink-0 text-muted-foreground">Current</span>
                      <span className="truncate font-medium">{current.fantom_name}</span>
                    </button>
                  )}
                </div>
              }
            />
          </div>

          <div className="scroll-region min-w-0 flex-1 p-4">
            {error ? (
              <p className="text-sm text-destructive">{error}</p>
            ) : shown ? (
              <div className="flex flex-col gap-5">
                <div className="flex flex-col gap-1">
                  <h3 className="text-base font-semibold" data-selectable>
                    {shown.fantom_name}
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    {toneLine(shown)}
                    {shown.id === current?.id && " · plays in this zone"}
                  </p>
                  <Origin tone={shown} />
                </div>
                <UsedIn toneId={shown.id} onOpenScene={onOpenScene} />
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Move down the list to see which scenes play a tone.</p>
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
  onChosen,
  onDown,
  onType,
}: {
  label: string;
  values: { value: string; label: string }[];
  chosen: string | null;
  onChoose: (value: string | null) => void;
  /** After a choice, by mouse or key, so the caret goes back to the search. */
  onChosen?: () => void;
  /** ↓ leaves the chips for the list. */
  onDown?: () => void;
  /** A printable key is search text. */
  onType?: (key: string) => void;
}) {
  const group = useRef<HTMLDivElement>(null);
  const stop = values.some((v) => v.value === chosen) ? chosen : values[0]?.value;
  return (
    <div className="flex items-baseline gap-2">
      <span className="w-[3.25rem] shrink-0 text-[10px] tracking-wider text-muted-foreground uppercase">
        {label}
      </span>
      <div
        ref={group}
        role="group"
        aria-label={label}
        className="flex min-w-0 flex-wrap gap-1"
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            onDown?.();
            return;
          }
          if (event.key.length === 1 && event.key !== " " && !event.metaKey && !event.ctrlKey && !event.altKey) {
            event.preventDefault();
            onType?.(event.key);
            return;
          }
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
            onClick={() => {
              onChoose(v.value === chosen ? null : v.value);
              onChosen?.();
            }}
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
    </div>
  );
}

/** Where a tone comes from: the instrument's own bank, or the pack and slot of a file. */
function Origin({ tone }: { tone: Asset }) {
  if (tone.origin === "factory") {
    return <p className="text-xs text-muted-foreground">Built into the instrument</p>;
  }
  const from = tone.sources[0];
  if (!from) return null;
  return (
    <p className="text-xs text-muted-foreground">
      From {from.source_name} · slot {from.slot + 1}
      {tone.sources.length > 1 && ` (+${tone.sources.length - 1} more)`}
    </p>
  );
}
