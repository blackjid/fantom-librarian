/** Colour marks: one accent per sound engine, and the scene's own icon colour. The tokens live in
 * styles.css, with light and dark values. */

/** The accent key for an engine; MODEL and ACB zones are told apart by the model their bank names. */
export function engineKey(engine: string, bank?: string | null): string {
  const model = (bank ?? "").toUpperCase();
  switch (engine) {
    case "ACB":
      return "acb";
    case "MODEL":
      return (
        { JP8: "jp8", JU106: "ju106", JX8P: "jx8p", SH101: "sh101", JD800: "jd800", "N/ZYME": "nzyme" } as Record<
          string,
          string
        >
      )[model] ?? "model";
    case "ZEN-Core":
      return "zen";
    case "SN-A":
      return "sna";
    case "SN-AP":
      return "snap";
    case "SN-EP":
      return "snep";
    case "Drum":
      return "drum";
    case "VPiano":
      return "vpiano";
    case "VTW":
      return "vtw";
    case "EXZ":
      return "exz";
    case "EXSN":
      return "exsn";
    default:
      return "unknown";
  }
}

/** A CSS colour for an engine, e.g. `var(--eng-jp8)`. */
export function engineAccent(engine: string, bank?: string | null): string {
  return `var(--eng-${engineKey(engine, bank)})`;
}

/** The scene's icon colour (stored 0..15), or null when the catalog row predates it. */
export function sceneAccent(color: number | null | undefined): string | null {
  return typeof color === "number" && color >= 0 && color <= 15 ? `var(--scn-${color})` : null;
}
