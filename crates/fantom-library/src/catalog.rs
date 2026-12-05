//! Reading and editing the catalog: what the library shows, and the handful of things v1 lets a
//! user change about it.

use std::collections::HashMap;

use fantom_core::expansions::{self, Family};
use fantom_core::model::ToneType;
use fantom_core::requirements::{ExpansionInventory, Holding};
use rusqlite::{params, params_from_iter, Connection, Row};

use crate::facet;
use crate::model::*;
use crate::workspace::Workspace;
use crate::{now, Error, Result};

/// The joins, conditions, and bound values one [`Query`] turns into.
///
/// Built once and shared by the row query and the count query, so the number above the list can
/// never disagree with the list.
#[derive(Default)]
struct Filter {
    joins: String,
    wheres: Vec<String>,
    binds: Vec<Box<dyn rusqlite::ToSql>>,
}

impl Filter {
    /// `with_kind` is false for the counts, which group by kind rather than select one.
    fn build(query: &Query, with_kind: bool) -> Self {
        let mut f = Self::default();

        // One join serves both scopes; a file id is just a narrower cut of the same relation.
        if query.source_id.is_some() || query.file_id.is_some() {
            f.joins.push_str(
                " JOIN occurrences o ON o.asset_id = a.id JOIN files f ON f.id = o.file_id",
            );
            if query.source_id.is_some() {
                f.push("f.source_id", Box::new(query.source_id));
            }
            if query.file_id.is_some() {
                f.push("f.id", Box::new(query.file_id));
            }
        }
        if query.song_id.is_some() {
            f.joins
                .push_str(" JOIN song_assets sa ON sa.asset_id = a.id");
            f.push("sa.song_id", Box::new(query.song_id));
        }
        if with_kind {
            if let Some(kind) = query.kind {
                f.push("a.kind", Box::new(kind.as_str().to_string()));
            }
        }
        let search = query.search.trim();
        if !search.is_empty() {
            let n = f.binds.len() + 1;
            f.wheres.push(format!(
                "(a.fantom_name LIKE ?{n} ESCAPE '\\' OR a.imported_name LIKE ?{n} ESCAPE '\\'
                  OR a.note LIKE ?{n} ESCAPE '\\' OR a.memo LIKE ?{n} ESCAPE '\\'
                  OR EXISTS (SELECT 1 FROM song_assets sa2 JOIN songs s2 ON s2.id = sa2.song_id
                              WHERE sa2.asset_id = a.id
                                AND (s2.title LIKE ?{n} ESCAPE '\\' OR s2.artist LIKE ?{n} ESCAPE '\\'))
                  OR EXISTS (SELECT 1 FROM json_each(a.detail, '$.zones') z
                              WHERE json_extract(z.value, '$.state') != 'unused'
                                AND json_extract(z.value, '$.tone') LIKE ?{n} ESCAPE '\\'))"
            ));
            f.binds.push(Box::new(format!("%{}%", escape_like(search))));
        }
        // Every listed tag must be present, so each one gets its own EXISTS rather than an IN.
        for tag in query.tags.iter().filter(|t| !t.trim().is_empty()) {
            let n = f.binds.len() + 1;
            f.wheres.push(format!(
                "EXISTS (SELECT 1 FROM asset_tags at JOIN tags t ON t.id = at.tag_id
                          WHERE at.asset_id = a.id AND t.name = ?{n} COLLATE NOCASE)"
            ));
            f.binds.push(Box::new(tag.trim().to_string()));
        }
        if !query.include_archived {
            f.wheres.push("a.archived_at IS NULL".into());
        }
        // What the asset is or plays, looked up in `asset_facets` — see [`crate::facet`].
        f.facet_in("engine", &query.engines);
        f.facet_in("model", &query.models);
        if let Some(origin) = query.origin {
            f.push("a.origin", Box::new(origin.as_str().to_string()));
        }
        if let Some(plays) = query.plays {
            f.facet_in("plays", &[facet::plays_label(plays).to_string()]);
        }
        f
    }

    /// Keep assets with at least one of `values` under `facet`. Nothing is asked when none is given.
    fn facet_in(&mut self, facet: &str, values: &[String]) {
        if values.is_empty() {
            return;
        }
        let first = self.binds.len() + 1;
        let marks: Vec<String> = (first..first + values.len())
            .map(|n| format!("?{n}"))
            .collect();
        self.wheres.push(format!(
            "EXISTS (SELECT 1 FROM asset_facets af
                      WHERE af.asset_id = a.id AND af.facet = '{facet}' AND af.value IN ({}))",
            marks.join(", ")
        ));
        for value in values {
            self.binds.push(Box::new(value.clone()));
        }
    }

    fn push(&mut self, column: &str, value: Box<dyn rusqlite::ToSql>) {
        self.wheres
            .push(format!("{column} = ?{}", self.binds.len() + 1));
        self.binds.push(value);
    }

    fn apply(&self, sql: &mut String) {
        sql.push_str(&self.joins);
        if !self.wheres.is_empty() {
            sql.push_str(" WHERE ");
            sql.push_str(&self.wheres.join(" AND "));
        }
    }
}

/// How many scenes and how many tones the current scope holds, before the kind filter narrows it.
/// This is what the kind filter's own counts show, so they stay meaningful while it is set.
#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
pub struct KindCounts {
    pub scenes: i64,
    pub tones: i64,
}

pub fn counts(ws: &Workspace, query: &Query) -> Result<KindCounts> {
    facet::index_pending(ws)?;
    // What the inventory holds and which scenes play a tone are decided in Rust, so when one is
    // set the count has to come from the same rows the list does.
    if query.trims_after_select() {
        let mut out = KindCounts::default();
        for asset in select(
            ws,
            &Query {
                kind: None,
                limit: None,
                ..query.clone()
            },
        )? {
            match asset.kind {
                AssetKind::Scene => out.scenes += 1,
                AssetKind::Tone => out.tones += 1,
            }
        }
        return Ok(out);
    }
    let filter = Filter::build(query, false);
    let mut sql = String::from("SELECT a.kind, COUNT(DISTINCT a.id) FROM assets a");
    filter.apply(&mut sql);
    sql.push_str(" GROUP BY a.kind");

    let db = ws.db();
    let mut stmt = db.prepare(&sql)?;
    let rows = stmt.query_map(
        params_from_iter(filter.binds.iter().map(|b| b.as_ref())),
        |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)),
    )?;

    let mut out = KindCounts::default();
    for row in rows {
        let (kind, count) = row?;
        match AssetKind::parse(&kind) {
            Some(AssetKind::Scene) => out.scenes = count,
            Some(AssetKind::Tone) => out.tones = count,
            None => {}
        }
    }
    Ok(out)
}

/// Assets matching `query`, with their tags and sources.
pub fn assets(ws: &Workspace, query: &Query) -> Result<Vec<Asset>> {
    let mut out = select(ws, query)?;
    attach(ws, &mut out)?;
    Ok(out)
}

/// The same rows as [`assets`], reduced to what a list shows. See [`AssetRow`].
pub fn rows(ws: &Workspace, query: &Query) -> Result<Vec<AssetRow>> {
    let mut out = select(ws, query)?;
    attach(ws, &mut out)?;
    Ok(out.into_iter().map(AssetRow::from).collect())
}

/// Tags and sources for all of `assets` in two queries, not two per row.
fn attach(ws: &Workspace, assets: &mut [Asset]) -> Result<()> {
    if assets.is_empty() {
        return Ok(());
    }
    let ids = serde_json::to_string(&assets.iter().map(|a| a.id).collect::<Vec<_>>())
        .unwrap_or_else(|_| "[]".into());
    let mut tags = tags_of(ws.db(), &ids)?;
    let mut sources = sources_of(ws.db(), &ids)?;
    for asset in assets {
        asset.tags = tags.remove(&asset.id).unwrap_or_default();
        asset.sources = sources.remove(&asset.id).unwrap_or_default();
    }
    Ok(())
}

/// What the current scope offers to narrow by, and how much of it each value accounts for.
///
/// Counted over the scope with the facets themselves lifted, so choosing one never hides the
/// others — a filter the user cannot see their way out of is a dead end.
///
/// Banks are the exception: the instrument reaches a bank through a type, so a chosen type narrows
/// which banks are on offer and what each one counts. Every other facet stays lifted, and with no
/// type chosen the bank list is the whole scope's.
pub fn facets(ws: &Workspace, query: &Query) -> Result<Facets> {
    facet::index_pending(ws)?;
    let lifted = Query {
        engines: Vec::new(),
        models: Vec::new(),
        origin: None,
        hide_uninstalled_expansions: false,
        limit: None,
        ..query.clone()
    };
    // A tone filter by use is the one thing SQL cannot answer, so that scope is tallied from rows.
    if lifted.trims_after_select() {
        return facets_from_rows(ws, query, &lifted);
    }
    let mut facets = tally(ws.db(), &lifted, &[])?;
    if !query.engines.is_empty() {
        let within_engine = Query {
            engines: query.engines.clone(),
            ..lifted
        };
        // The rows a chosen type leaves, and of their banks only the ones that type reaches: a
        // scene of mixed types still names the banks its other zones point at.
        facets.models = tally(ws.db(), &within_engine, &query.engines)?.models;
    }
    Ok(facets)
}

/// [`facets`] by reading every row in scope, for the scopes SQL cannot count.
fn facets_from_rows(ws: &Workspace, query: &Query, lifted: &Query) -> Result<Facets> {
    let mut facets = facet::tally(&select(ws, lifted)?, &[]);
    if !query.engines.is_empty() {
        let within_engine = Query {
            engines: query.engines.clone(),
            ..lifted.clone()
        };
        facets.models = facet::tally(&select(ws, &within_engine)?, &query.engines).models;
    }
    Ok(facets)
}

/// What [`facet::tally`] would say of the assets `scope` selects, counted in SQL.
fn tally(db: &Connection, scope: &Query, banks_within: &[String]) -> Result<Facets> {
    let filter = Filter::build(scope, true);
    let mut ids = String::from("SELECT DISTINCT a.id FROM assets a");
    filter.apply(&mut ids);
    let binds: Vec<&dyn rusqlite::ToSql> = filter.binds.iter().map(|b| b.as_ref()).collect();

    let count = |facet: &str, extra: &str, more: &[&dyn rusqlite::ToSql]| -> Result<Vec<Facet>> {
        let mut stmt = db.prepare(&format!(
            "SELECT af.value, COUNT(*) FROM asset_facets af
              WHERE af.facet = '{facet}' AND af.asset_id IN ({ids}){extra}
              GROUP BY af.value ORDER BY COUNT(*) DESC, af.value"
        ))?;
        let all: Vec<&dyn rusqlite::ToSql> = binds.iter().chain(more).copied().collect();
        let rows = stmt.query_map(all.as_slice(), |row| {
            Ok(Facet {
                value: row.get(0)?,
                count: row.get::<_, i64>(1)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    };

    // A bank belongs to a type by the name's own prefix — see [`facet`].
    let first = binds.len() + 1;
    let within: Vec<String> = banks_within.to_vec();
    let prefix: Vec<String> = (first..first + within.len())
        .map(|n| format!("substr(af.value, 1, length(?{n}) + 1) = ?{n} || ' '"))
        .collect();
    let extra = if prefix.is_empty() {
        String::new()
    } else {
        format!(" AND ({})", prefix.join(" OR "))
    };
    let more: Vec<&dyn rusqlite::ToSql> =
        within.iter().map(|w| w as &dyn rusqlite::ToSql).collect();

    // Origins come off the asset itself, read as [`Origin`] reads them.
    let mut origins: Vec<Facet> = Vec::new();
    {
        let mut stmt = db.prepare(&format!(
            "SELECT a.origin, COUNT(*) FROM assets a WHERE a.id IN ({ids}) GROUP BY a.origin"
        ))?;
        let rows = stmt.query_map(binds.as_slice(), |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })?;
        for row in rows {
            let (origin, n) = row?;
            let value = Origin::parse(&origin).as_str().to_string();
            match origins.iter_mut().find(|f| f.value == value) {
                Some(f) => f.count += n,
                None => origins.push(Facet { value, count: n }),
            }
        }
        origins.sort_by(|a, b| b.count.cmp(&a.count).then(a.value.cmp(&b.value)));
    }

    Ok(Facets {
        engines: count("engine", "", &[])?,
        models: count("model", &extra, &more)?,
        origins,
        plays: count("plays", "", &[])?,
    })
}

/// The rows themselves, without the per-asset tag and source queries. Facets are applied here, so
/// nothing downstream can see a row the query excluded.
fn select(ws: &Workspace, query: &Query) -> Result<Vec<Asset>> {
    facet::index_pending(ws)?;
    let filter = Filter::build(query, true);
    let mut sql = String::from(
        "SELECT DISTINCT a.id, a.kind, a.fantom_name, a.imported_name, a.note, a.memo,
                a.engine, a.detail, a.created_at, a.archived_at, a.origin
           FROM assets a",
    );
    filter.apply(&mut sql);
    sql.push_str(" ORDER BY a.fantom_name COLLATE NOCASE, a.id");
    // What the inventory or the scenes decide trims rows after SQL has chosen them, so the limit has
    // to wait for it.
    let narrowing = query.trims_after_select();
    if let (Some(limit), false) = (query.limit, narrowing) {
        sql.push_str(&format!(" LIMIT {}", limit.max(0)));
    }

    let db = ws.db();
    let binds = &filter.binds;
    let mut stmt = db.prepare(&sql)?;
    let rows = stmt.query_map(params_from_iter(binds.iter().map(|b| b.as_ref())), |row| {
        Ok(row_to_asset(row))
    })?;

    let mut out = rows.collect::<rusqlite::Result<Vec<Asset>>>()?;
    if narrowing {
        if query.hide_uninstalled_expansions {
            let held = expansion_inventory(ws)?;
            out.retain(|asset| !facet::needs_uninstalled_expansion(asset, &held));
        }
        if let Some(wanted) = query.used_by.filter(|wanted| *wanted != UsedBy::Any) {
            let used = crate::links::use_counts(ws)?;
            out.retain(|asset| {
                asset.kind != AssetKind::Tone
                    || used.contains_key(&asset.id) == (wanted == UsedBy::Used)
            });
        }
        if let Some(limit) = query.limit {
            out.truncate(limit.max(0) as usize);
        }
    }
    Ok(out)
}

/// What each asset that names an expansion needs, and whether it plays as the inventory stands.
///
/// Scenes and tones alike, by one rule, archived ones too: one can be opened from a song. An asset
/// that names no expansion is absent: it plays.
pub fn load_states(ws: &Workspace) -> Result<HashMap<i64, LoadInfo>> {
    let held = expansion_inventory(ws)?;
    let assets = select(
        ws,
        &Query {
            include_archived: true,
            ..Default::default()
        },
    )?;
    Ok(assets
        .iter()
        .map(|asset| (asset.id, facet::load_info(asset, &held)))
        .filter(|(_, info)| !info.codes.is_empty())
        .collect())
}

/// What the workspace says the instrument has, in the shape a requirements check weighs against.
///
/// The rung a player keeps by hand is the half of a compatibility check no file carries, so this is
/// what turns "compare EXSN03 by hand" into "you own it, load it". Only the rungs travel: which
/// expansion a requirement actually needs is [`fantom_core::requirements`]' question.
pub fn expansion_inventory(ws: &Workspace) -> Result<ExpansionInventory> {
    let mut inventory = ExpansionInventory::default();
    for (code, state) in recorded_expansions(ws)? {
        inventory.record(&code, state);
    }
    Ok(inventory)
}

/// Every row of the inventory table as it is stored.
///
/// The one reader of the table, so the list and the verdicts cannot come to disagree about what is
/// in it. The stored code keeps its case here; normalising it is the caller's business.
fn recorded_expansions(ws: &Workspace) -> Result<Vec<(String, Holding)>> {
    let mut statement = ws.db().prepare("SELECT code, state FROM expansions")?;
    let mut rows = statement.query([])?;
    let mut out = Vec::new();
    while let Some(row) = rows.next()? {
        out.push((row.get(0)?, Holding::parse(&row.get::<_, String>(1)?)));
    }
    Ok(out)
}

/// One asset by id, with its tags and every source it was seen in.
pub fn asset(ws: &Workspace, id: i64) -> Result<Asset> {
    let db = ws.db();
    let mut asset = db
        .query_row(
            "SELECT id, kind, fantom_name, imported_name, note, memo, engine, detail,
                    created_at, archived_at, origin
               FROM assets WHERE id = ?1",
            [id],
            |row| Ok(row_to_asset(row)),
        )
        .map_err(|e| match e {
            rusqlite::Error::QueryReturnedNoRows => Error::NotFound { kind: "asset", id },
            other => other.into(),
        })?;
    let ids = format!("[{id}]");
    asset.tags = tags_of(db, &ids)?.remove(&id).unwrap_or_default();
    asset.sources = sources_of(db, &ids)?.remove(&id).unwrap_or_default();
    Ok(asset)
}

/// Separate the references anybody has to act on from the ones every FANTOM already answers.
///
/// A scene naming one `PR-A` preset depends on it as surely as one naming `EXZ007`, and the catalog
/// stores both the same way — but only one of them is news. Done on the way out rather than at
/// import, so a catalog written before the distinction existed reads correctly without being
/// rebuilt from its files.
fn split_factory_refs(detail: AssetDetail) -> AssetDetail {
    let AssetDetail::Scene(mut scene) = detail else {
        return detail;
    };
    let (factory, external) = scene
        .external_refs
        .drain(..)
        .partition(|reference| facet::is_factory_ref(reference));
    scene.external_refs = external;
    scene.factory_refs.extend(factory);
    AssetDetail::Scene(scene)
}

pub(crate) fn row_to_asset(row: &Row<'_>) -> Asset {
    let kind = row
        .get::<_, String>(1)
        .ok()
        .and_then(|k| AssetKind::parse(&k))
        .unwrap_or(AssetKind::Tone);
    let detail = row
        .get::<_, String>(7)
        .ok()
        .and_then(|json| serde_json::from_str(&json).ok())
        .map(split_factory_refs)
        .unwrap_or(AssetDetail::Tone(ToneDetail {
            engine: String::new(),
            area: String::new(),
            index: 0,
            bank: None,
            address: None,
            category: None,
            model_id: None,
            requirements: Default::default(),
        }));
    Asset {
        id: row.get(0).unwrap_or_default(),
        kind,
        fantom_name: row.get(2).unwrap_or_default(),
        imported_name: row.get(3).unwrap_or_default(),
        note: row.get(4).unwrap_or_default(),
        memo: row.get(5).unwrap_or_default(),
        engine: row.get(6).unwrap_or_default(),
        detail,
        origin: row
            .get::<_, String>(10)
            .map(|origin| Origin::parse(&origin))
            .unwrap_or(Origin::User),
        created_at: row.get(8).unwrap_or_default(),
        archived_at: row.get(9).unwrap_or_default(),
        tags: Vec::new(),
        sources: Vec::new(),
    }
}

/// Where each of `ids` was seen, in import order. `ids` is a JSON array, so any number of assets
/// takes one statement.
fn sources_of(db: &Connection, ids: &str) -> Result<HashMap<i64, Vec<AssetSource>>> {
    let mut stmt = db.prepare_cached(
        "SELECT o.asset_id, s.id, s.name, f.id, f.file_name, o.slot, o.area, o.name_at_import
           FROM occurrences o
           JOIN files f ON f.id = o.file_id
           JOIN sources s ON s.id = f.source_id
          WHERE o.asset_id IN (SELECT value FROM json_each(?1))
          ORDER BY s.imported_at, f.file_name, o.slot",
    )?;
    let mut rows = stmt.query([ids])?;
    let mut out: HashMap<i64, Vec<AssetSource>> = HashMap::new();
    while let Some(row) = rows.next()? {
        out.entry(row.get(0)?).or_default().push(AssetSource {
            source_id: row.get(1)?,
            source_name: row.get(2)?,
            file_id: row.get(3)?,
            file_name: row.get(4)?,
            slot: row.get(5)?,
            area: row.get(6)?,
            name_at_import: row.get(7)?,
        });
    }
    Ok(out)
}

/// The tags of each of `ids`, by name. `ids` is a JSON array, as for [`sources_of`].
fn tags_of(db: &Connection, ids: &str) -> Result<HashMap<i64, Vec<String>>> {
    let mut stmt = db.prepare_cached(
        "SELECT at.asset_id, t.name FROM tags t JOIN asset_tags at ON at.tag_id = t.id
          WHERE at.asset_id IN (SELECT value FROM json_each(?1))
          ORDER BY t.name COLLATE NOCASE",
    )?;
    let mut rows = stmt.query([ids])?;
    let mut out: HashMap<i64, Vec<String>> = HashMap::new();
    while let Some(row) = rows.next()? {
        out.entry(row.get(0)?).or_default().push(row.get(1)?);
    }
    Ok(out)
}

/// The scenes that play a tone, named, with the zones that do. `limit` bounds how many are listed;
/// `total` counts them all.
pub fn used_in(ws: &Workspace, tone_id: i64, limit: usize) -> Result<UsedIn> {
    let mut order: Vec<(i64, Vec<u8>)> = Vec::new();
    for link in crate::links::scenes_using(ws, tone_id)? {
        match order.iter_mut().find(|(id, _)| *id == link.scene_id) {
            Some((_, zones)) => zones.push(link.zone),
            None => order.push((link.scene_id, vec![link.zone])),
        }
    }
    let total = order.len();
    order.truncate(limit);
    let ids = serde_json::to_string(&order.iter().map(|(id, _)| *id).collect::<Vec<_>>())
        .unwrap_or_else(|_| "[]".into());
    let mut stmt = ws.db().prepare_cached(
        "SELECT id, fantom_name FROM assets WHERE id IN (SELECT value FROM json_each(?1))",
    )?;
    let names: HashMap<i64, String> = stmt
        .query_map([ids], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(UsedIn {
        total,
        scenes: order
            .into_iter()
            .filter_map(|(id, zones)| {
                names.get(&id).map(|name| UsedInScene {
                    id,
                    name: name.clone(),
                    zones,
                })
            })
            .collect(),
    })
}

/// Every source group, newest import first.
pub fn sources(ws: &Workspace, include_archived: bool) -> Result<Vec<Source>> {
    let db = ws.db();
    let mut sql = String::from(
        "SELECT s.id, s.name, s.vendor, s.url, s.licence_note, s.note, s.origin_path,
                s.imported_at, s.archived_at,
                (SELECT COUNT(*) FROM files f WHERE f.source_id = s.id),
                (SELECT COUNT(DISTINCT o.asset_id) FROM occurrences o
                   JOIN files f2 ON f2.id = o.file_id WHERE f2.source_id = s.id)
           FROM sources s",
    );
    if !include_archived {
        sql.push_str(" WHERE s.archived_at IS NULL");
    }
    sql.push_str(" ORDER BY s.imported_at DESC, s.id DESC");
    let mut stmt = db.prepare(&sql)?;
    let rows = stmt.query_map([], |row| {
        Ok(Source {
            id: row.get(0)?,
            name: row.get(1)?,
            vendor: row.get(2)?,
            url: row.get(3)?,
            licence_note: row.get(4)?,
            note: row.get(5)?,
            origin_path: row.get(6)?,
            imported_at: row.get(7)?,
            archived_at: row.get(8)?,
            file_count: row.get(9)?,
            asset_count: row.get(10)?,
            files: Vec::new(),
        })
    })?;

    let mut out: Vec<Source> = rows.collect::<rusqlite::Result<_>>()?;
    for source in &mut out {
        source.files = files(ws, source.id)?;
    }
    Ok(out)
}

/// The files one source contributed, with what each is for and why any of them is unusable.
pub fn files(ws: &Workspace, source_id: i64) -> Result<Vec<LibraryFile>> {
    let db = ws.db();
    let mut stmt = db.prepare(
        "SELECT f.id, f.source_id, f.file_name, f.origin_path, f.content_hash, f.size,
                f.stored_path, f.kind, f.role, f.status, f.problems,
                (SELECT COUNT(*) FROM occurrences o WHERE o.file_id = f.id),
                (SELECT COUNT(*) FROM samples sm WHERE sm.file_id = f.id)
           FROM files f WHERE f.source_id = ?1 ORDER BY f.file_name",
    )?;
    let rows = stmt.query_map([source_id], |row| {
        let role: String = row.get(8)?;
        let status: String = row.get(9)?;
        let problems: String = row.get(10)?;
        Ok(LibraryFile {
            id: row.get(0)?,
            source_id: row.get(1)?,
            file_name: row.get(2)?,
            origin_path: row.get(3)?,
            content_hash: row.get(4)?,
            size: row.get(5)?,
            stored_path: row.get(6)?,
            kind: row.get(7)?,
            role: fantom_core::role::Role::parse(&role),
            status: FileStatus::parse(&status),
            problems: serde_json::from_str(&problems).unwrap_or_default(),
            asset_count: row.get(11)?,
            sample_count: row.get(12)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Archive a source rather than delete it: its files, provenance, and history stay recoverable.
pub fn archive_source(ws: &Workspace, id: i64, archived: bool) -> Result<()> {
    let changed = ws.db().execute(
        "UPDATE sources SET archived_at = ?2 WHERE id = ?1",
        params![id, archived.then(now)],
    )?;
    if changed == 0 {
        return Err(Error::NotFound { kind: "source", id });
    }
    Ok(())
}

/// Rename an asset. Scenes only in v1 — a tone rename has no verified write path yet, so the
/// library refuses to record a name it could never put in an export.
pub fn rename_asset(ws: &Workspace, id: i64, name: &str) -> Result<()> {
    let (kind, origin): (String, String) = ws
        .db()
        .query_row("SELECT kind, origin FROM assets WHERE id = ?1", [id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .map_err(|_| Error::NotFound { kind: "asset", id })?;
    if kind != "scene" || origin == "factory" {
        return Err(Error::Rejected(
            "only imported scenes can be renamed until a verified write path exists".into(),
        ));
    }
    let name = check_fantom_name(name)?;
    ws.db().execute(
        "UPDATE assets SET fantom_name = ?2 WHERE id = ?1",
        params![id, name],
    )?;
    Ok(())
}

/// The library's own long-form note, distinct from the FANTOM memo.
pub fn set_asset_note(ws: &Workspace, id: i64, note: &str) -> Result<()> {
    let changed = ws.db().execute(
        "UPDATE assets SET note = ?2 WHERE id = ?1",
        params![id, note],
    )?;
    if changed == 0 {
        return Err(Error::NotFound { kind: "asset", id });
    }
    Ok(())
}

pub fn archive_asset(ws: &Workspace, id: i64, archived: bool) -> Result<()> {
    let changed = ws.db().execute(
        "UPDATE assets SET archived_at = ?2 WHERE id = ?1",
        params![id, archived.then(now)],
    )?;
    if changed == 0 {
        return Err(Error::NotFound { kind: "asset", id });
    }
    Ok(())
}

/// Check a name the way the instrument would, so the UI can reject one before it is saved.
///
/// The rule belongs to the format, not to the library: [`fantom_core::codec::check_name`] is the
/// same check [`fantom_core::codec::set_scene_name`] enforces when the bytes are actually written.
pub fn check_fantom_name(name: &str) -> Result<String> {
    if name.trim().is_empty() {
        return Err(Error::Rejected("name cannot be empty".into()));
    }
    fantom_core::codec::check_name(name)
        .map(str::to_string)
        .map_err(|e| Error::Rejected(e.to_string()))
}

/// Every tag in use, with how many assets carry it.
pub fn tags(ws: &Workspace) -> Result<Vec<Tag>> {
    let db = ws.db();
    let mut stmt = db.prepare(
        "SELECT t.name, COUNT(at.asset_id)
           FROM tags t LEFT JOIN asset_tags at ON at.tag_id = t.id
          GROUP BY t.id ORDER BY t.name COLLATE NOCASE",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(Tag {
            name: row.get(0)?,
            count: row.get(1)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn add_tag(ws: &Workspace, asset_id: i64, tag: &str) -> Result<()> {
    let tag = tag.trim();
    if tag.is_empty() {
        return Err(Error::Rejected("a tag cannot be empty".into()));
    }
    let db = ws.db();
    db.execute("INSERT OR IGNORE INTO tags (name) VALUES (?1)", [tag])?;
    let tag_id: i64 = db.query_row(
        "SELECT id FROM tags WHERE name = ?1 COLLATE NOCASE",
        [tag],
        |r| r.get(0),
    )?;
    db.execute(
        "INSERT OR IGNORE INTO asset_tags (asset_id, tag_id) VALUES (?1, ?2)",
        params![asset_id, tag_id],
    )?;
    Ok(())
}

pub fn remove_tag(ws: &Workspace, asset_id: i64, tag: &str) -> Result<()> {
    ws.db().execute(
        "DELETE FROM asset_tags WHERE asset_id = ?1
           AND tag_id = (SELECT id FROM tags WHERE name = ?2 COLLATE NOCASE)",
        params![asset_id, tag.trim()],
    )?;
    Ok(())
}

pub fn songs(ws: &Workspace, search: &str) -> Result<Vec<Song>> {
    let db = ws.db();
    let search = search.trim();
    let mut stmt = db.prepare(
        "SELECT id, title, artist, song_key, notes, created_at FROM songs
          WHERE ?1 = '' OR title LIKE ?2 ESCAPE '\\' OR artist LIKE ?2 ESCAPE '\\'
          ORDER BY title COLLATE NOCASE",
    )?;
    let rows = stmt.query_map(
        params![search, format!("%{}%", escape_like(search))],
        |row| {
            Ok(Song {
                id: row.get(0)?,
                title: row.get(1)?,
                artist: row.get(2)?,
                song_key: row.get(3)?,
                notes: row.get(4)?,
                created_at: row.get(5)?,
                links: Vec::new(),
            })
        },
    )?;
    let mut out: Vec<Song> = rows.collect::<rusqlite::Result<_>>()?;
    for song in &mut out {
        song.links = song_links(ws, song.id)?;
    }
    Ok(out)
}

fn song_links(ws: &Workspace, song_id: i64) -> Result<Vec<SongLink>> {
    let db = ws.db();
    let mut stmt = db.prepare(
        "SELECT a.id, a.fantom_name, a.kind, sa.note
           FROM song_assets sa JOIN assets a ON a.id = sa.asset_id
          WHERE sa.song_id = ?1 ORDER BY a.kind, a.fantom_name COLLATE NOCASE",
    )?;
    let rows = stmt.query_map([song_id], |row| {
        let kind: String = row.get(2)?;
        Ok(SongLink {
            asset_id: row.get(0)?,
            asset_name: row.get(1)?,
            asset_kind: AssetKind::parse(&kind).unwrap_or(AssetKind::Tone),
            note: row.get(3)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn create_song(
    ws: &Workspace,
    title: &str,
    artist: &str,
    key: &str,
    notes: &str,
) -> Result<i64> {
    let title = title.trim();
    if title.is_empty() {
        return Err(Error::Rejected("a song needs a title".into()));
    }
    let db = ws.db();
    db.execute(
        "INSERT INTO songs (title, artist, song_key, notes, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![title, artist.trim(), key.trim(), notes, now()],
    )?;
    Ok(db.last_insert_rowid())
}

pub fn update_song(
    ws: &Workspace,
    id: i64,
    title: &str,
    artist: &str,
    key: &str,
    notes: &str,
) -> Result<()> {
    let title = title.trim();
    if title.is_empty() {
        return Err(Error::Rejected("a song needs a title".into()));
    }
    let changed = ws.db().execute(
        "UPDATE songs SET title = ?2, artist = ?3, song_key = ?4, notes = ?5 WHERE id = ?1",
        params![id, title, artist.trim(), key.trim(), notes],
    )?;
    if changed == 0 {
        return Err(Error::NotFound { kind: "song", id });
    }
    Ok(())
}

pub fn delete_song(ws: &Workspace, id: i64) -> Result<()> {
    ws.db().execute("DELETE FROM songs WHERE id = ?1", [id])?;
    Ok(())
}

pub fn link_song(ws: &Workspace, song_id: i64, asset_id: i64, note: &str) -> Result<()> {
    ws.db().execute(
        "INSERT INTO song_assets (song_id, asset_id, note) VALUES (?1, ?2, ?3)
           ON CONFLICT (song_id, asset_id) DO UPDATE SET note = excluded.note",
        params![song_id, asset_id, note],
    )?;
    Ok(())
}

pub fn unlink_song(ws: &Workspace, song_id: i64, asset_id: i64) -> Result<()> {
    ws.db().execute(
        "DELETE FROM song_assets WHERE song_id = ?1 AND asset_id = ?2",
        params![song_id, asset_id],
    )?;
    Ok(())
}

/// A count of everything, for the empty-state and the header.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct Stats {
    pub scenes: i64,
    pub tones: i64,
    pub sources: i64,
    pub songs: i64,
    pub samples: i64,
}

/// The expansion inventory: everything the catalogs know about, plus anything else recorded.
///
/// One rung per product — unowned, owned, loaded — because each is a different instruction to
/// give, and because the FANTOM's slots are finite: a player owns more than the instrument holds.
///
/// Ordered by family then code, which is the order a list wants to show them in.
pub fn expansions(ws: &Workspace) -> Result<Vec<ExpansionEntry>> {
    let mut stored: HashMap<String, Holding> = recorded_expansions(ws)?.into_iter().collect();

    let mut entries: Vec<ExpansionEntry> = expansions::products()
        .iter()
        .map(|product| ExpansionEntry {
            code: product.code.to_string(),
            family: product.family,
            engine: product.engine.label().to_string(),
            sounds: product.sounds,
            state: stored.remove(product.code).unwrap_or_default(),
            catalogued: true,
        })
        .collect();

    // Whatever is left was recorded by hand, for an expansion this build carries no catalog of.
    // It is listed too: the inventory is the user's statement about their instrument, not this
    // build's statement about what it can name.
    for (code, state) in stored {
        entries.push(ExpansionEntry {
            family: Family::of(&code, ToneType::Unknown),
            code,
            engine: String::new(),
            sounds: 0,
            state,
            catalogued: false,
        });
    }

    entries.sort_by(|a, b| (a.family, &a.code).cmp(&(b.family, &b.code)));
    Ok(entries)
}

/// Record how far one product has got towards playing.
///
/// Any code is accepted, including one no catalog covers: the user knows their instrument better
/// than this build's catalogs do. A product set back to [`Holding::Unowned`] loses its row rather
/// than keeping one that claims nothing.
pub fn set_expansion(ws: &Workspace, code: &str, state: Holding) -> Result<()> {
    let entered = code.trim();
    let code = expansions::products()
        .iter()
        .find(|product| product.code.eq_ignore_ascii_case(entered))
        .map_or_else(
            || entered.to_ascii_uppercase(),
            |product| product.code.to_string(),
        );
    if code.is_empty() {
        return Err(Error::Rejected("an expansion needs a product code".into()));
    }
    if state == Holding::Unowned {
        ws.db()
            .execute("DELETE FROM expansions WHERE code = ?1", [&code])?;
        return Ok(());
    }
    ws.db().execute(
        "INSERT INTO expansions (code, state) VALUES (?1, ?2)
         ON CONFLICT (code) DO UPDATE SET state = excluded.state",
        params![code, state.as_str()],
    )?;
    Ok(())
}

pub fn stats(ws: &Workspace) -> Result<Stats> {
    let db = ws.db();
    let one = |sql: &str| -> Result<i64> { Ok(db.query_row(sql, [], |r| r.get(0))?) };
    Ok(Stats {
        scenes: one("SELECT COUNT(*) FROM assets WHERE kind = 'scene' AND archived_at IS NULL")?,
        tones: one("SELECT COUNT(*) FROM assets WHERE kind = 'tone' AND archived_at IS NULL")?,
        sources: one("SELECT COUNT(*) FROM sources WHERE archived_at IS NULL")?,
        songs: one("SELECT COUNT(*) FROM songs")?,
        samples: one("SELECT COUNT(*) FROM samples")?,
    })
}

/// `%` and `_` are wildcards in LIKE; a user searching for them means the characters.
fn escape_like(text: &str) -> String {
    text.replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}
