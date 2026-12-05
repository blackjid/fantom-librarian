//! Which library tone each zone of a scene plays.
//!
//! A zone holds an address and a name, not an asset id, so the link is worked out here and never
//! stored. An answer is only [`Confidence::Exact`] when the address and the catalog agree;
//! otherwise it is [`Confidence::Probable`] or [`Confidence::Unresolved`], never a confident
//! wrong tone.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, OnceLock};

use fantom_core::address;
use fantom_core::expansions;
use serde::{Deserialize, Serialize};

use crate::model::{AssetDetail, SceneDetail, ZoneDetail};
use crate::workspace::Workspace;
use crate::Result;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Confidence {
    /// The address names exactly this tone.
    Exact,
    /// A best match: found by name, or the address is ambiguous.
    Probable,
    /// Nothing in the library fits; show the raw address.
    Unresolved,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ZoneLink {
    pub scene_id: i64,
    /// 1-based, as [`crate::model::ZoneDetail::number`].
    pub zone: u8,
    pub tone_id: Option<i64>,
    pub confidence: Confidence,
    /// The tone is archived. A live tone with the same match always wins over an archived one.
    #[serde(default)]
    pub archived: bool,
}

/// Every non-archived scene's played zones.
pub fn zone_links(ws: &Workspace) -> Result<Vec<ZoneLink>> {
    Ok(index(ws)?.all().to_vec())
}

/// One scene's played zones, archived or not.
pub fn zones_of(ws: &Workspace, scene_id: i64) -> Result<Vec<ZoneLink>> {
    let index = index(ws)?;
    let json: Option<String> = ws
        .db()
        .query_row("SELECT detail FROM assets WHERE id = ?1", [scene_id], |r| {
            r.get(0)
        })
        .ok();
    Ok(json
        .map(|json| index.resolver.scene(scene_id, &json))
        .unwrap_or_default())
}

/// The zones, across scenes, that link to this tone, probable ones included so they can be listed.
pub fn scenes_using(ws: &Workspace, tone_id: i64) -> Result<Vec<ZoneLink>> {
    Ok(index(ws)?
        .all()
        .iter()
        .filter(|link| link.tone_id == Some(tone_id))
        .cloned()
        .collect())
}

/// How many scenes play each tone for certain. A probable link is a guess, so it is not a use.
pub fn use_counts(ws: &Workspace) -> Result<Arc<HashMap<i64, usize>>> {
    Ok(index(ws)?.counts().clone())
}

/// What every link answer is computed from, kept until the catalog next changes.
///
/// The generation is the connection's own count of rows changed, so an import, rescan, archive or
/// rename each retire it without anyone having to remember to. A rolled-back transaction leaves
/// the count where it was, which is safe only because no link answer is computed inside one.
pub(crate) struct Index {
    resolver: Resolver,
    all: OnceLock<Vec<ZoneLink>>,
    counts: OnceLock<Arc<HashMap<i64, usize>>>,
}

impl Index {
    fn all(&self) -> &[ZoneLink] {
        self.all.get_or_init(|| self.resolver.all())
    }

    fn counts(&self) -> &Arc<HashMap<i64, usize>> {
        self.counts.get_or_init(|| {
            let mut seen: HashSet<(i64, i64)> = HashSet::new();
            let mut counts: HashMap<i64, usize> = HashMap::new();
            for link in self.all() {
                if let (Some(tone), Confidence::Exact) = (link.tone_id, link.confidence) {
                    if seen.insert((tone, link.scene_id)) {
                        *counts.entry(tone).or_default() += 1;
                    }
                }
            }
            Arc::new(counts)
        })
    }
}

fn index(ws: &Workspace) -> Result<Arc<Index>> {
    let generation = ws.db().total_changes();
    let mut slot = ws.link_cache().lock().unwrap_or_else(|e| e.into_inner());
    if let Some((at, index)) = slot.as_ref() {
        if *at == generation {
            return Ok(index.clone());
        }
    }
    let index = Arc::new(Index {
        resolver: Resolver::load(ws)?,
        all: OnceLock::new(),
        counts: OnceLock::new(),
    });
    *slot = Some((generation, index.clone()));
    Ok(index)
}

/// A user tone as a file holds it: its id and the name it had there.
struct Held {
    id: i64,
    name: String,
    archived: bool,
}

/// The catalog tables a zone is looked up in.
struct Resolver {
    live_scenes: Vec<(i64, String)>,
    factory: HashMap<String, (i64, bool)>,
    by_slot: HashMap<(i64, String, i64), Held>,
    by_name: HashMap<String, Vec<(i64, bool)>>,
    files_of: HashMap<i64, Vec<i64>>,
    /// Expansion products can share an address, so it only names a tone when one product answers.
    products: HashMap<(u8, u8, u8), Vec<&'static str>>,
}

impl Resolver {
    fn load(ws: &Workspace) -> Result<Self> {
        let db = ws.db();

        // Archived tones are kept so a scene that still uses one can show it; a live one wins.
        let mut factory: HashMap<String, (i64, bool)> = HashMap::new();
        let mut stmt = db.prepare(
            "SELECT id, identity_hash, archived_at IS NOT NULL FROM assets
              WHERE kind = 'tone' AND origin = 'factory'",
        )?;
        for row in stmt.query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, bool>(2)?,
            ))
        })? {
            let (id, identity, archived) = row?;
            match factory.get(&identity) {
                Some((_, false)) if archived => {}
                _ => {
                    factory.insert(identity, (id, archived));
                }
            }
        }

        let mut by_slot: HashMap<(i64, String, i64), Held> = HashMap::new();
        let mut stmt = db.prepare(
            "SELECT o.file_id, o.area, o.slot, a.id, o.name_at_import, a.archived_at IS NOT NULL
               FROM occurrences o JOIN assets a ON a.id = o.asset_id
              WHERE a.kind = 'tone' AND a.origin = 'user'",
        )?;
        for row in stmt.query_map([], |r| {
            Ok((
                (
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                ),
                Held {
                    id: r.get(3)?,
                    name: r.get(4)?,
                    archived: r.get(5)?,
                },
            ))
        })? {
            let (key, held) = row?;
            match by_slot.get(&key) {
                Some(live) if held.archived && !live.archived => {}
                _ => {
                    by_slot.insert(key, held);
                }
            }
        }

        let mut by_name: HashMap<String, Vec<(i64, bool)>> = HashMap::new();
        let mut stmt = db.prepare(
            "SELECT id, fantom_name, archived_at IS NOT NULL FROM assets
              WHERE kind = 'tone' AND origin = 'user'",
        )?;
        for row in stmt.query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, bool>(2)?,
            ))
        })? {
            let (id, name, archived) = row?;
            by_name.entry(name).or_default().push((id, archived));
        }

        let mut files_of: HashMap<i64, Vec<i64>> = HashMap::new();
        let mut stmt = db.prepare(
            "SELECT o.asset_id, o.file_id FROM occurrences o JOIN assets a ON a.id = o.asset_id
              WHERE a.kind = 'scene'",
        )?;
        for row in stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))? {
            let (scene, file) = row?;
            files_of.entry(scene).or_default().push(file);
        }

        let mut products: HashMap<(u8, u8, u8), Vec<&'static str>> = HashMap::new();
        for entry in expansions::all() {
            let a = entry.sound.address;
            let at = products.entry((a.msb, a.lsb, a.pc)).or_default();
            if !at.contains(&entry.product) {
                at.push(entry.product);
            }
        }

        let mut stmt = db.prepare(
            "SELECT id, detail FROM assets WHERE kind = 'scene' AND archived_at IS NULL",
        )?;
        let live_scenes = stmt
            .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        Ok(Self {
            live_scenes,
            factory,
            by_slot,
            by_name,
            files_of,
            products,
        })
    }

    fn all(&self) -> Vec<ZoneLink> {
        self.live_scenes
            .iter()
            .flat_map(|(id, json)| self.scene(*id, json))
            .collect()
    }

    fn scene(&self, scene_id: i64, json: &str) -> Vec<ZoneLink> {
        let Ok(AssetDetail::Scene(SceneDetail { zones, .. })) = serde_json::from_str(json) else {
            return Vec::new();
        };
        let files = self
            .files_of
            .get(&scene_id)
            .map(Vec::as_slice)
            .unwrap_or(&[]);
        zones
            .iter()
            .filter(|zone| zone.state != "unused")
            .map(|zone| {
                let (tone_id, confidence, archived) = self.zone(files, zone);
                ZoneLink {
                    scene_id,
                    zone: zone.number,
                    tone_id,
                    confidence,
                    archived,
                }
            })
            .collect()
    }

    fn zone(&self, files: &[i64], zone: &ZoneDetail) -> (Option<i64>, Confidence, bool) {
        let Some((spec, index)) = address::resolve(zone.msb, zone.lsb, zone.pc) else {
            return self.built_in(zone);
        };
        let area = String::from_utf8_lossy(&spec.tag).to_string();
        let mut hits: Vec<&Held> = Vec::new();
        for file in files {
            if let Some(held) = self.by_slot.get(&(*file, area.clone(), index as i64)) {
                if !hits.iter().any(|seen| seen.id == held.id) {
                    hits.push(held);
                }
            }
        }
        // A live tone at the address outranks an archived one.
        if hits.iter().any(|held| !held.archived) {
            hits.retain(|held| !held.archived);
        }
        // The name the file gave the record has to be the one the zone shows.
        let named: Vec<&&Held> = hits.iter().filter(|held| held.name == zone.tone).collect();
        match named.as_slice() {
            [one] if hits.len() == 1 => (Some(one.id), Confidence::Exact, one.archived),
            [first, ..] => (Some(first.id), Confidence::Probable, first.archived),
            [] => match self.by_name.get(&zone.tone) {
                Some(all) if zone.tone != "—" => {
                    let live: Vec<&(i64, bool)> = all.iter().filter(|(_, a)| !a).collect();
                    let pool = if live.is_empty() {
                        all.iter().collect()
                    } else {
                        live
                    };
                    match pool.as_slice() {
                        [(id, archived)] => (Some(*id), Confidence::Probable, *archived),
                        _ => (None, Confidence::Unresolved, false),
                    }
                }
                _ => (None, Confidence::Unresolved, false),
            },
        }
    }

    /// A built-in sound, by address. When one expansion product owns the address its own row is
    /// the answer; the unqualified identity is what rows seeded before products were named carry.
    fn built_in(&self, zone: &ZoneDetail) -> (Option<i64>, Confidence, bool) {
        let at = format!("{}/{}/{}", zone.msb, zone.lsb, zone.pc);
        let product = match self
            .products
            .get(&(zone.msb, zone.lsb, zone.pc))
            .map(Vec::as_slice)
        {
            Some([only]) => self.factory.get(&format!("factory:{only}/{at}")),
            _ => None,
        };
        match product.or_else(|| self.factory.get(&format!("factory:{at}"))) {
            Some((id, archived)) => (Some(*id), Confidence::Exact, *archived),
            None => (None, Confidence::Unresolved, false),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::SceneDetail;

    fn zone(number: u8, (msb, lsb, pc): (u8, u8, u8), name: &str) -> ZoneDetail {
        ZoneDetail {
            number,
            enabled: true,
            muted: false,
            state: "on".into(),
            groups: Vec::new(),
            engine: "ZEN-Core".into(),
            bank: "USER".into(),
            tone: name.to_string(),
            msb,
            lsb,
            pc,
            key_low: 0,
            key_high: 127,
            velocity_low: 1,
            velocity_high: 127,
            level: 100,
            pan: 0,
            transpose: 0,
            octave: 0,
            midi_channel: 1,
            arpeggio: false,
        }
    }

    struct Fixture {
        _tmp: tempfile::TempDir,
        ws: Workspace,
        tag: String,
    }

    /// Scene 1 lives in file 1; file 2 and 3 are other files. One user zone per `(pc, name)`.
    fn fixture(zones: &[(u8, &str)]) -> Fixture {
        let tmp = tempfile::tempdir().unwrap();
        let ws = Workspace::create(tmp.path().join("w")).unwrap();
        let spec = address::spec_for_tag(b"PATa").expect("ZEN-Core user bank");
        let tag = String::from_utf8_lossy(&spec.tag).to_string();
        ws.db()
            .execute_batch(
                "INSERT INTO sources (id, name, imported_at) VALUES (1, 's', 0);
                 INSERT INTO files (id, source_id, file_name, content_hash, size, stored_path, kind, status)
                   VALUES (1, 1, 'a', 'a', 0, '', 'svd', 'ok'), (2, 1, 'b', 'b', 0, '', 'svz', 'ok');",
            )
            .unwrap();
        let zones = zones
            .iter()
            .enumerate()
            .map(|(n, (pc, name))| zone(n as u8 + 1, (spec.msb, spec.lsb_first, *pc), name))
            .collect();
        let scene = SceneDetail {
            bpm: 120.0,
            level: 100,
            color: None,
            active_zones: 1,
            zones,
            engines: Vec::new(),
            groups: Vec::new(),
            user_tones: Vec::new(),
            external_refs: Vec::new(),
            factory_refs: Vec::new(),
            requirements: Default::default(),
        };
        let json = serde_json::to_string(&AssetDetail::Scene(scene)).unwrap();
        let fx = Fixture { _tmp: tmp, ws, tag };
        fx.asset(1, "scene", "Scene", &json, "user");
        fx.occurrence(1, 1, 0, "PRFa", "Scene");
        fx
    }

    impl Fixture {
        fn asset(&self, id: i64, kind: &str, name: &str, detail: &str, origin: &str) {
            self.ws
                .db()
                .execute(
                    "INSERT INTO assets (id, kind, identity_hash, fantom_name, imported_name, detail, created_at, origin)
                     VALUES (?1, ?2, ?3, ?4, ?4, ?5, 0, ?6)",
                    rusqlite::params![id, kind, format!("t{id}"), name, detail, origin],
                )
                .unwrap();
        }

        fn occurrence(&self, asset: i64, file: i64, slot: i64, area: &str, name: &str) {
            self.ws
                .db()
                .execute(
                    "INSERT INTO occurrences (asset_id, file_id, slot, area, name_at_import)
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                    rusqlite::params![asset, file, slot, area, name],
                )
                .unwrap();
        }

        fn tone(&self, id: i64, name: &str, file: i64, slot: i64) {
            self.asset(id, "tone", name, "{}", "user");
            self.occurrence(id, file, slot, &self.tag, name);
        }

        fn link(&self, zone: u8) -> (Option<i64>, Confidence) {
            let link = self.full(zone);
            (link.tone_id, link.confidence)
        }

        fn full(&self, zone: u8) -> ZoneLink {
            let links = zones_of(&self.ws, 1).unwrap();
            links.into_iter().find(|link| link.zone == zone).unwrap()
        }
    }

    /// The scene's two files hold different tones at one address: the one the zone names wins, and
    /// the clash keeps it from being certain.
    #[test]
    fn the_tone_the_zone_names_beats_one_that_shares_its_address() {
        let fx = fixture(&[(3, "Warm Pad")]);
        fx.occurrence(1, 2, 0, "PRFa", "Scene");
        fx.tone(2, "Other", 1, 3);
        fx.tone(3, "Warm Pad", 2, 3);
        assert_eq!(fx.link(1), (Some(3), Confidence::Probable));
    }

    /// A single hit under another name is not the tone the zone shows.
    #[test]
    fn a_hit_under_another_name_is_not_taken() {
        let fx = fixture(&[(3, "Warm Pad")]);
        fx.tone(2, "Other", 1, 3);
        assert_eq!(fx.link(1), (None, Confidence::Unresolved));
        // Another file holds the name the zone shows, so it is found by name, as a guess.
        fx.tone(3, "Warm Pad", 2, 9);
        assert_eq!(fx.link(1), (Some(3), Confidence::Probable));
    }

    /// The bug this guards: a stale cache would keep linking to a tone after it was archived.
    #[test]
    fn archiving_a_tone_retires_the_cached_links() {
        let fx = fixture(&[(3, "Warm Pad")]);
        fx.tone(2, "Warm Pad", 1, 3);
        assert_eq!(fx.link(1), (Some(2), Confidence::Exact));
        assert_eq!(use_counts(&fx.ws).unwrap().get(&2), Some(&1));

        crate::catalog::archive_asset(&fx.ws, 2, true).unwrap();
        // Still linked, but marked: a scene that uses an archived tone must not lose it.
        let link = fx.full(1);
        assert_eq!(
            (link.tone_id, link.confidence, link.archived),
            (Some(2), Confidence::Exact, true)
        );

        crate::catalog::archive_asset(&fx.ws, 2, false).unwrap();
        assert_eq!(fx.link(1), (Some(2), Confidence::Exact));
        assert!(!fx.full(1).archived);
    }

    /// An archived tone is not a confident wrong one: a live tone at the address wins, and a
    /// name clash among archived ones stays unresolved.
    #[test]
    fn a_live_tone_outranks_an_archived_one() {
        let fx = fixture(&[(3, "Warm Pad")]);
        fx.occurrence(1, 2, 0, "PRFa", "Scene");
        fx.tone(2, "Warm Pad", 1, 3);
        fx.tone(3, "Warm Pad", 2, 3);
        crate::catalog::archive_asset(&fx.ws, 2, true).unwrap();
        let link = fx.full(1);
        assert_eq!(
            (link.tone_id, link.confidence, link.archived),
            (Some(3), Confidence::Exact, false)
        );
        crate::catalog::archive_asset(&fx.ws, 3, true).unwrap();
        assert_eq!(fx.link(1).1, Confidence::Probable);
        assert!(fx.full(1).archived);
    }

    /// Counts are of live scenes only.
    #[test]
    fn an_archived_scene_is_not_a_use() {
        let fx = fixture(&[(3, "Warm Pad")]);
        fx.tone(2, "Warm Pad", 1, 3);
        assert_eq!(use_counts(&fx.ws).unwrap().get(&2), Some(&1));
        crate::catalog::archive_asset(&fx.ws, 1, true).unwrap();
        assert!(use_counts(&fx.ws).unwrap().is_empty());
    }

    /// Where one product owns an address, its own row answers over the unqualified legacy one.
    #[test]
    fn a_product_row_beats_the_legacy_one() {
        let fx = fixture(&[]);
        let mut owners: HashMap<(u8, u8, u8), Vec<&str>> = HashMap::new();
        for entry in expansions::all() {
            let a = entry.sound.address;
            owners
                .entry((a.msb, a.lsb, a.pc))
                .or_default()
                .push(entry.product);
        }
        let ((msb, lsb, pc), products) = owners
            .iter()
            .find(|(_, products)| products.iter().all(|p| *p == products[0]))
            .expect("an address with one product");
        let (old, new) = (
            format!("factory:{msb}/{lsb}/{pc}"),
            format!("factory:{}/{msb}/{lsb}/{pc}", products[0]),
        );
        fx.asset(10, "tone", "Old", "{}", "factory");
        fx.asset(11, "tone", "New", "{}", "factory");
        let db = fx.ws.db();
        db.execute("UPDATE assets SET identity_hash = ?1 WHERE id = 10", [&old])
            .unwrap();
        db.execute("UPDATE assets SET identity_hash = ?1 WHERE id = 11", [&new])
            .unwrap();
        let zone = zone(1, (*msb, *lsb, *pc), "");
        let resolver = Resolver::load(&fx.ws).unwrap();
        assert_eq!(
            resolver.built_in(&zone),
            (Some(11), Confidence::Exact, false)
        );
    }
}
