//! What the catalog stores and the UI shows. Serialisable because the desktop app hands these
//! straight to its front end.

use fantom_core::expansions::Family;
use fantom_core::requirements::{Holding, Requirements};
use serde::{Deserialize, Serialize};

/// The two things the main library browses. Samples are first-class internally but live in their
/// own view, so they are not an asset kind.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AssetKind {
    Scene,
    Tone,
}

impl AssetKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Scene => "scene",
            Self::Tone => "tone",
        }
    }

    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "scene" => Some(Self::Scene),
            "tone" => Some(Self::Tone),
            _ => None,
        }
    }
}

/// One import, browsable as a group.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Source {
    pub id: i64,
    pub name: String,
    pub vendor: String,
    pub url: String,
    pub licence_note: String,
    pub note: String,
    pub origin_path: String,
    /// Unix seconds; the front end decides how to show a date.
    pub imported_at: i64,
    pub archived_at: Option<i64>,
    pub file_count: i64,
    pub asset_count: i64,
    /// The files this source contributed. An import is a handful of files, so the sidebar gets
    /// them inline rather than fetching per source.
    pub files: Vec<LibraryFile>,
}

/// Provenance supplied at import. Every field is optional — an incomplete note never blocks an
/// import.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SourceInfo {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub vendor: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub licence_note: String,
    #[serde(default)]
    pub note: String,
}

/// A managed copy of an imported file.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibraryFile {
    pub id: i64,
    pub source_id: i64,
    pub file_name: String,
    pub origin_path: String,
    pub content_hash: String,
    pub size: i64,
    pub stored_path: String,
    /// The file extension, lowercased.
    pub kind: String,
    /// What the file is for — a backup and a scene export are both `.svd`.
    pub role: fantom_core::role::Role,
    pub status: FileStatus,
    /// Why a file is `Invalid`, or what was odd about a valid one.
    pub problems: Vec<String>,
    pub asset_count: i64,
    pub sample_count: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FileStatus {
    Ok,
    Invalid,
}

impl FileStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Ok => "ok",
            Self::Invalid => "invalid",
        }
    }

    pub fn parse(s: &str) -> Self {
        match s {
            "invalid" => Self::Invalid,
            _ => Self::Ok,
        }
    }
}

/// A row in the library list.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Asset {
    pub id: i64,
    pub kind: AssetKind,
    /// The editable, device-facing name — what an export would write.
    pub fantom_name: String,
    /// The name as first imported, kept as history.
    pub imported_name: String,
    pub note: String,
    /// The FANTOM scene memo. Preserved, not edited, in v1.
    pub memo: String,
    /// Sound engine label, for tones and for a scene's dominant engine.
    pub engine: String,
    pub detail: AssetDetail,
    /// Whether this came out of one of the user's files, or ships with the instrument.
    #[serde(default = "user_origin")]
    pub origin: Origin,
    pub created_at: i64,
    pub archived_at: Option<i64>,
    pub tags: Vec<String>,
    /// Every source this asset was seen in, in import order.
    pub sources: Vec<AssetSource>,
}

fn user_origin() -> Origin {
    Origin::User
}

/// A row in a list: an [`Asset`] without the parts a list never reads.
///
/// A scene's detail runs to several kilobytes of zone parameters and requirements, and a library
/// lists thousands of rows, so a list carries only what a row, a search note and a selection's
/// first paint need. [`Asset`], from `get_asset`, is the full record.
#[derive(Debug, Clone, Serialize, Deserialize)]
///
/// What is empty is left off the wire and read back as empty, which is most of a tone row: a
/// built-in sound has no note, memo, tag or source, and its imported name is its name.
pub struct AssetRow {
    pub id: i64,
    pub kind: AssetKind,
    pub fantom_name: String,
    /// Empty when it is the same as `fantom_name`.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub imported_name: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub note: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub memo: String,
    pub engine: String,
    pub detail: RowDetail,
    pub origin: Origin,
    pub archived_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sources: Vec<AssetSource>,
}

/// What a list row reads from an asset's detail.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum RowDetail {
    Scene(SceneRow),
    Tone(ToneRow),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SceneRow {
    pub color: Option<u8>,
    /// The zones that were ever set up. Unused ones are not listed: a row never names them.
    pub zones: Vec<ZoneRow>,
    /// What the scene needs installed, factory banks excluded.
    pub external_refs: Vec<String>,
    pub requirements: RowRequirements,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RowRequirements {
    pub wave_expansions: Vec<WaveRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WaveRow {
    pub id: u16,
    pub product: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ZoneRow {
    pub number: u8,
    pub state: String,
    pub tone: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToneRow {
    pub engine: String,
    pub bank: Option<String>,
    pub address: Option<fantom_core::model::ToneAddress>,
    pub category: Option<String>,
}

impl From<Asset> for AssetRow {
    fn from(asset: Asset) -> Self {
        let detail = match asset.detail {
            AssetDetail::Scene(scene) => RowDetail::Scene(SceneRow {
                color: scene.color,
                zones: scene
                    .zones
                    .into_iter()
                    .filter(|zone| zone.state != "unused")
                    .map(|zone| ZoneRow {
                        number: zone.number,
                        state: zone.state,
                        tone: zone.tone,
                    })
                    .collect(),
                external_refs: scene.external_refs,
                requirements: RowRequirements {
                    wave_expansions: scene
                        .requirements
                        .wave_expansions
                        .into_iter()
                        .map(|wave| WaveRow {
                            id: wave.id,
                            product: wave.product,
                        })
                        .collect(),
                },
            }),
            AssetDetail::Tone(tone) => RowDetail::Tone(ToneRow {
                engine: tone.engine,
                bank: tone.bank,
                address: tone.address,
                category: tone.category,
            }),
        };
        Self {
            id: asset.id,
            kind: asset.kind,
            imported_name: if asset.imported_name == asset.fantom_name {
                String::new()
            } else {
                asset.imported_name
            },
            fantom_name: asset.fantom_name,
            note: asset.note,
            memo: asset.memo,
            engine: asset.engine,
            detail,
            origin: asset.origin,
            archived_at: asset.archived_at,
            tags: asset.tags,
            sources: asset.sources,
        }
    }
}

/// The scenes that play one tone, named for the pane that lists them.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UsedIn {
    /// How many scenes play it, of which `scenes` lists the first few.
    pub total: usize,
    pub scenes: Vec<UsedInScene>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UsedInScene {
    pub id: i64,
    pub name: String,
    /// 1-based, the zones of this scene that play the tone.
    pub zones: Vec<u8>,
}

/// Where one asset came from. The same asset can appear in several sources at once.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssetSource {
    pub source_id: i64,
    pub source_name: String,
    pub file_id: i64,
    pub file_name: String,
    pub slot: i64,
    pub area: String,
    pub name_at_import: String,
}

/// Kind-specific payload, stored as JSON so the shape can grow without a migration.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum AssetDetail {
    Scene(SceneDetail),
    Tone(ToneDetail),
}

impl AssetDetail {
    /// A one-line summary for the list row.
    pub fn summary(&self) -> String {
        match self {
            Self::Scene(s) => format!(
                "{:.2} BPM · {} zone{}",
                s.bpm,
                s.active_zones,
                if s.active_zones == 1 { "" } else { "s" }
            ),
            Self::Tone(t) => {
                if t.area.is_empty() {
                    t.engine.clone()
                } else {
                    format!("{} · {}", t.engine, t.area)
                }
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SceneDetail {
    pub bpm: f32,
    pub level: u8,
    /// Scene icon colour, 0..=15 (the panel's colours 1..=16). Absent on rows written before it
    /// was read; [`crate::rescan::scene_names`] fills it.
    #[serde(default)]
    pub color: Option<u8>,
    /// Zones with their KBD switch on.
    pub active_zones: usize,
    pub zones: Vec<ZoneDetail>,
    /// Distinct engines the scene's playing zones call for.
    pub engines: Vec<String>,
    /// Keyboard switch groups this scene configures; empty when it leaves them at the default.
    pub groups: Vec<KeyboardGroupDetail>,
    /// Bundled user tones this scene needs, by resolved name.
    pub user_tones: Vec<String>,
    /// Zones pointing at content that has to be installed before the scene plays as its author
    /// heard it — expansions and the modelled banks.
    ///
    /// Stored as every external reference the scene makes, factory ones included; the two are told
    /// apart when the asset is read, so a catalog written before this split still answers.
    pub external_refs: Vec<String>,
    /// Zones pointing at content every FANTOM ships with — the preset banks. A dependency, but not
    /// one anybody has to act on, which is why it is kept apart from `external_refs`.
    #[serde(default)]
    pub factory_refs: Vec<String>,
    /// Everything this scene needs from wherever it is loaded, decided from the bytes.
    ///
    /// Defaulted so a catalog written before requirements existed still reads; those assets get
    /// theirs the next time their source is imported.
    #[serde(default)]
    pub requirements: Requirements,
}

/// A saved set of zone switches the player recalls from a pad.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KeyboardGroupDetail {
    pub number: u8,
    /// 1-based zone numbers this group switches on.
    pub zones: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ZoneDetail {
    pub number: u8,
    pub enabled: bool,
    pub muted: bool,
    /// Why this zone sounds or does not: `on`, `muted`, `grouped`, `off`, or `unused`.
    pub state: String,
    /// Keyboard groups that switch this zone on, if any.
    pub groups: Vec<u8>,
    pub engine: String,
    pub bank: String,
    pub tone: String,
    pub msb: u8,
    pub lsb: u8,
    pub pc: u8,
    pub key_low: u8,
    pub key_high: u8,
    pub velocity_low: u8,
    pub velocity_high: u8,
    pub level: u8,
    pub pan: i8,
    pub transpose: i8,
    pub octave: i8,
    pub midi_channel: u8,
    pub arpeggio: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToneDetail {
    pub engine: String,
    /// Four-byte SVD area tag the record lives in.
    pub area: String,
    pub index: usize,
    /// The bank it sits in, for a sound that is the instrument's rather than a record in a file.
    #[serde(default)]
    pub bank: Option<String>,
    /// The address a zone selects it by — a built-in sound is only ever reached this way.
    #[serde(default)]
    pub address: Option<fantom_core::model::ToneAddress>,
    /// Roland's category for a built-in sound, e.g. `35:Synth Brass`.
    #[serde(default)]
    pub category: Option<String>,
    /// Which model of its engine family this is — `MODEL` and `ACB` records each carry one.
    ///
    /// Defaulted so a catalog written before the selector was decoded still reads; those tones
    /// get theirs the next time their source is imported.
    #[serde(default)]
    pub model_id: Option<u32>,
    /// The samples, multisamples, and expansions this tone plays. See [`SceneDetail::requirements`].
    #[serde(default)]
    pub requirements: Requirements,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Tag {
    pub name: String,
    pub count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Song {
    pub id: i64,
    pub title: String,
    pub artist: String,
    /// Performance key, which is often not the original's.
    pub song_key: String,
    pub notes: String,
    pub created_at: i64,
    pub links: Vec<SongLink>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SongLink {
    pub asset_id: i64,
    pub asset_name: String,
    pub asset_kind: AssetKind,
    pub note: String,
}

/// What the library list was asked for.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Query {
    /// Matched against the current name, the imported name, and the note.
    #[serde(default)]
    pub search: String,
    #[serde(default)]
    pub kind: Option<AssetKind>,
    #[serde(default)]
    pub source_id: Option<i64>,
    /// Narrower than `source_id`: one file within a source.
    #[serde(default)]
    pub file_id: Option<i64>,
    #[serde(default)]
    pub song_id: Option<i64>,
    /// An asset must carry every tag listed.
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub include_archived: bool,
    #[serde(default)]
    pub limit: Option<i64>,
    /// Sound engines to keep, by their label — `MODEL`, `ZEN-Core`, `ACB`. Empty keeps every one.
    #[serde(default)]
    pub engines: Vec<String>,
    /// Models and expansions to keep, as [`crate::facet`] names them. Empty keeps every one.
    #[serde(default)]
    pub models: Vec<String>,
    /// Keep only the instrument's own sounds, or only what the user's files carry.
    #[serde(default)]
    pub origin: Option<Origin>,
    /// Keep only what plays anywhere, or only what asks for something first.
    #[serde(default)]
    pub plays: Option<Plays>,
    /// Omit scenes and tones that need a bundled expansion not installed on this instrument.
    #[serde(default)]
    pub hide_uninstalled_expansions: bool,
    /// Keep only tones no scene plays, or only those some scene does. Scenes are never narrowed.
    #[serde(default)]
    pub used_by: Option<UsedBy>,
}

impl Query {
    /// Whether the rows SQL chose still have to be trimmed in Rust. Engines, models, origin and
    /// what a row plays are looked up in SQL; what the inventory holds and which scenes play a tone
    /// are not, so a limit has to wait for them.
    pub fn trims_after_select(&self) -> bool {
        self.hide_uninstalled_expansions || self.used_by.is_some()
    }
}

/// Where an asset came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Origin {
    /// The instrument ships with it; no file in the library carries it.
    Factory,
    /// It came out of one of the user's imported files.
    User,
}

impl Origin {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Factory => "factory",
            Self::User => "user",
        }
    }

    pub fn parse(s: &str) -> Self {
        match s {
            "factory" => Self::Factory,
            _ => Self::User,
        }
    }
}

/// Whether a scene plays a tone, as [`crate::links`] reads it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UsedBy {
    Any,
    /// No scene plays it.
    Unused,
    /// At least one scene does.
    Used,
}

/// What an asset asks of the instrument it is loaded onto.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Plays {
    /// Preset banks alone, and no bundled user tones: it plays anywhere, as it was heard.
    FactoryOnly,
    /// Needs something of the user's, or an expansion that has to be installed.
    NeedsYours,
}

/// Whether an asset sounds on the instrument as it stands, by what its expansions are doing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LoadState {
    /// Every expansion it needs is loaded, or it needs none.
    Plays,
    /// It needs expansions the player owns but has not loaded.
    Loadable,
    /// It needs an expansion the player has not bought.
    Missing,
}

/// An expansion an asset needs, and what the player holds of it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NeededCode {
    pub code: String,
    pub holding: fantom_core::requirements::Holding,
}

/// Whether an asset plays as the inventory stands, and the expansions that decide it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoadInfo {
    pub kind: AssetKind,
    pub state: LoadState,
    pub codes: Vec<NeededCode>,
    /// The asset is archived, so lists that hide archived assets leave it out of their counts.
    #[serde(default)]
    pub archived: bool,
}

/// One value a facet can take, and how many assets in scope take it.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Facet {
    pub value: String,
    pub count: i64,
}

/// What the current scope can be narrowed by, and by how much.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Facets {
    pub engines: Vec<Facet>,
    pub models: Vec<Facet>,
    pub origins: Vec<Facet>,
    pub plays: Vec<Facet>,
}

/// What one import did, reported back so nothing is silently dropped.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportReport {
    pub source_id: i64,
    pub source_name: String,
    pub files_imported: usize,
    /// Files already present in this source, byte for byte.
    pub files_skipped: usize,
    pub files_invalid: usize,
    pub scenes_added: usize,
    pub tones_added: usize,
    /// Assets that consolidated onto an existing library item.
    pub assets_consolidated: usize,
    pub samples_catalogued: usize,
    /// Anything the user should see: an unreadable file, a checksum problem, a skipped record.
    pub warnings: Vec<String>,
}

/// One expansion in the workspace's inventory.
///
/// The list is the bundled catalogs plus whatever else has been recorded, so an expansion nobody
/// owns still appears — that is what makes it selectable in the first place.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExpansionEntry {
    /// Product code: `EXZ007`, `EXSN01`, `JP8`.
    pub code: String,
    /// What kind of expansion it is, for a list that groups them.
    pub family: Family,
    /// The engine that plays it, when a catalog says. Empty for a code nothing here can place.
    pub engine: String,
    /// How many sounds the bundled catalog carries for it; zero when there is no catalog.
    pub sounds: usize,
    /// How far it has got towards playing: unowned, owned, or loaded into a slot.
    pub state: Holding,
    /// Whether this build carries a catalog of its sounds. A code recorded by hand does not.
    pub catalogued: bool,
}
