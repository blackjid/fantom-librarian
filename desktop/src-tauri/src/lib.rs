//! The desktop app's backend: a thin command layer over [`fantom_library`].
//!
//! Nothing here decides anything. Opening a workspace, importing, and every query belong to the
//! library crate; this module only holds the one open workspace, turns library errors into
//! strings the front end can show, and settles what the app remembers between launches.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use fantom_core::requirements::Holding;
use fantom_library::catalog::{self, KindCounts, Stats};
use fantom_library::links;
use fantom_library::model::*;
use fantom_library::workspace::Upgrade;
use fantom_library::{workspace, Workspace};
use serde::{Deserialize, Serialize};
use tauri::Manager;

mod menu;

/// The single open workspace, or none before one is chosen.
///
/// Behind an `Arc` so a command can hand it to a worker thread: SQLite work never runs on the
/// thread that draws the window, and the one `Mutex` still serialises it, so queries cannot
/// interleave.
#[derive(Default)]
struct AppState {
    workspace: Arc<Mutex<Option<Workspace>>>,
}

/// Library errors reach the front end as plain strings — it shows them, it does not branch on
/// them — so this keeps `?` usable in every command.
type CmdResult<T> = Result<T, String>;

fn wrap<T>(result: fantom_library::Result<T>) -> CmdResult<T> {
    result.map_err(|e| e.to_string())
}

/// Run `f` against the open workspace on a worker thread, or say plainly that there isn't one.
///
/// Every command that touches the catalog comes through here. A slow query then costs its own
/// answer some time but never freezes the window, and keys held down meanwhile keep reaching it.
async fn with<T, F>(state: &tauri::State<'_, AppState>, f: F) -> CmdResult<T>
where
    T: Send + 'static,
    F: FnOnce(&Workspace) -> fantom_library::Result<T> + Send + 'static,
{
    let slot = state.workspace.clone();
    blocking(move || {
        let guard = slot.lock().map_err(|_| "workspace lock poisoned")?;
        let ws = guard.as_ref().ok_or("no workspace is open")?;
        wrap(f(ws))
    })
    .await
}

async fn with_mut<T, F>(state: &tauri::State<'_, AppState>, f: F) -> CmdResult<T>
where
    T: Send + 'static,
    F: FnOnce(&mut Workspace) -> fantom_library::Result<T> + Send + 'static,
{
    let slot = state.workspace.clone();
    blocking(move || {
        let mut guard = slot.lock().map_err(|_| "workspace lock poisoned")?;
        let ws = guard.as_mut().ok_or("no workspace is open")?;
        wrap(f(ws))
    })
    .await
}

/// Run blocking work off the async runtime's own threads.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> CmdResult<T> + Send + 'static,
) -> CmdResult<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| format!("the library worker stopped: {e}"))?
}

/// Which installation this window belongs to.
///
/// The two are separate apps on the machine, and the front end says which one has the library open
/// rather than leaving a musician to guess whether a build still under change is the one editing
/// it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Installation {
    /// The release installation, the one a real library belongs in.
    Personal,
    /// The development installation, built from a checkout.
    Development,
}

/// Suffix the development bundle identifier carries; see `tauri.dev.conf.json`.
const DEVELOPMENT_IDENTIFIER_SUFFIX: &str = ".dev";

/// Read from the bundle identifier, because that is the thing that actually separates the two: it
/// is what gives each its own application state. Deciding it from the build profile instead would
/// let a release build of the development config call itself the personal installation.
fn installation(app: &tauri::AppHandle) -> Installation {
    if app
        .config()
        .identifier
        .ends_with(DEVELOPMENT_IDENTIFIER_SUFFIX)
    {
        Installation::Development
    } else {
        Installation::Personal
    }
}

/// What the front end needs to render the header and decide whether to show the welcome screen.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceInfo {
    pub path: String,
    /// The folder's own name, which is what the user called their library.
    pub name: String,
    /// Which installation has it open.
    pub installation: Installation,
    /// What opening it had to do to bring it up to this build, and where the copy went.
    pub upgrade: Option<Upgrade>,
    pub stats: Stats,
}

fn info(app: &tauri::AppHandle, ws: &Workspace) -> fantom_library::Result<WorkspaceInfo> {
    Ok(WorkspaceInfo {
        path: ws.root().display().to_string(),
        name: ws.name(),
        installation: installation(app),
        upgrade: ws.upgrade().cloned(),
        stats: catalog::stats(ws)?,
    })
}

// ---- workspace -----------------------------------------------------------------------------

#[tauri::command]
async fn open_workspace(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    path: String,
    create: bool,
) -> CmdResult<WorkspaceInfo> {
    let path = PathBuf::from(path);
    let slot = state.workspace.clone();
    blocking(move || {
        let mut ws = wrap(if create {
            Workspace::open_or_create(&path)
        } else {
            Workspace::open(&path)
        })?;
        catch_up(&mut ws);
        let info = wrap(info(&app, &ws))?;
        *slot.lock().map_err(|_| "workspace lock poisoned")? = Some(ws);
        remember(&app, &info.path);
        Ok(info)
    })
    .await
}

/// Fill in what an older catalog was written too early to know, from the files it already keeps.
///
/// Best effort by design: a library that cannot be brought forward still opens, and still shows
/// everything it did before.
fn catch_up(ws: &mut Workspace) {
    if let Err(e) = fantom_library::rescan::model_ids(ws) {
        eprintln!("could not fill in tone models: {e}");
    }
    // Zone names are decided at import, so a catalog written before the bundled lists learned an
    // address keeps showing that zone as unnamed until its scenes are read again.
    if let Err(e) = fantom_library::rescan::scene_names(ws) {
        eprintln!("could not bring scene names up to date: {e}");
    }
    // The instrument's own sounds are part of the library too, and they arrive from a bundled
    // list rather than from anything the user imported.
    if let Err(e) = fantom_library::factory::seed(ws) {
        eprintln!("could not add the instrument's built-in sounds: {e}");
    }
}

/// Reopen the workspace from last launch, if it is still where it was.
#[tauri::command]
async fn resume_workspace(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> CmdResult<Option<WorkspaceInfo>> {
    // The development installation never reopens a library by itself. Pointing it at a real one is
    // a choice that has to be made again each launch rather than a habit it inherits.
    if installation(&app) == Installation::Development {
        return Ok(None);
    }
    let Some(path) = recent(&app) else {
        return Ok(None);
    };
    if !workspace::is_workspace(&path) {
        return Ok(None);
    }
    // A library that is there but will not open is exactly what the recovery screen exists for, so
    // the failure is reported rather than quietly replaced by the welcome screen.
    let slot = state.workspace.clone();
    blocking(move || {
        let mut ws = wrap(Workspace::open(&path))?;
        catch_up(&mut ws);
        let info = wrap(info(&app, &ws))?;
        *slot.lock().map_err(|_| "workspace lock poisoned")? = Some(ws);
        Ok(Some(info))
    })
    .await
}

#[tauri::command]
async fn workspace_info(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> CmdResult<WorkspaceInfo> {
    with(&state, move |ws| info(&app, ws)).await
}

#[tauri::command]
async fn close_workspace(state: tauri::State<'_, AppState>) -> CmdResult<()> {
    let slot = state.workspace.clone();
    blocking(move || {
        *slot.lock().map_err(|_| "workspace lock poisoned")? = None;
        Ok(())
    })
    .await
}

/// Which installation this is, for a window that has no library open yet.
#[tauri::command]
fn app_installation(app: tauri::AppHandle) -> Installation {
    installation(&app)
}

/// Where a library goes unless the user says otherwise: a plainly visible folder in Documents,
/// so it is somewhere they can find, copy, and back up without being told where the app hid it.
#[tauri::command]
fn default_workspace_path(app: tauri::AppHandle) -> Option<String> {
    let documents = app.path().document_dir().ok()?;
    Some(documents.join("FANTOM Librarian").display().to_string())
}

/// Whether a folder already holds a workspace, so the picker can say "open" rather than "create".
#[tauri::command]
fn is_workspace(path: String) -> bool {
    workspace::is_workspace(path)
}

// ---- importing -----------------------------------------------------------------------------

#[tauri::command]
async fn import_files(
    state: tauri::State<'_, AppState>,
    paths: Vec<String>,
    info: SourceInfo,
) -> CmdResult<ImportReport> {
    let paths: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
    with_mut(&state, move |ws| fantom_library::import(ws, &paths, &info)).await
}

// ---- browsing ------------------------------------------------------------------------------

#[tauri::command]
async fn list_assets(state: tauri::State<'_, AppState>, query: Query) -> CmdResult<Vec<AssetRow>> {
    with(&state, move |ws| catalog::rows(ws, &query)).await
}

/// Scene and tone totals for a scope, ignoring its kind filter — what the filter itself shows.
#[tauri::command]
async fn count_assets(state: tauri::State<'_, AppState>, query: Query) -> CmdResult<KindCounts> {
    with(&state, move |ws| catalog::counts(ws, &query)).await
}

/// What the current scope can be narrowed by — engines, models and expansions, factory or user.
#[tauri::command]
async fn list_facets(state: tauri::State<'_, AppState>, query: Query) -> CmdResult<Facets> {
    with(&state, move |ws| catalog::facets(ws, &query)).await
}

/// Which library tone each played zone of a scene points at, and how sure that is.
#[tauri::command]
async fn zone_links_for_scene(
    state: tauri::State<'_, AppState>,
    scene_id: i64,
) -> CmdResult<Vec<links::ZoneLink>> {
    with(&state, move |ws| links::zones_of(ws, scene_id)).await
}

/// The scenes that play a tone, named, with the zones that do — what the tone pane lists.
#[tauri::command]
async fn used_in(
    state: tauri::State<'_, AppState>,
    tone_id: i64,
    limit: usize,
) -> CmdResult<UsedIn> {
    with(&state, move |ws| catalog::used_in(ws, tone_id, limit)).await
}

/// The zones, across scenes, that play a tone.
#[tauri::command]
async fn scenes_using(
    state: tauri::State<'_, AppState>,
    tone_id: i64,
) -> CmdResult<Vec<links::ZoneLink>> {
    with(&state, move |ws| links::scenes_using(ws, tone_id)).await
}

/// How many scenes play each tone that any scene plays.
#[tauri::command]
async fn tone_use_counts(state: tauri::State<'_, AppState>) -> CmdResult<HashMap<i64, usize>> {
    with(&state, move |ws| {
        Ok(links::use_counts(ws)?.as_ref().clone())
    })
    .await
}

/// For every scene and tone that names an expansion: whether it plays, waits on an owned
/// expansion or needs one not owned, and the codes that decide it. Others are absent: they play.
#[tauri::command]
async fn load_states(state: tauri::State<'_, AppState>) -> CmdResult<HashMap<i64, LoadInfo>> {
    with(&state, catalog::load_states).await
}

#[tauri::command]
async fn get_asset(state: tauri::State<'_, AppState>, id: i64) -> CmdResult<Asset> {
    with(&state, move |ws| catalog::asset(ws, id)).await
}

#[tauri::command]
async fn list_sources(
    state: tauri::State<'_, AppState>,
    include_archived: bool,
) -> CmdResult<Vec<Source>> {
    with(&state, move |ws| catalog::sources(ws, include_archived)).await
}

#[tauri::command]
async fn list_files(
    state: tauri::State<'_, AppState>,
    source_id: i64,
) -> CmdResult<Vec<LibraryFile>> {
    with(&state, move |ws| catalog::files(ws, source_id)).await
}

#[tauri::command]
async fn list_tags(state: tauri::State<'_, AppState>) -> CmdResult<Vec<Tag>> {
    with(&state, catalog::tags).await
}

#[tauri::command]
async fn list_songs(state: tauri::State<'_, AppState>, search: String) -> CmdResult<Vec<Song>> {
    with(&state, move |ws| catalog::songs(ws, &search)).await
}

#[tauri::command]
async fn list_expansions(state: tauri::State<'_, AppState>) -> CmdResult<Vec<ExpansionEntry>> {
    with(&state, catalog::expansions).await
}

#[tauri::command]
async fn set_expansion(
    state: tauri::State<'_, AppState>,
    code: String,
    holding: Holding,
) -> CmdResult<()> {
    with(&state, move |ws| catalog::set_expansion(ws, &code, holding)).await
}

#[tauri::command]
async fn get_stats(state: tauri::State<'_, AppState>) -> CmdResult<Stats> {
    with(&state, catalog::stats).await
}

// ---- editing -------------------------------------------------------------------------------

#[tauri::command]
async fn rename_asset(state: tauri::State<'_, AppState>, id: i64, name: String) -> CmdResult<()> {
    with(&state, move |ws| catalog::rename_asset(ws, id, &name)).await
}

#[tauri::command]
async fn set_asset_note(state: tauri::State<'_, AppState>, id: i64, note: String) -> CmdResult<()> {
    with(&state, move |ws| catalog::set_asset_note(ws, id, &note)).await
}

#[tauri::command]
async fn archive_asset(
    state: tauri::State<'_, AppState>,
    id: i64,
    archived: bool,
) -> CmdResult<()> {
    with(&state, move |ws| catalog::archive_asset(ws, id, archived)).await
}

#[tauri::command]
async fn archive_source(
    state: tauri::State<'_, AppState>,
    id: i64,
    archived: bool,
) -> CmdResult<()> {
    with(&state, move |ws| catalog::archive_source(ws, id, archived)).await
}

#[tauri::command]
async fn add_tag(state: tauri::State<'_, AppState>, asset_id: i64, tag: String) -> CmdResult<()> {
    with(&state, move |ws| catalog::add_tag(ws, asset_id, &tag)).await
}

#[tauri::command]
async fn remove_tag(
    state: tauri::State<'_, AppState>,
    asset_id: i64,
    tag: String,
) -> CmdResult<()> {
    with(&state, move |ws| catalog::remove_tag(ws, asset_id, &tag)).await
}

/// A name the FANTOM would accept. Checked as the user types, so a rename never fails on save.
#[tauri::command]
fn check_name(name: String) -> Option<String> {
    catalog::check_fantom_name(&name)
        .err()
        .map(|e| e.to_string())
}

// ---- songs ---------------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
pub struct SongInput {
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub song_key: String,
    #[serde(default)]
    pub notes: String,
}

#[tauri::command]
async fn create_song(state: tauri::State<'_, AppState>, song: SongInput) -> CmdResult<i64> {
    with(&state, move |ws| {
        catalog::create_song(ws, &song.title, &song.artist, &song.song_key, &song.notes)
    })
    .await
}

#[tauri::command]
async fn update_song(state: tauri::State<'_, AppState>, id: i64, song: SongInput) -> CmdResult<()> {
    with(&state, move |ws| {
        catalog::update_song(
            ws,
            id,
            &song.title,
            &song.artist,
            &song.song_key,
            &song.notes,
        )
    })
    .await
}

#[tauri::command]
async fn delete_song(state: tauri::State<'_, AppState>, id: i64) -> CmdResult<()> {
    with(&state, move |ws| catalog::delete_song(ws, id)).await
}

#[tauri::command]
async fn link_song(
    state: tauri::State<'_, AppState>,
    song_id: i64,
    asset_id: i64,
    note: String,
) -> CmdResult<()> {
    with(&state, move |ws| {
        catalog::link_song(ws, song_id, asset_id, &note)
    })
    .await
}

#[tauri::command]
async fn unlink_song(
    state: tauri::State<'_, AppState>,
    song_id: i64,
    asset_id: i64,
) -> CmdResult<()> {
    with(&state, move |ws| {
        catalog::unlink_song(ws, song_id, asset_id)
    })
    .await
}

// ---- recent workspace ----------------------------------------------------------------------

/// The one thing the app stores outside a workspace: which workspace to reopen. A single line in
/// the platform config dir, so nothing about the library itself lives outside the portable folder.
fn recent_file(app: &tauri::AppHandle) -> Option<PathBuf> {
    let dir = app.path().app_config_dir().ok()?;
    Some(dir.join("recent-workspace.txt"))
}

fn remember(app: &tauri::AppHandle, path: &str) {
    if let Some(file) = recent_file(app) {
        if let Some(dir) = file.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(file, path);
    }
}

fn recent(app: &tauri::AppHandle) -> Option<PathBuf> {
    let text = std::fs::read_to_string(recent_file(app)?).ok()?;
    let trimmed = text.trim();
    (!trimmed.is_empty()).then(|| PathBuf::from(trimmed))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    // A second copy of the app would open the same SQLite catalog behind the first one's back, so
    // a second launch raises the window that is already running instead.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
    }));

    // Remember where the window was and how big, which every desktop app is expected to do.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_window_state::Builder::default().build());

    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            app.set_menu(menu::build(app.handle())?)?;
            Ok(())
        })
        .on_menu_event(|app, event| menu::on_event(app, event.id().as_ref()))
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            open_workspace,
            resume_workspace,
            workspace_info,
            close_workspace,
            is_workspace,
            default_workspace_path,
            app_installation,
            import_files,
            list_assets,
            count_assets,
            list_facets,
            zone_links_for_scene,
            scenes_using,
            used_in,
            tone_use_counts,
            load_states,
            get_asset,
            list_sources,
            list_files,
            list_tags,
            list_songs,
            list_expansions,
            set_expansion,
            get_stats,
            rename_asset,
            set_asset_note,
            archive_asset,
            archive_source,
            add_tag,
            remove_tag,
            check_name,
            create_song,
            update_song,
            delete_song,
            link_song,
            unlink_song,
        ])
        .run(tauri::generate_context!())
        .expect("error while running the FANTOM Librarian");
}
