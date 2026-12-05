//! Which library tone each zone of a scene plays.
//!
//! A zone holds an address and a name, not an asset id, so the link is worked out here and never
//! stored. An answer is only [`Confidence::Exact`] when the address and the catalog agree;
//! otherwise it is [`Confidence::Probable`] or [`Confidence::Unresolved`], never a confident
//! wrong tone.

use std::collections::{HashMap, HashSet};

use fantom_core::address;
use fantom_core::expansions;
use serde::{Deserialize, Serialize};

use crate::model::{AssetDetail, SceneDetail};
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
}

/// Every non-archived scene's played zones.
pub fn zone_links(ws: &Workspace) -> Result<Vec<ZoneLink>> {
    compute(ws, None)
}

/// One scene's played zones, archived or not.
pub fn zones_of(ws: &Workspace, scene_id: i64) -> Result<Vec<ZoneLink>> {
    compute(ws, Some(scene_id))
}

/// The zones, across scenes, that link to this tone.
pub fn scenes_using(ws: &Workspace, tone_id: i64) -> Result<Vec<ZoneLink>> {
    Ok(compute(ws, None)?
        .into_iter()
        .filter(|link| link.tone_id == Some(tone_id))
        .collect())
}

/// How many scenes play each linked tone.
pub fn use_counts(ws: &Workspace) -> Result<HashMap<i64, usize>> {
    let mut seen: HashSet<(i64, i64)> = HashSet::new();
    let mut counts = HashMap::new();
    for link in compute(ws, None)? {
        if let Some(tone) = link.tone_id {
            if seen.insert((tone, link.scene_id)) {
                *counts.entry(tone).or_default() += 1;
            }
        }
    }
    Ok(counts)
}

/// A user tone as a file holds it: its id and the name it had there.
struct Held {
    id: i64,
    name: String,
}

fn compute(ws: &Workspace, only: Option<i64>) -> Result<Vec<ZoneLink>> {
    let db = ws.db();

    let mut factory: HashMap<String, i64> = HashMap::new();
    let mut stmt = db.prepare(
        "SELECT id, identity_hash FROM assets WHERE kind = 'tone' AND origin = 'factory'",
    )?;
    for row in stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))? {
        let (id, identity) = row?;
        factory.insert(identity, id);
    }

    let mut by_slot: HashMap<(i64, String, i64), Held> = HashMap::new();
    let mut stmt = db.prepare(
        "SELECT o.file_id, o.area, o.slot, a.id, o.name_at_import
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
            },
        ))
    })? {
        let (key, held) = row?;
        by_slot.insert(key, held);
    }

    let mut by_name: HashMap<String, Vec<i64>> = HashMap::new();
    let mut stmt = db.prepare(
        "SELECT id, fantom_name FROM assets
          WHERE kind = 'tone' AND origin = 'user' AND archived_at IS NULL",
    )?;
    for row in stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))? {
        let (id, name) = row?;
        by_name.entry(name).or_default().push(id);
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

    // Expansion products can share an address, so it only names a tone when one product answers.
    let mut products: HashMap<(u8, u8, u8), Vec<&'static str>> = HashMap::new();
    for entry in expansions::all() {
        let a = entry.sound.address;
        let at = products.entry((a.msb, a.lsb, a.pc)).or_default();
        if !at.contains(&entry.product) {
            at.push(entry.product);
        }
    }

    let mut stmt = db.prepare(
        "SELECT id, detail FROM assets
          WHERE kind = 'scene' AND (?1 IS NULL AND archived_at IS NULL OR id = ?1)",
    )?;
    let scenes = stmt
        .query_map([only], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    let mut out = Vec::new();
    for (scene_id, json) in scenes {
        let Ok(AssetDetail::Scene(SceneDetail { zones, .. })) = serde_json::from_str(&json) else {
            continue;
        };
        let files = files_of.get(&scene_id).map(Vec::as_slice).unwrap_or(&[]);
        for zone in zones.iter().filter(|zone| zone.state != "unused") {
            let (tone_id, confidence) = match address::resolve(zone.msb, zone.lsb, zone.pc) {
                Some((spec, index)) => {
                    let area = String::from_utf8_lossy(&spec.tag).to_string();
                    let mut hits: Vec<&Held> = Vec::new();
                    for file in files {
                        if let Some(held) = by_slot.get(&(*file, area.clone(), index as i64)) {
                            if !hits.iter().any(|seen| seen.id == held.id) {
                                hits.push(held);
                            }
                        }
                    }
                    match hits.as_slice() {
                        // The name the file gave the record has to be the one the zone shows.
                        [one] if one.name == zone.tone => (Some(one.id), Confidence::Exact),
                        [first, ..] => (Some(first.id), Confidence::Probable),
                        [] => match by_name.get(&zone.tone).map(Vec::as_slice) {
                            Some([one]) if zone.tone != "—" => (Some(*one), Confidence::Probable),
                            _ => (None, Confidence::Unresolved),
                        },
                    }
                }
                None => {
                    let at = format!("{}/{}/{}", zone.msb, zone.lsb, zone.pc);
                    let base = factory.get(&format!("factory:{at}"));
                    let expansion = match products
                        .get(&(zone.msb, zone.lsb, zone.pc))
                        .map(Vec::as_slice)
                    {
                        Some([only]) => factory.get(&format!("factory:{only}/{at}")),
                        _ => None,
                    };
                    match base.or(expansion) {
                        Some(id) => (Some(*id), Confidence::Exact),
                        None => (None, Confidence::Unresolved),
                    }
                }
            };
            out.push(ZoneLink {
                scene_id,
                zone: zone.number,
                tone_id,
                confidence,
            });
        }
    }
    Ok(out)
}
