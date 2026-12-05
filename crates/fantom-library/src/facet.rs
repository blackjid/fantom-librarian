//! What a list of assets can be narrowed by, beyond its scope and its tags.
//!
//! Three questions, asked of one asset: which engine is it, or does it play; which model or
//! expansion; and does it need anything the instrument does not already have. A scene answers from
//! the banks its zones point at, a tone from the record it is.
//!
//! The vocabulary is decided here, in Rust, from the stored detail. SQL never re-derives it: each
//! asset's answers are written once into `asset_facets` by [`index_pending`], and queries narrow
//! and count by looking those rows up. So there is one definition, and a library of thousands of
//! assets is not re-read in full every time the picker opens.

use fantom_core::model::{model_label, ToneType};
use fantom_core::requirements::{is_factory_bank, ExpansionInventory, Holding};

use rusqlite::OptionalExtension;

use crate::model::{
    Asset, AssetDetail, Facet, Facets, LoadInfo, LoadState, NeededCode, Plays, Query,
};
use crate::workspace::Workspace;
use crate::Result;

/// Bumped when what [`engines_of`], [`models_of`] or [`plays_of`] answer changes, so a catalog
/// indexed by an older build is indexed again on open.
const INDEX_VERSION: &str = "1";

/// The value `asset_facets` stores for a [`Plays`], and the one the front end filters by.
pub fn plays_label(plays: Plays) -> &'static str {
    match plays {
        Plays::FactoryOnly => "factory-only",
        Plays::NeedsYours => "needs-yours",
    }
}

/// Write the facet rows of every asset that has none current. Cheap when there is nothing to do,
/// so every read that narrows by a facet calls it first.
pub fn index_pending(ws: &Workspace) -> Result<()> {
    let db = ws.db();
    let stamp: Option<String> = db
        .query_row(
            "SELECT value FROM meta WHERE key = 'facet_index'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    let current = stamp.as_deref() == Some(INDEX_VERSION);
    if current {
        let pending: bool = db.query_row(
            "SELECT EXISTS (SELECT 1 FROM assets WHERE facets_ok = 0)",
            [],
            |row| row.get(0),
        )?;
        if !pending {
            return Ok(());
        }
    }

    let tx = db.unchecked_transaction()?;
    if !current {
        tx.execute_batch("DELETE FROM asset_facets; UPDATE assets SET facets_ok = 0")?;
    }
    let pending: Vec<Asset> = {
        let mut stmt = tx.prepare(
            "SELECT id, kind, fantom_name, imported_name, note, memo, engine, detail,
                    created_at, archived_at, origin
               FROM assets WHERE facets_ok = 0",
        )?;
        let rows = stmt.query_map([], |row| Ok(crate::catalog::row_to_asset(row)))?;
        rows.collect::<rusqlite::Result<_>>()?
    };
    {
        let mut clear = tx.prepare_cached("DELETE FROM asset_facets WHERE asset_id = ?1")?;
        let mut add = tx.prepare_cached(
            "INSERT INTO asset_facets (asset_id, facet, value) VALUES (?1, ?2, ?3)",
        )?;
        let mut done = tx.prepare_cached("UPDATE assets SET facets_ok = 1 WHERE id = ?1")?;
        for asset in &pending {
            clear.execute([asset.id])?;
            for engine in engines_of(asset) {
                add.execute(rusqlite::params![asset.id, "engine", engine])?;
            }
            for model in models_of(asset) {
                add.execute(rusqlite::params![asset.id, "model", model])?;
            }
            if let Some(plays) = plays_of(asset) {
                add.execute(rusqlite::params![asset.id, "plays", plays_label(plays)])?;
            }
            done.execute([asset.id])?;
        }
    }
    tx.execute(
        "INSERT INTO meta (key, value) VALUES ('facet_index', ?1)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        [INDEX_VERSION],
    )?;
    tx.commit()?;
    Ok(())
}

/// The types an asset is, or plays.
///
/// A tone is one. A scene is every type its played zones reach, not just the first of them: it is
/// the same asset under each, and a scene that opens on a ZEN-Core zone is no less a way to find
/// the MODEL bank its next zone plays.
pub fn engines_of(asset: &Asset) -> Vec<String> {
    match &asset.detail {
        AssetDetail::Scene(scene) => scene
            .engines
            .iter()
            .filter(|engine| is_named(engine))
            .cloned()
            .collect(),
        AssetDetail::Tone(_) => is_named(&asset.engine)
            .then(|| asset.engine.clone())
            .into_iter()
            .collect(),
    }
}

/// A scene whose zones name no type at all stores `—`; that is not something to filter by.
fn is_named(engine: &str) -> bool {
    !engine.is_empty() && engine != "—"
}

/// The models and expansions an asset is, or plays: `MODEL JP8`, `SN-AP EXSN01`, `ZEN-Core PR-A`.
///
/// A tone is one model — the record says which. A scene is however many its zones reach for.
pub fn models_of(asset: &Asset) -> Vec<String> {
    match &asset.detail {
        // A built-in sound is its bank; a record in a file is whichever model it was saved from.
        AssetDetail::Tone(tone) => tone
            .bank
            .as_ref()
            .map(|bank| format!("{} {bank}", tone.engine))
            .or_else(|| tone.model_id.map(|id| model_name(&tone.engine, id)))
            .into_iter()
            .collect(),
        AssetDetail::Scene(scene) => {
            let mut out: Vec<String> = Vec::new();
            // Both lists: a filter for `ZEN-Core PR-A` is as good a way to find a scene as one for
            // `MODEL JP8`, and which list a reference sits in is about acting on it, not finding it.
            for reference in scene.external_refs.iter().chain(&scene.factory_refs) {
                let bank = bank_of(reference);
                if !bank.is_empty() && !out.contains(&bank) {
                    out.push(bank);
                }
            }
            out
        }
    }
}

/// A tone's model, named the way a scene names the same bank — `MODEL JP8`.
///
/// A selector nobody has confirmed reads as its number: it is real and it tells two models apart,
/// which is what a filter needs, and inventing a name for it would not.
fn model_name(engine: &str, id: u32) -> String {
    match ToneType::parse(engine).and_then(|kind| model_label(kind, id)) {
        Some(model) => format!("{engine} {model}"),
        None => format!("{engine} #{id}"),
    }
}

/// Whether a bank value belongs to a type. A bank opens with the type that reaches it — `MODEL JP8`
/// — because that is how [`models_of`] builds it, and no type label carries a space.
fn is_bank_of(model: &str, engine: &str) -> bool {
    model
        .strip_prefix(engine)
        .is_some_and(|bank| bank.starts_with(' '))
}

/// The `ENGINE BANK` an external reference opens with, dropping the `PC nnn "name"` that follows.
fn bank_of(reference: &str) -> String {
    reference
        .split_once(" PC ")
        .map(|(bank, _)| bank)
        .unwrap_or(reference)
        .to_string()
}

/// Whether an asset plays anywhere as its author heard it, where that can be decided.
///
/// A scene can be: it names every bank its zones point at, and it lists the bundled user tones it
/// needs. A tone cannot — what a record plays is its samples and waves, which is the requirements
/// report's question, not this one.
pub fn plays_of(asset: &Asset) -> Option<Plays> {
    let AssetDetail::Scene(scene) = &asset.detail else {
        return None;
    };
    let needs_user_tone = !scene.user_tones.is_empty();
    let needs_expansion = scene
        .external_refs
        .iter()
        .any(|reference| !is_factory_bank(bank_label(reference)));
    Some(if needs_user_tone || needs_expansion {
        Plays::NeedsYours
    } else {
        Plays::FactoryOnly
    })
}

/// Whether an asset depends on a named expansion the instrument does not currently hold.
///
/// A tone can name an expansion through its own bank or the waves its partials use. A scene can
/// do the same through its zones. Unknown bank addresses remain visible: without a product code,
/// the inventory cannot honestly say whether they are installed.
///
/// Owning it does not count: this filter is about what plays right now, and it asks the inventory
/// the same question a requirement's verdict asks first.
pub fn needs_uninstalled_expansion(asset: &Asset, held: &ExpansionInventory) -> bool {
    expansion_codes(asset)
        .into_iter()
        .any(|code| !held.is_installed(code))
}

/// What an asset's expansions say about playing it now. A user tone a scene needs is not weighed
/// here: it travels with the file.
///
/// The one rule behind every dot and every "needs" line: the codes are the asset's own, each with
/// what the inventory holds for it.
pub fn load_info(asset: &Asset, held: &ExpansionInventory) -> LoadInfo {
    let mut codes: Vec<NeededCode> = Vec::new();
    for code in expansion_codes(asset) {
        if !codes.iter().any(|seen| seen.code == code) {
            codes.push(NeededCode {
                code: code.to_string(),
                holding: held.holding(code),
            });
        }
    }
    let missing = || {
        codes
            .iter()
            .filter(|needed| needed.holding != Holding::Loaded)
    };
    let state = if missing().next().is_none() {
        LoadState::Plays
    } else if missing().all(|needed| needed.holding == Holding::Owned) {
        LoadState::Loadable
    } else {
        LoadState::Missing
    };
    LoadInfo {
        kind: asset.kind,
        state,
        codes,
        archived: asset.archived_at.is_some(),
    }
}

pub fn load_state(asset: &Asset, held: &ExpansionInventory) -> LoadState {
    load_info(asset, held).state
}

fn expansion_codes(asset: &Asset) -> Vec<&str> {
    let (mut codes, requirements): (Vec<&str>, Option<_>) = match &asset.detail {
        AssetDetail::Tone(tone) => (
            tone.bank.iter().map(String::as_str).collect(),
            Some(&tone.requirements),
        ),
        AssetDetail::Scene(scene) => (
            scene
                .external_refs
                .iter()
                .map(|reference| bank_label(reference))
                .collect(),
            Some(&scene.requirements),
        ),
    };
    if let Some(requirements) = requirements {
        codes.extend(
            requirements
                .banks
                .iter()
                .filter_map(|bank| bank.bank.as_deref()),
        );
        codes.extend(
            requirements
                .wave_expansions
                .iter()
                .filter_map(|wave| wave.product.as_deref()),
        );
    }
    codes.retain(|code| fantom_core::expansions::is_product(code));
    codes
}

/// Whether a stored reference names content every FANTOM ships with, rather than something that
/// has to be installed.
///
/// The reference is text by the time a catalog holds it, so this is where the string is turned back
/// into the question [`fantom_core::requirements::BankRequirement::is_factory`] answers from typed
/// data. One reader, so a browse filter, a detail pane and a requirements report cannot disagree.
pub fn is_factory_ref(reference: &str) -> bool {
    is_factory_bank(bank_label(reference))
}

/// The bank alone — `PR-A`, `JP8` — out of an `ENGINE BANK PC nnn` reference.
fn bank_label(reference: &str) -> &str {
    let bank = reference
        .split_once(" PC ")
        .map(|(bank, _)| bank)
        .unwrap_or(reference);
    bank.split_once(' ').map(|(_, bank)| bank).unwrap_or(bank)
}

/// Whether an asset survives the facets a query sets. An empty facet asks nothing.
pub fn matches(asset: &Asset, query: &Query) -> bool {
    if !query.engines.is_empty()
        && !engines_of(asset)
            .iter()
            .any(|engine| query.engines.contains(engine))
    {
        return false;
    }
    if !query.models.is_empty() {
        let models = models_of(asset);
        if !models.iter().any(|model| query.models.contains(model)) {
            return false;
        }
    }
    if let Some(wanted) = query.origin {
        if asset.origin != wanted {
            return false;
        }
    }
    if let Some(wanted) = query.plays {
        if plays_of(asset) != Some(wanted) {
            return false;
        }
    }
    true
}

/// Every value these assets take, most used first, so the sidebar can offer them with their counts.
///
/// `banks_within` confines the bank tally to the types named in it; empty counts every bank. One
/// asset reaches banks across types — a scene is whatever its zones point at — so the bank a type
/// owns cannot be decided by which assets are in hand, only by the bank itself.
pub fn tally(assets: &[Asset], banks_within: &[String]) -> Facets {
    let mut engines = Tally::default();
    let mut models = Tally::default();
    let mut origins = Tally::default();
    let mut plays = Tally::default();
    for asset in assets {
        for engine in engines_of(asset) {
            engines.add(engine);
        }
        for model in models_of(asset) {
            if banks_within.is_empty()
                || banks_within.iter().any(|engine| is_bank_of(&model, engine))
            {
                models.add(model);
            }
        }
        origins.add(asset.origin.as_str().to_string());
        if let Some(needs) = plays_of(asset) {
            plays.add(plays_label(needs).to_string());
        }
    }
    Facets {
        engines: engines.into_facets(),
        models: models.into_facets(),
        origins: origins.into_facets(),
        plays: plays.into_facets(),
    }
}

/// Counts in first-seen order, so a tie never reshuffles the sidebar between two loads.
#[derive(Default)]
struct Tally(Vec<Facet>);

impl Tally {
    fn add(&mut self, value: String) {
        match self.0.iter_mut().find(|facet| facet.value == value) {
            Some(facet) => facet.count += 1,
            None => self.0.push(Facet { value, count: 1 }),
        }
    }

    fn into_facets(mut self) -> Vec<Facet> {
        self.0
            .sort_by(|a, b| b.count.cmp(&a.count).then(a.value.cmp(&b.value)));
        self.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{AssetKind, Origin, SceneDetail, ToneDetail};

    fn scene(user_tones: &[&str], refs: &[&str]) -> Asset {
        asset(AssetDetail::Scene(SceneDetail {
            bpm: 120.0,
            level: 100,
            color: None,
            active_zones: 1,
            zones: Vec::new(),
            engines: Vec::new(),
            groups: Vec::new(),
            user_tones: user_tones.iter().map(|t| t.to_string()).collect(),
            external_refs: refs.iter().map(|r| r.to_string()).collect(),
            factory_refs: Vec::new(),
            requirements: Default::default(),
        }))
    }

    fn tone(engine: &str, model_id: Option<u32>) -> Asset {
        let mut asset = asset(AssetDetail::Tone(ToneDetail {
            engine: engine.into(),
            area: "MDLa".into(),
            index: 0,
            bank: None,
            address: None,
            category: None,
            model_id,
            requirements: Default::default(),
        }));
        asset.engine = engine.into();
        asset.kind = AssetKind::Tone;
        asset
    }

    fn asset(detail: AssetDetail) -> Asset {
        Asset {
            id: 1,
            kind: AssetKind::Scene,
            fantom_name: "x".into(),
            imported_name: "x".into(),
            note: String::new(),
            memo: String::new(),
            engine: "ZEN-Core".into(),
            detail,
            origin: Origin::User,
            created_at: 0,
            archived_at: None,
            tags: Vec::new(),
            sources: Vec::new(),
        }
    }

    #[test]
    fn a_scene_offers_the_banks_its_zones_point_at() {
        let scene = scene(
            &[],
            &[
                "MODEL JP8 PC 010",
                "MODEL JP8 PC 011",
                "ZEN-Core PR-A PC 060 \"Ac Pop Piano 1\"",
            ],
        );
        // One entry per bank, however many zones reach for it, in the order first played.
        assert_eq!(models_of(&scene), ["MODEL JP8", "ZEN-Core PR-A"]);
    }

    #[test]
    fn a_scene_is_found_under_every_type_it_plays() {
        let mut mixed = scene(&[], &["MODEL JP8 PC 010", "ZEN-Core PR-A PC 060"]);
        if let AssetDetail::Scene(detail) = &mut mixed.detail {
            detail.engines = vec!["ZEN-Core".into(), "MODEL".into()];
        }
        assert_eq!(engines_of(&mixed), ["ZEN-Core", "MODEL"]);
        assert!(matches(
            &mixed,
            &Query {
                engines: vec!["MODEL".into()],
                ..Default::default()
            }
        ));
    }

    /// The bug this guards: a scene reaches banks across types, so counting the banks of the
    /// assets a type leaves would offer `ZEN-Core PR-A` under `MODEL`.
    #[test]
    fn a_chosen_type_is_offered_only_its_own_banks() {
        let mut mixed = scene(&[], &["MODEL JP8 PC 010", "ZEN-Core PR-A PC 060"]);
        if let AssetDetail::Scene(detail) = &mut mixed.detail {
            detail.engines = vec!["MODEL".into(), "ZEN-Core".into()];
        }
        let assets = [mixed];

        let whole = tally(&assets, &[]);
        assert_eq!(values(&whole.models), ["MODEL JP8", "ZEN-Core PR-A"]);

        let within = tally(&assets, &["MODEL".to_string()]);
        assert_eq!(values(&within.models), ["MODEL JP8"]);
    }

    fn values(facets: &[Facet]) -> Vec<&str> {
        facets.iter().map(|facet| facet.value.as_str()).collect()
    }

    #[test]
    fn a_scene_plays_once_its_expansion_is_loaded_and_waits_on_one_that_is_owned() {
        let needs = scene(&[], &["SN-AP EXSN01 PC 001"]);
        let mut held = ExpansionInventory::default();
        assert_eq!(load_state(&needs, &held), LoadState::Missing);
        held.record("EXSN01", Holding::Owned);
        assert_eq!(load_state(&needs, &held), LoadState::Loadable);
        held.record("EXSN01", Holding::Loaded);
        assert_eq!(load_state(&needs, &held), LoadState::Plays);
        assert_eq!(load_state(&scene(&[], &[]), &held), LoadState::Plays);
    }

    #[test]
    fn the_codes_that_decide_a_state_come_with_what_is_held() {
        let needs = scene(
            &[],
            &[
                "SN-AP EXSN01 PC 001",
                "SN-AP EXSN01 PC 002",
                "SN-AP EXSN02 PC 001",
            ],
        );
        let mut held = ExpansionInventory::default();
        held.record("EXSN01", Holding::Loaded);
        held.record("EXSN02", Holding::Owned);
        let info = load_info(&needs, &held);
        assert_eq!(info.state, LoadState::Loadable);
        let codes: Vec<_> = info
            .codes
            .iter()
            .map(|needed| (needed.code.as_str(), needed.holding))
            .collect();
        // One entry per code, however many zones reach for it.
        assert_eq!(
            codes,
            [("EXSN01", Holding::Loaded), ("EXSN02", Holding::Owned)]
        );

        // A tone answers by the same rule, through its bank.
        let mut sound = tone("ZEN-Core", None);
        if let AssetDetail::Tone(detail) = &mut sound.detail {
            detail.bank = Some("EXSN03".into());
        }
        assert_eq!(load_info(&sound, &held).state, LoadState::Missing);
    }

    #[test]
    fn a_built_in_sound_is_named_by_its_bank() {
        let mut sound = tone("ZEN-Core", None);
        if let AssetDetail::Tone(detail) = &mut sound.detail {
            detail.bank = Some("PR-A".into());
        }
        sound.origin = Origin::Factory;
        assert_eq!(models_of(&sound), ["ZEN-Core PR-A"]);
    }

    #[test]
    fn a_tone_offers_the_model_its_record_names() {
        // A confirmed selector reads as the bank a scene would call it by.
        assert_eq!(models_of(&tone("MODEL", Some(7))), ["MODEL JP8"]);
        assert_eq!(models_of(&tone("MODEL", Some(9))), ["MODEL JU106"]);
        assert_eq!(models_of(&tone("ACB", Some(0x1007))), ["ACB JU106"]);
        // An unknown one still tells its model from another, by number.
        assert_eq!(models_of(&tone("MODEL", Some(3))), ["MODEL #3"]);
        // Every other engine is one model, and says nothing.
        assert!(models_of(&tone("ZEN-Core", None)).is_empty());
    }

    #[test]
    fn a_scene_plays_anywhere_only_when_it_asks_for_nothing() {
        // Preset banks alone, and nothing bundled.
        assert_eq!(
            plays_of(&scene(&[], &["ZEN-Core PR-A PC 060", "Drum CMN PC 001"])),
            Some(Plays::FactoryOnly)
        );
        // An expansion has to be installed, so the scene is not self-sufficient.
        assert_eq!(
            plays_of(&scene(&[], &["SN-AP EXSN01 PC 002"])),
            Some(Plays::NeedsYours)
        );
        // Neither is one that needs a tone out of the user bank.
        assert_eq!(
            plays_of(&scene(&["Sledgehammer Sha"], &["ZEN-Core PR-A PC 060"])),
            Some(Plays::NeedsYours)
        );
        // A tone is user memory whatever it plays; the question does not apply to it.
        assert_eq!(plays_of(&tone("MODEL", Some(7))), None);
    }

    #[test]
    fn an_unconfirmed_bank_keeps_its_raw_label() {
        // `BankRequirement::label` writes `LSB 72` where the mapping is unknown; that is a bank
        // like any other here, and must not be read as the factory's.
        let scene = scene(&[], &["EXSN LSB 72 PC 003"]);
        assert_eq!(models_of(&scene), ["EXSN LSB 72"]);
        assert_eq!(plays_of(&scene), Some(Plays::NeedsYours));
    }
}
