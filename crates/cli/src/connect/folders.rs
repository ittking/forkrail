//! A repository's folders, and the app in them: what the dashboard's import form fills in as the
//! root directory before anything is built, and what its folder picker lists.
//!
//! Vercel's import does the same: it looks for a framework in the top folder and the folders below
//! it (`@vercel/fs-detectors` `getProjectPaths`), fills in the one it finds, and marks each folder
//! of its picker with its framework. The folders come from one listing of the commit's tree, and
//! only the few files detection reads are fetched, not the repository.
//!
//! Which app to fill in, when the top folder isn't one (`suggest`): by the names people give the
//! folder of a site (`apps/web`, `web`, `frontend`), then any other site, then an API.

use std::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::io::{Cursor, Read, Write};
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use anyhow::{Context, Result, bail};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use futures_util::StreamExt;
use hyper::Method;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{Api, check_branch, encode_rev, refused};
use crate::package::TempDir;
use crate::state::now_ms;
use crate::vercel::Language;
use crate::{backends, framework};

/// How far below the top an app is looked for: `packages/sites/web`, as a build that finds none at
/// the top does (framework.rs `apps_below`).
const DEPTH: usize = 3;
/// Folders whose files are read at most, the shallowest first.
const MAX_LOOKED_AT: usize = 80;
/// Files read at once.
const READS_AT_ONCE: usize = 16;
/// The largest file read: a manifest or an app's entry is far smaller.
const MAX_READ: u64 = 512 << 10;
/// Files read in one go at most, and their size together: far more than a real repository's, and
/// no more of a made-up one's.
const MAX_FILES: usize = 300;
const MAX_TOGETHER: u64 = 16 << 20;
/// Folders listed at most, the shallowest first.
const MAX_FOLDERS: usize = 5_000;
/// The whole look, which someone is waiting for.
const PATIENCE: Duration = Duration::from_secs(20);
/// How long a commit's folders are kept for the next to ask (a commit never changes).
const KEPT_FOR_MS: u64 = 10 * 60_000;

/// A repository's folders at a branch's newest commit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Folders {
    pub branch: String,
    /// The folder with the app to deploy; empty for the repository's top.
    pub root: String,
    /// The folders with an app in them, by their path.
    pub apps: Vec<App>,
    /// Every folder, by its path, but hidden ones and installed dependencies.
    pub folders: Vec<String>,
    /// Whether `folders` is all of them: a huge repository's are cut.
    pub complete: bool,
}

/// A folder made with a framework orbit knows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct App {
    /// Empty for the repository's top.
    pub folder: String,
    /// Vercel's slug for the framework (`vite`), and its name (`Vite`).
    pub framework: &'static str,
    pub name: &'static str,
}

/// GitHub's listing of a commit's files.
#[derive(Deserialize)]
struct Tree {
    #[serde(default)]
    tree: Vec<Entry>,
    /// There were more than GitHub lists at once (100,000 files).
    #[serde(default)]
    truncated: bool,
}

#[derive(Deserialize)]
struct Entry {
    path: String,
    /// `blob`, `tree`, or `commit` for a submodule.
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    mode: String,
    sha: String,
    #[serde(default)]
    size: u64,
}

type Kept = HashMap<(u64, String), (u64, Arc<Folders>)>;

fn kept() -> &'static Mutex<Kept> {
    static KEPT: OnceLock<Mutex<Kept>> = OnceLock::new();
    KEPT.get_or_init(Mutex::default)
}

impl Api {
    /// The folders of the repository `full_name` (`owner/name`) on `branch` (its default if not
    /// given), and the app in them. Whoever asks must have been checked to reach the repository.
    pub async fn folders(&self, full_name: &str, branch: Option<&str>) -> Result<Folders> {
        tokio::time::timeout(PATIENCE, self.look(full_name, branch)).await.map_err(|_| anyhow::anyhow!("GitHub took too long to list {full_name}'s folders"))?
    }

    /// Inspect a workspace repository only while both GitHub identities still match.
    pub async fn workspace_folders(&self, full_name: &str, branch: Option<&str>, repository_id: u64, installation_id: u64) -> Result<Value> {
        tokio::time::timeout(PATIENCE, self.inspect_workspace(full_name, branch, (repository_id, installation_id)))
            .await
            .map_err(|_| anyhow::anyhow!("GitHub took too long to inspect {full_name}'s folders"))?
    }

    async fn resolve_tree(&self, full_name: &str, branch: Option<&str>, expected: Option<(u64, u64)>) -> Result<(u64, String, String, String)> {
        let repo = self.find(full_name).await?;
        if expected.is_some_and(|ids| ids != (repo.id, repo.installation_id)) {
            bail!("workspace Git repository identity changed");
        }
        let branch = branch.map(str::trim).filter(|b| !b.is_empty()).unwrap_or(&repo.default_branch).to_owned();
        check_branch(&branch)?;
        let token = self.token(repo.installation_id).await?;
        let Some(sha) = self.head(&token, repo.id, &branch).await? else { bail!("{full_name} has no branch {branch}") };
        Ok((repo.id, token, branch, sha))
    }

    async fn inspect_workspace(&self, full_name: &str, branch: Option<&str>, expected: (u64, u64)) -> Result<Value> {
        let (repo, token, branch, sha) = self.resolve_tree(full_name, branch, Some(expected)).await?;
        let path = format!("/repositories/{repo}/git/trees/{}?recursive=1", encode_rev(&sha));
        let mut tree: Tree = self.call(Method::GET, &path, &token, None).await.with_context(|| format!("listing {full_name}'s files"))?;
        tree.tree.retain(|entry| safe_source_path(&entry.path));
        let mut index = Index::of(&tree.tree);
        index.local = true;
        let scratch = source_scratch()?;
        let read = scratch.path();
        let mut files = SourceFiles::new(read);
        self.read_for_inspection(&token, repo, index.inspection_manifests(), &mut files).await?;
        self.read_for_inspection(&token, repo, index.entries(read), &mut files).await?;
        let found = inspect_index(&index, &files, !tree.truncated).await?;
        let mut result = serde_json::to_value(found)?;
        result["branch"] = Value::String(branch);
        result["sha"] = Value::String(sha);
        Ok(result)
    }

    async fn read_for_inspection(&self, token: &str, repo: u64, entries: Vec<&Entry>, files: &mut SourceFiles<'_>) -> Result<()> {
        #[derive(Deserialize)]
        struct Blob {
            content: String,
        }
        let jobs: Vec<_> = entries.into_iter().filter_map(|entry| files.plan(entry).map(|presence_only| (entry, presence_only))).collect();
        let mut reads = futures_util::stream::iter(jobs.into_iter().map(|(entry, presence_only)| async move {
            if presence_only {
                return (entry, Some(Vec::new()));
            }
            let path = format!("/repositories/{repo}/git/blobs/{}", encode_rev(&entry.sha));
            let data = self.call::<Blob>(Method::GET, &path, token, None).await.ok()
                .and_then(|blob| STANDARD.decode(blob.content.split_ascii_whitespace().collect::<String>()).ok())
                .filter(|data| data.len() as u64 == entry.size);
            (entry, data)
        })).buffer_unordered(READS_AT_ONCE);
        while let Some((entry, data)) = reads.next().await {
            if let Some(data) = data {
                files.keep(entry, data)?;
            } else {
                files.skipped = true;
            }
        }
        Ok(())
    }

    async fn look(&self, full_name: &str, branch: Option<&str>) -> Result<Folders> {
        let (repo, token, branch, sha) = self.resolve_tree(full_name, branch, None).await?;
        let key = (repo, sha.clone());
        let known = kept().lock().expect("folders").get(&key).filter(|(until, _)| *until > now_ms()).map(|(_, f)| f.clone());
        if let Some(found) = known {
            return Ok(Folders { branch, ..(*found).clone() });
        }
        let path = format!("/repositories/{repo}/git/trees/{sha}?recursive=1");
        let tree: Tree = self.call(Method::GET, &path, &token, None).await.with_context(|| format!("listing {full_name}'s files"))?;
        let index = Index::of(&tree.tree);
        let files = TempDir::new("folders")?;
        // The manifests first: they say which folders' own code is worth reading.
        self.read(&token, repo, index.manifests(), files.path()).await?;
        self.read(&token, repo, index.entries(files.path()), files.path()).await?;
        let apps = index.apps(files.path());
        let (folders, all) = index.folders();
        let found = Folders { branch, root: suggest(&apps, &index, files.path()), apps, folders, complete: all && !tree.truncated };
        let mut kept = kept().lock().expect("folders");
        kept.retain(|_, (until, _)| *until > now_ms());
        kept.insert(key, (now_ms() + KEPT_FOR_MS, Arc::new(found.clone())));
        Ok(found)
    }

    /// The newest commit of `branch`; `None` if there's no such branch, or nothing in the repository yet.
    async fn head(&self, token: &str, repo_id: u64, branch: &str) -> Result<Option<String>> {
        #[derive(Deserialize)]
        struct Ref {
            object: Object,
        }
        #[derive(Deserialize)]
        struct Object {
            sha: String,
        }
        match self.call::<Ref>(Method::GET, &format!("/repositories/{repo_id}/git/ref/heads/{}", encode_rev(branch)), token, None).await {
            Ok(r) => Ok(Some(r.object.sha)),
            // 409 for a repository with no commits.
            Err(e) if refused(&e, 404) || refused(&e, 409) => Ok(None),
            Err(e) => Err(e.context("asking GitHub for the branch")),
        }
    }

    /// Fetch `files` into `out`, each at its path there, the first of them if they're too many. One
    /// that isn't fetched is left as the empty file its folder is known to have.
    async fn read(&self, token: &str, repo_id: u64, files: Vec<&Entry>, out: &Path) -> Result<()> {
        #[derive(Deserialize)]
        struct Blob {
            #[serde(default)]
            content: String,
        }
        let (mut count, mut together) = (0, 0);
        let read = |file: &Entry| {
            let (path, to) = (format!("/repositories/{repo_id}/git/blobs/{}", file.sha), out.join(&file.path));
            let mut wanted = file.size <= MAX_READ;
            if wanted {
                (count, together) = (count + 1, together + file.size);
                wanted = count <= MAX_FILES && together <= MAX_TOGETHER;
            }
            async move {
                let blob = if wanted { self.call::<Blob>(Method::GET, &path, token, None).await.ok() } else { None };
                // GitHub wraps its base64 in lines.
                let bytes = blob.and_then(|b| STANDARD.decode(b.content.split_ascii_whitespace().collect::<String>()).ok()).unwrap_or_default();
                if let Some(folder) = to.parent() {
                    std::fs::create_dir_all(folder)?;
                }
                std::fs::write(&to, bytes)
            }
        };
        let mut reads = futures_util::stream::iter(files.into_iter().map(read)).buffer_unordered(READS_AT_ONCE);
        while let Some(done) = reads.next().await {
            done.context("keeping the repository's files")?;
        }
        Ok(())
    }
}

/// Files detection reads, or only looks for (framework.rs, react_router.rs, backends.rs,
/// native.rs), relative to an app's folder. A folder with none of these holds no app.
const MANIFESTS: [&str; 32] = [
    "package.json", "vercel.json", "requirements.txt", "pyproject.toml", "Pipfile", "manage.py", "go.mod", "Cargo.toml",
    "vite.config.js", "vite.config.ts", "react-router.config.js", "react-router.config.ts", "remix.config.js", "remix.config.mjs",
    "config.yaml", "config.toml", "config.json", "_config.yml", "config.rb", ".dojorc", "brunch-config.js",
    "sanity.config.js", "sanity.config.jsx", "sanity.config.ts", "sanity.config.tsx", "sanity.json",
    "server.js", "server.mjs", "server.cjs", "server.ts", "server.mts", "server.cts",
];

// Used only with local archives. The GitHub picker keeps its existing candidate set.
const SOURCE_MARKERS: &[&str] = &[
    "index.html", "vercel.toml", "vercel.js", "vercel.mjs", "vercel.cjs", "vercel.ts", "vercel.mts",
    "astro.config.js", "astro.config.ts", "astro.config.mjs", "astro.config.cjs", "astro.config.mts",
    "vite.config.mjs", "vite.config.mts", "remix.config.cjs",
];
const WORKSPACE_FILES: &[&str] = &["pnpm-workspace.yaml", "turbo.json", "turbo.jsonc", "nx.json", "lerna.json"];
const LOCKFILES: &[&str] = &["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb"];

/// The repository's files by path, and its folders.
struct Index<'a> {
    files: HashMap<&'a str, &'a Entry>,
    folders: Vec<&'a str>,
    local: bool,
}

/// Whether a folder of this path is never an app's, nor worth showing: hidden (`.github`), or
/// dependencies someone committed.
fn passed_over(path: &str) -> bool {
    path.split('/').any(|name| name.starts_with('.') || matches!(name, "node_modules" | "__pycache__" | "venv" | "bower_components"))
}

fn depth(folder: &str) -> usize {
    if folder.is_empty() { 0 } else { folder.split('/').count() }
}

fn join(folder: &str, rel: &str) -> String {
    if folder.is_empty() { rel.to_owned() } else { format!("{folder}/{rel}") }
}

/// A path from GitHub as one inside the folder it's written to.
fn safe(path: &str) -> bool {
    !path.is_empty() && path.split('/').all(|p| !p.is_empty() && p != "." && p != "..") && !path.contains(['\\', '\0'])
}

impl<'a> Index<'a> {
    fn of(entries: &'a [Entry]) -> Self {
        let entries = entries.iter().filter(|e| safe(&e.path));
        // A symbolic link (mode 120000) is a blob holding its target's path.
        let files = entries.clone().filter(|e| e.kind == "blob" && e.mode != "120000").map(|e| (e.path.as_str(), e)).collect();
        let folders = entries.filter(|e| e.kind == "tree" && !passed_over(&e.path)).map(|e| e.path.as_str()).collect();
        Self { files, folders, local: false }
    }

    fn has(&self, folder: &str, rel: &str) -> bool {
        self.files.contains_key(join(folder, rel).as_str())
    }

    /// Whether `folder` has a folder called `name` in it.
    fn has_folder(&self, folder: &str, name: &str) -> bool {
        self.folders.contains(&join(folder, name).as_str())
    }

    /// The folders that may hold an app, the top one first and examples last: those with a file
    /// detection looks for.
    fn candidates_all(&self) -> Vec<&'a str> {
        let mut found: Vec<&str> = std::iter::once("").chain(self.folders.iter().copied().filter(|f| depth(f) <= DEPTH)).filter(|f| MANIFESTS.iter().chain(self.local.then_some(SOURCE_MARKERS).into_iter().flatten()).any(|m| self.has(f, m))).collect();
        found.sort_by_key(|f| (is_aside(f), depth(f), *f));
        found
    }

    fn candidates(&self) -> Vec<&'a str> {
        let mut found = self.candidates_all();
        found.truncate(MAX_LOOKED_AT);
        found
    }

    fn app_config(&self, dir: &Path) -> Value {
        if self.local {
            crate::vercel::load_static_config(dir).ok().flatten().map_or(Value::Null, |(_, config)| config)
        } else {
            config(dir)
        }
    }

    fn manifests(&self) -> Vec<&'a Entry> {
        self.candidates().iter().flat_map(|f| MANIFESTS.iter().filter_map(|m| self.files.get(join(f, m).as_str()).copied())).collect()
    }

    fn inspection_manifests(&self) -> Vec<&'a Entry> {
        let mut markers = BTreeSet::new();
        for folder in self.candidates().into_iter().chain(std::iter::once("")) {
            for ancestor in Path::new(folder).ancestors().filter_map(Path::to_str) {
                for name in LOCKFILES.iter().chain(WORKSPACE_FILES).chain(["package.json", "Cargo.toml"].iter()) {
                    markers.insert(join(ancestor, name));
                }
            }
            markers.extend(SOURCE_MARKERS.iter().map(|name| join(folder, name)));
        }
        self.manifests().into_iter().chain(markers.iter().filter_map(|p| self.files.get(p.as_str()).copied())).collect()
    }

    /// The code that says whether a folder is an API: its entry, as backends.rs and native.rs look
    /// for it, where the manifest (in `read`) says there may be one.
    fn entries(&self, read: &Path) -> Vec<&'a Entry> {
        let mut wanted = Vec::new();
        for folder in self.candidates() {
            let dir = read.join(folder);
            if framework::recognize(&dir).is_none() {
                wanted.extend(backends::entry_files(&dir).into_iter().map(|rel| join(folder, &rel)));
            }
            if self.has(folder, "go.mod") {
                wanted.extend(["main.go", "cmd/api/main.go", "cmd/server/main.go"].map(|rel| join(folder, rel)));
            }
            if self.has(folder, "Cargo.toml") {
                wanted.push(join(folder, "src/main.rs"));
            }
        }
        let mut seen = HashSet::new();
        wanted.iter().filter_map(|path| self.files.get(path.as_str()).copied()).filter(|e| seen.insert(e.path.as_str())).collect()
    }

    /// The candidates with an app in them, by their files in `read`. A preset that says only the
    /// language counts in the top folder and in one called what an app is: elsewhere it's more
    /// likely a library or a tool than something to deploy.
    fn apps(&self, read: &Path) -> Vec<App> {
        let mut apps: Vec<App> = self
            .candidates()
            .into_iter()
            .filter_map(|folder| {
                let dir = read.join(folder);
                let config = self.app_config(&dir);
                let recognized = recognize(&dir, &config).or_else(|| {
                    (self.local && self.has(folder, "index.html") && !config.get("framework").is_some_and(Value::is_string))
                        .then_some(("static", "Static HTML"))
                });
                recognized.map(|(framework, name)| App { folder: folder.to_owned(), framework, name })
            })
            .filter(|app| {
                let (parent, name) = app.folder.rsplit_once('/').unwrap_or(("", &app.folder));
                let named = || called(name, &SERVERS).or(called(name, &SITES)).is_some_and(|(part, _)| !part || !holds_libraries(parent));
                name.is_empty() || !ONLY_A_LANGUAGE.contains(&app.framework) || named()
            })
            .collect();
        apps.sort_by(|a, b| a.folder.cmp(&b.folder));
        apps
    }

    /// Every folder by its path, and whether that's all of them.
    fn folders(&self) -> (Vec<String>, bool) {
        let mut folders = self.folders.clone();
        let all = folders.len() <= MAX_FOLDERS;
        if !all {
            // Cut from the deepest, so none is listed without the folder it's in.
            folders.sort_by_key(|f| (depth(f), *f));
            folders.truncate(MAX_FOLDERS);
        }
        folders.sort_unstable();
        (folders.into_iter().map(str::to_owned).collect(), all)
    }
}

/// What a build of `dir` would find it's made with, by Vercel's slug and its name, as `vercel::read`
/// decides between a site and a server.
fn recognize(dir: &Path, config: &Value) -> Option<(&'static str, &'static str)> {
    match config.get("framework") {
        Some(Value::String(slug)) => return backends::all().into_iter().find(|(s, _, _)| s == slug).map(|(s, name, _)| (s, name)),
        // "Other".
        Some(Value::Null) => return None,
        _ => {}
    }
    let site = framework::recognize(dir);
    let backend = backends::detect(dir, None).ok().flatten().map(|b| (b.language(), (b.preset.slug, b.preset.name)));
    match (site, backend) {
        // A Python app wins over a static site beside it; no other server does.
        (Some(site), Some((Language::Python, server))) if framework::slugs().iter().any(|(s, _, serves)| *s == site.0 && !serves) => Some(server),
        (Some(site), _) => Some(site),
        (None, server) => server.map(|(_, server)| server),
    }
}

fn config(dir: &Path) -> Value {
    std::fs::read_to_string(dir.join("vercel.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null)
}

// ---- Which one ----

/// What people call the folder of the site itself, likeliest first.
const SITES: [&str; 17] =
    ["web", "www", "website", "site", "frontend", "front", "client", "webapp", "app", "landing", "marketing", "dashboard", "portal", "storefront", "store", "shop", "ui"];
/// And of a server.
const SERVERS: [&str; 6] = ["server", "api", "backend", "back", "service", "gateway"];
/// Sites beside the one people come for.
const SECOND: [&str; 4] = ["admin", "backoffice", "internal", "studio"];
const DOCS: [&str; 6] = ["docs", "doc", "documentation", "storybook", "stories", "blog"];
/// Shared code: a framework there builds or tests a library, unless the folder is called what a site is.
const LIBRARIES: [&str; 7] = ["packages", "libs", "lib", "modules", "plugins", "shared", "crates"];
/// Never what a repository is deployed for.
const ASIDE: [&str; 24] = [
    "example", "examples", "demo", "demos", "sample", "samples", "test", "tests", "__tests__", "e2e", "fixture", "fixtures", "testdata", "template", "templates", "starter",
    "starters", "playground", "playgrounds", "benchmark", "benchmarks", "vendor", "third_party", "scripts",
];
/// Presets that say only the language: what's in the folder may be a script.
const ONLY_A_LANGUAGE: [&str; 4] = ["python", "node", "go", "rust"];

/// Whether a folder is one of these or in one, or in one of their apps (`test-apps`, `example-projects`).
fn is_aside(folder: &str) -> bool {
    let apps = |name: &str| name.rsplit_once(['-', '_']).is_some_and(|(what, last)| matches!(last, "app" | "apps" | "project" | "projects" | "site" | "sites") && ASIDE.contains(&what));
    let (parents, _) = folder.rsplit_once('/').unwrap_or_default();
    folder.split('/').any(|name| ASIDE.contains(&name)) || parents.split('/').any(apps)
}

fn holds_libraries(folder: &str) -> bool {
    folder.split('/').any(|name| LIBRARIES.contains(&name))
}

/// How well a folder's name is one of `names`: its place among them, exact (`web`) before a part
/// of it (`acme-web`).
fn called(name: &str, names: &[&str]) -> Option<(bool, usize)> {
    let name = name.to_lowercase();
    let at = |word: &str| names.iter().position(|n| *n == word);
    at(&name).map(|i| (false, i)).or_else(|| name.split(['-', '_', '.']).filter_map(at).min().map(|i| (true, i)))
}

/// Where an app stands among a repository's others, the first to be filled in; `None` for one that
/// never is.
fn standing(app: &App) -> Option<(u8, Reverse<bool>, (bool, usize), usize, &str)> {
    let folder = app.folder.as_str();
    if is_aside(folder) {
        return None;
    }
    let name = folder.rsplit('/').next().unwrap_or(folder);
    let site = called(name, &SITES);
    let shared = holds_libraries(folder);
    let language_only = ONLY_A_LANGUAGE.contains(&app.framework);
    let group = if language_only {
        3
    } else if app.framework == "storybook" || folder.split('/').any(|p| DOCS.contains(&p)) {
        4
    } else if shared && site.is_none_or(|(part, i)| part || SITES[i] == "ui") {
        5
    } else if backends::preset(app.framework).is_some() {
        2
    } else if called(name, &SECOND).is_some() {
        1
    } else {
        0
    };
    // A folder called what a site is, then the others by how deep they are.
    Some((group, Reverse(site.is_some()), site.unwrap_or((true, usize::MAX)), depth(folder), folder))
}

/// The folder to fill in: the top one when it deploys as it is, else the likeliest app below it,
/// else the top one all the same.
fn suggest(apps: &[App], index: &Index<'_>, read: &Path) -> String {
    if deploys_from_the_top(apps, index, read) { String::new() } else { suggest_below(apps) }
}

fn suggest_below(apps: &[App]) -> String {
    apps.iter().filter(|a| !a.folder.is_empty()).filter_map(|a| standing(a).map(|s| (s, a))).min_by(|a, b| a.0.cmp(&b.0))
        .map(|(_, a)| a.folder.clone()).unwrap_or_default()
}

fn deploys_from_the_top(apps: &[App], index: &Index<'_>, read: &Path) -> bool {
    // Someone set it up to deploy from there.
    let config = index.app_config(read);
    if ["builds", "functions", "outputDirectory", "services", "experimentalServices"].iter().any(|k| config.get(k).is_some_and(|v| !v.is_null())) || config.get("framework").is_some_and(Value::is_string) {
        return true;
    }
    let site_itself = index.has("", "index.html") || index.has("", "app.vue") || index.has("", "angular.json") || ["src", "app", "pages"].iter().any(|f| index.has_folder("", f));
    if let Some(top) = apps.iter().find(|a| a.folder.is_empty()) {
        // A workspace's top may list its apps' framework without being one of them.
        return site_itself || backends::preset(top.framework).is_some() || !is_workspace(index, read);
    }
    // Plain files, or functions: `api/` with code in it, and no app of its own there.
    let functions = || {
        !apps.iter().any(|a| a.folder == "api") && index.files.keys().any(|f| f.strip_prefix("api/").is_some_and(|rest| [".js", ".mjs", ".ts", ".tsx", ".py", ".go", ".rs"].iter().any(|ext| rest.ends_with(ext))))
    };
    index.has("", "index.html") || functions()
}

fn is_workspace(index: &Index<'_>, read: &Path) -> bool {
    let package: Value = std::fs::read_to_string(read.join("package.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
    package.get("workspaces").is_some() || WORKSPACE_FILES.iter().any(|f| index.has("", f))
}

const SOURCE_ZIP_BYTES: u64 = 16 << 20;
const SOURCE_EXPANDED_BYTES: u64 = 128 << 20;
const SOURCE_ZIP_ENTRIES: usize = 10_000;
const SOURCE_PATHS: usize = 40_000;

#[derive(Debug, Serialize)]
pub struct SourceInspection {
    root: String,
    folders: Vec<String>,
    complete: bool,
    apps: Vec<App>,
    details: BTreeMap<String, AppDetails>,
}

#[derive(Debug, Default, Serialize)]
struct AppDetails {
    #[serde(skip_serializing_if = "Option::is_none")]
    manager: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    build: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    install: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    output: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    unsupported: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    invalid: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    workspace: Option<bool>,
}

fn safe_source_path(path: &str) -> bool {
    safe(path) && path.len() <= 1024 && depth(path) <= 48
        && !path.contains(':') && !path.chars().any(char::is_control)
        && path.split('/').all(|part| !part.eq_ignore_ascii_case(".git") && !part.ends_with(['.', ' ']))
}

fn source_zip_count(bytes: &[u8]) -> Result<usize> {
    // The dashboard emits a single-disk ZIP without ZIP64. Check its raw count as the ZIP
    // reader indexes entries by name, which can otherwise hide duplicate central entries.
    let end = bytes.len().checked_sub(22).context("invalid source ZIP")?;
    let first = end.saturating_sub(65_535);
    let read = |at| u16::from_le_bytes([bytes[at], bytes[at + 1]]);
    let footer = (first..=end).rev().find(|&at| bytes[at..].starts_with(b"PK\x05\x06") && at + 22 + usize::from(read(at + 20)) == bytes.len())
        .context("invalid source ZIP")?;
    let count = usize::from(read(footer + 10));
    if count == 0 || count > SOURCE_ZIP_ENTRIES || read(footer + 4) != 0 || read(footer + 6) != 0 || usize::from(read(footer + 8)) != count {
        bail!("invalid source ZIP entry count");
    }
    Ok(count)
}

/// Only regular files and directories are indexed. Selected files are copied by central name
/// into a private scratch directory; nothing from the repository is executed.
pub async fn inspect_source_zip(input: impl Read) -> Result<SourceInspection> {
    let mut bytes = Vec::new();
    input.take(SOURCE_ZIP_BYTES + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > SOURCE_ZIP_BYTES {
        bail!("source ZIP exceeds 16 MiB");
    }
    let count = source_zip_count(&bytes)?;
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).context("invalid source ZIP")?;
    if zip.len() != count || zip.has_overlapping_entries()? {
        bail!("source ZIP has duplicate or overlapping entries");
    }

    let (mut entries, mut paths, mut directories) = (Vec::new(), HashMap::new(), BTreeSet::new());
    let mut expanded = 0u64;
    for n in 0..count {
        let item = zip.by_index_data(n)?;
        let name = std::str::from_utf8(item.name_raw()).context("source ZIP paths must be UTF-8")?;
        let dir = name.ends_with('/');
        let path = name.strip_suffix('/').unwrap_or(name);
        let mode = item.unix_mode().unwrap_or_default() & 0o170000;
        if !safe_source_path(path) || item.encrypted() || item.is_symlink()
            || (mode != 0 && mode != if dir { 0o040000 } else { 0o100000 })
            || (dir && item.size() != 0) || paths.insert(path.to_owned(), dir).is_some()
        {
            bail!("source ZIP contains an unsafe entry");
        }
        expanded = expanded.checked_add(item.size()).context("source ZIP expands beyond its limit")?;
        if expanded > SOURCE_EXPANDED_BYTES {
            bail!("source ZIP expands beyond 128 MiB");
        }
        if dir {
            directories.insert(path.to_owned());
        } else {
            entries.push(Entry { path: path.to_owned(), kind: "blob".into(), mode: "100644".into(), sha: n.to_string(), size: item.size() });
        }
        directories.extend(path.match_indices('/').map(|(at, _)| path[..at].to_owned()));
        if paths.len() + directories.len() > SOURCE_PATHS {
            bail!("source ZIP contains too many paths");
        }
    }
    if directories.iter().any(|dir| paths.get(dir) == Some(&false)) {
        bail!("source ZIP has a file in place of a directory");
    }
    entries.extend(directories.into_iter().map(|path| Entry { path, kind: "tree".into(), mode: "040000".into(), sha: String::new(), size: 0 }));
    let mut index = Index::of(&entries);
    index.local = true;
    let scratch = source_scratch()?;
    let read = scratch.path();
    let mut files = SourceFiles::new(read);
    for file in index.inspection_manifests() {
        files.keep_zip(&mut zip, file)?;
    }
    for file in index.entries(read) {
        files.keep_zip(&mut zip, file)?;
    }
    inspect_index(&index, &files, true).await
}

async fn inspect_index(index: &Index<'_>, files: &SourceFiles<'_>, tree_complete: bool) -> Result<SourceInspection> {
    let read = files.read;
    let candidates = index.candidates();
    let complete = tree_complete && !files.skipped && index.candidates_all().len() <= MAX_LOOKED_AT;
    framework::SOURCE_ROOT.scope(read.to_path_buf(), async {
        let mut apps = index.apps(read);
        let (folders, all) = index.folders();
        let mut details = BTreeMap::new();
        for folder in std::iter::once("").chain(candidates.iter().copied().filter(|f| !f.is_empty())) {
            let dir = read.join(folder);
            let app = apps.iter().find(|app| app.folder == folder);
            let (detail, evidence) = source_details(index, read, folder, &dir, app, files.invalid.contains(folder));
            if app.is_none() && evidence {
                apps.push(App { folder: folder.to_owned(), framework: "unknown", name: "Unknown" });
            }
            details.insert(folder.to_owned(), detail);
        }
        let mut selectable: Vec<App> = apps.iter().filter(|a| a.framework != "unknown" && !details.get(&a.folder).is_some_and(|d| d.invalid == Some(true) || d.unsupported == Some(true))).cloned().collect();
        if selectable.is_empty() {
            selectable.extend(apps.iter().filter(|a| a.framework == "unknown" && !details.get(&a.folder).is_some_and(|d| d.invalid == Some(true) || d.unsupported == Some(true))).cloned());
        }
        let root = if details.get("").is_some_and(|d| d.invalid == Some(true) || d.unsupported == Some(true)) {
            suggest_below(&selectable)
        } else {
            suggest(&selectable, index, read)
        };
        if apps.is_empty() {
            apps.push(App { folder: root.clone(), framework: "unknown", name: "Unknown" });
        }
        apps.sort_by(|a, b| a.folder.cmp(&b.folder));
        Ok(SourceInspection { root, folders, complete: complete && all, apps, details })
    }).await
}

fn source_scratch() -> Result<TempDir> {
    let path = std::env::temp_dir().join(format!("orbit-source-inspection-{}", orbit_common::random_hex(12)));
    let mut dir = std::fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        dir.mode(0o700);
    }
    dir.create(&path)?;
    Ok(TempDir::at(path))
}

struct SourceFiles<'a> {
    read: &'a Path,
    copied: HashSet<String>,
    invalid: HashSet<String>,
    skipped: bool,
    count: usize,
    bytes: u64,
}

impl<'a> SourceFiles<'a> {
    fn new(read: &'a Path) -> Self {
        Self { read, invalid: HashSet::new(), copied: HashSet::new(), skipped: false, count: 0, bytes: 0 }
    }

    fn plan(&mut self, entry: &Entry) -> Option<bool> {
        if !self.copied.insert(entry.path.clone()) {
            return None;
        }
        let name = entry.path.rsplit('/').next().unwrap_or_default();
        let presence_only = LOCKFILES.contains(&name) || WORKSPACE_FILES.contains(&name) || name == "index.html"
            || (crate::vercel::CONFIG_FILES.contains(&name) && !matches!(name, "vercel.json" | "vercel.toml"));
        if !presence_only {
            if entry.size > MAX_READ || self.count >= MAX_FILES || self.bytes + entry.size > MAX_TOGETHER {
                self.skipped = true;
                return None;
            }
            self.count += 1;
            self.bytes += entry.size;
        }
        Some(presence_only)
    }

    fn keep_zip(&mut self, zip: &mut zip::ZipArchive<Cursor<Vec<u8>>>, entry: &Entry) -> Result<()> {
        let Some(presence_only) = self.plan(entry) else { return Ok(()) };
        let mut data = Vec::new();
        if !presence_only {
            zip.by_index(entry.sha.parse()?)?.take(entry.size + 1).read_to_end(&mut data)?;
            if data.len() as u64 != entry.size {
                bail!("source ZIP entry size does not match");
            }
        }
        self.keep(entry, data)
    }

    fn keep(&mut self, entry: &Entry, mut data: Vec<u8>) -> Result<()> {
        let (folder, name) = entry.path.rsplit_once('/').unwrap_or(("", &entry.path));
        // The shared backend detector may open paths named by manifests. Remove unsafe
        // references before handing it the scratch directory.
        if name == "package.json" {
            match serde_json::from_slice::<Value>(&data) {
                Ok(mut value) if value.is_object() => {
                    if value.get("main").and_then(Value::as_str).is_some_and(|p| !safe_source_path(p.trim_start_matches("./"))) {
                        value.as_object_mut().expect("object").remove("main");
                        self.invalid.insert(folder.to_owned());
                        data = serde_json::to_vec(&value)?;
                    }
                }
                _ => { self.invalid.insert(folder.to_owned()); }
            }
        } else if name == "pyproject.toml" {
            match std::str::from_utf8(&data).ok().and_then(|text| toml::from_str::<toml::Table>(text).ok()) {
                Some(mut value) => {
                    let target = |name: &str, key: &str, field: &str, value: &mut toml::Table| {
                        if let Some(table) = value.get_mut(name).and_then(|v| v.get_mut(key)).and_then(toml::Value::as_table_mut)
                            && table.get(field).and_then(toml::Value::as_str).is_some_and(|s| {
                                let module = s.split_once(':').map_or(s, |(module, _)| module).trim();
                                !module.split('.').all(|part| !part.is_empty() && part.chars().all(|c| c.is_alphanumeric() || c == '_'))
                            })
                        {
                            table.remove(field);
                            return true;
                        }
                        false
                    };
                    if target("tool", "vercel", "entrypoint", &mut value) | target("project", "scripts", "app", &mut value) {
                        self.invalid.insert(folder.to_owned());
                        data.clear();
                    }
                }
                None => { self.invalid.insert(folder.to_owned()); }
            }
        }
        // Django may inspect the module named in a settings file. Only dotted module names
        // are meaningful, and the shared detector assumes those values came from trusted input.
        if name.ends_with(".py")
            && let Ok(text) = std::str::from_utf8(&data)
        {
            let unsafe_setting = |line: &str| {
                let line = line.trim_start();
                ["ASGI_APPLICATION", "WSGI_APPLICATION"].iter().any(|key| {
                    let Some(value) = line.strip_prefix(key).and_then(|s| s.trim_start().strip_prefix('=')) else { return false };
                    let value = value.trim_start();
                    let Some(quote) = value.chars().next().filter(|c| matches!(c, '\'' | '"')) else { return false };
                    let Some((value, _)) = value[1..].split_once(quote) else { return false };
                    !value.split('.').all(|part| !part.is_empty() && part.chars().all(|c| c.is_alphanumeric() || c == '_'))
                })
            };
            if text.lines().any(unsafe_setting) {
                self.invalid.insert(folder.to_owned());
                data = text.lines().filter(|line| !unsafe_setting(line)).collect::<Vec<_>>().join("\n").into_bytes();
            }
        }
        let path = self.read.join(&entry.path);
        std::fs::create_dir_all(path.parent().context("source ZIP path has no parent")?)?;
        std::fs::OpenOptions::new().write(true).create_new(true).open(path)?.write_all(&data)?;
        Ok(())
    }
}

fn source_details(index: &Index<'_>, read: &Path, folder: &str, dir: &Path, app: Option<&App>, invalid: bool) -> (AppDetails, bool) {
    let mut detail = AppDetails { invalid: invalid.then_some(true), ..Default::default() };
    let static_config = ["vercel.json", "vercel.toml"].iter().any(|name| index.has(folder, name));
    let config_count = crate::vercel::CONFIG_FILES.iter().filter(|name| index.has(folder, name)).count();
    let mut config = None;
    if config_count > 1 {
        detail.invalid = Some(true);
    } else if static_config {
        match crate::vercel::load_static_config(dir) {
            Ok(found) => config = found.map(|(_, value)| value),
            Err(_) => detail.invalid = Some(true),
        }
    }
    let config = config.as_ref();
    let slug = config.and_then(|c| c.get("framework"));
    if slug.is_some_and(|v| !v.is_null() && !v.is_string()) {
        detail.invalid = Some(true);
    }
    for (key, dest) in [("buildCommand", &mut detail.build), ("installCommand", &mut detail.install), ("outputDirectory", &mut detail.output)] {
        if let Some(value) = config.and_then(|c| c.get(key)) {
            match value.as_str().and_then(|s| crate::build_settings::clean(key, s).ok()) {
                Some(value) => *dest = Some(value),
                None if !value.is_null() => detail.invalid = Some(true),
                None => {}
            }
        }
    }
    let package = |at: &Path| std::fs::read(at.join("package.json")).ok().and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok());
    let workspace = dir.ancestors().take_while(|p| p.starts_with(read)).any(|at| {
        let rel = at.strip_prefix(read).ok().and_then(Path::to_str).unwrap_or_default();
        package(at).is_some_and(|p| p.get("workspaces").is_some())
            || WORKSPACE_FILES.iter().any(|name| index.has(rel, name))
            || std::fs::read_to_string(at.join("Cargo.toml")).ok().and_then(|s| toml::from_str::<toml::Table>(&s).ok()).is_some_and(|c| c.contains_key("workspace"))
    });
    detail.workspace = workspace.then_some(true);
    let package = package(dir);
    let has_build = package.as_ref().is_some_and(|p| ["build", "vercel-build", "now-build"].iter().any(|s| p.get("scripts").and_then(|v| v.get(s)).is_some_and(Value::is_string)));
    let backend = app.and_then(|a| backends::preset(a.framework));
    let node = package.is_some() || backend.is_some_and(|b| b.language == Language::Node)
        || LOCKFILES.iter().any(|name| index.has(folder, name));
    if node {
        detail.manager = Some(framework::package_manager_name(dir));
    }
    let candidate = if backend.is_some() {
        if backend.is_some_and(|b| b.language == Language::Node) && detail.install.is_none() {
            detail.install = Some(framework::flat_install_command(dir));
        }
        Ok(None)
    } else if detail.invalid.is_some() || (config_count != 0 && config.is_none()) {
        Ok(None)
    } else {
        framework::detect(dir, config).and_then(|found| {
            if found.is_none() && (has_build || detail.build.is_some() || detail.output.is_some()) {
                framework::other(dir, config).map(Some)
            } else {
                Ok(found)
            }
        })
    };
    match candidate {
        Ok(Some(found)) => {
            detail.build = detail.build.or(found.build);
            // A static preset such as Hugo may not use a package manager.
            if node || detail.build.is_some() {
                detail.install = detail.install.or(Some(found.install));
            }
            detail.output = detail.output.or((!found.output.is_empty()).then_some(found.output));
        }
        Err(error) => {
            // Only the shared preset's explicit refusal, or a declared unknown preset, means
            // unsupported. An absent entry or an unknown project is still a manual choice.
            let refused = ["Jekyll isn't supported", "Middleman isn't supported", "Zola isn't supported",
                "SolidStart before 1.0", "TanStack Start without Nitro isn't supported",
                "Astro with a server", "Remix's classic compiler", "SvelteKit with a server"];
            let reason = error.to_string();
            if refused.iter().any(|prefix| reason.starts_with(prefix))
                || slug.and_then(Value::as_str).is_some_and(|s| !framework::known_slug(s) && backends::preset(s).is_none())
            {
                detail.unsupported = Some(true);
            }
        }
        Ok(None) => {}
    }
    if app.is_some_and(|a| a.framework == "static") && detail.build.is_none() && detail.output.is_none() {
        detail.output = Some(".".to_owned());
    }
    let evidence = has_build || config_count != 0 || detail.invalid == Some(true) || detail.unsupported == Some(true);
    (detail, evidence)
}

/// `orbit git folders`.
pub async fn print(ctx: &crate::deploy::Ctx, repo: &str, branch: Option<&str>) -> Result<()> {
    let found = Api::connect(ctx).await?.folders(repo, branch).await?;
    if found.apps.is_empty() {
        println!("No app orbit knows on {} in {repo}: a project deploys its top folder, or the one you give with --root", found.branch);
        return Ok(());
    }
    let shown = |folder: &str| if folder.is_empty() { ".".to_owned() } else { folder.to_owned() };
    let width = found.apps.iter().map(|a| shown(&a.folder).len()).max().unwrap_or(0);
    for app in &found.apps {
        let mark = if app.folder == found.root { "  (what a new project deploys)" } else { "" };
        println!("{:<width$}  {}{mark}", shown(&app.folder), app.name);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A repository of these files, looked through as `Api::folders` does.
    fn look(files: &[(&str, &str)]) -> Folders {
        let mut entries: Vec<Entry> = files.iter().map(|(path, _)| Entry { path: (*path).into(), kind: "blob".into(), mode: "100644".into(), sha: String::new(), size: 1 }).collect();
        let mut folders: Vec<String> = files.iter().flat_map(|(path, _)| path.match_indices('/').map(|(at, _)| path[..at].to_owned())).collect();
        folders.sort();
        folders.dedup();
        entries.extend(folders.into_iter().map(|path| Entry { path, kind: "tree".into(), mode: "040000".into(), sha: String::new(), size: 0 }));
        let index = Index::of(&entries);
        let read = TempDir::new("folders-test").unwrap();
        let write = |wanted: Vec<&Entry>| {
            for e in wanted {
                let to = read.path().join(&e.path);
                std::fs::create_dir_all(to.parent().unwrap()).unwrap();
                std::fs::write(to, files.iter().find(|(p, _)| *p == e.path).unwrap().1).unwrap();
            }
        };
        write(index.manifests());
        write(index.entries(read.path()));
        let apps = index.apps(read.path());
        let (folders, complete) = index.folders();
        Folders { branch: "main".into(), root: suggest(&apps, &index, read.path()), apps, folders, complete }
    }

    fn root(files: &[(&str, &str)]) -> String {
        look(files).root
    }

    const NEXT: &str = r#"{"dependencies": {"next": "16"}}"#;
    const VITE: &str = r#"{"devDependencies": {"vite": "8"}}"#;
    const EXPRESS: &str = r#"{"dependencies": {"express": "5"}}"#;
    const WORKSPACE: &str = r#"{"workspaces": ["apps/*", "packages/*"]}"#;
    const LIBRARY: &str = r#"{"name": "@check/ui"}"#;

    #[test]
    fn one_app_in_a_workspace_is_filled_in_with_its_framework() {
        // As on Vercel: `apps/web` and Vite, and no mark on the others.
        let f = look(&[("package.json", WORKSPACE), ("apps/web/package.json", VITE), ("apps/web/src/main.ts", ""), ("packages/ui/package.json", LIBRARY), (".github/workflows/ci.yml", "")]);
        assert_eq!(f.root, "apps/web");
        assert_eq!(f.apps, [App { folder: "apps/web".into(), framework: "vite", name: "Vite" }]);
        assert_eq!(f.folders, ["apps", "apps/web", "apps/web/src", "packages", "packages/ui"], "no hidden folders");
        assert!(f.complete);
    }

    #[test]
    fn the_top_folder_when_the_app_is_there() {
        assert_eq!(root(&[("package.json", NEXT), ("app/page.tsx", "")]), "");
        // With an example or its docs below, with a client beside its server, or a workspace of its own.
        assert_eq!(root(&[("package.json", VITE), ("index.html", ""), ("docs/package.json", NEXT)]), "");
        assert_eq!(root(&[("package.json", EXPRESS), ("server.js", "require('express')"), ("client/package.json", VITE)]), "");
        assert_eq!(root(&[("package.json", r#"{"workspaces": ["packages/*"], "dependencies": {"next": "16"}}"#), ("app/page.tsx", ""), ("packages/web/package.json", VITE)]), "");
        // Plain files, functions, and one set up to deploy from there.
        assert_eq!(root(&[("index.html", ""), ("web/package.json", VITE)]), "");
        assert_eq!(root(&[("api/hello.ts", ""), ("web/package.json", VITE)]), "");
        assert_eq!(root(&[("package.json", WORKSPACE), ("vercel.json", r#"{"outputDirectory": "apps/web/.next"}"#), ("apps/web/package.json", NEXT)]), "");
        // Nothing anywhere.
        assert_eq!(root(&[("README.md", ""), ("notes/a.md", "")]), "");
    }

    #[test]
    fn the_usual_names_first() {
        let pick = |folders: &[(&str, &str)]| {
            let files: Vec<(String, &str)> = folders.iter().map(|(folder, package)| (format!("{folder}/package.json"), *package)).collect();
            root(&files.iter().map(|(p, t)| (p.as_str(), *t)).collect::<Vec<_>>())
        };
        assert_eq!(pick(&[("apps/admin", NEXT), ("apps/docs", NEXT), ("apps/web", NEXT)]), "apps/web");
        assert_eq!(pick(&[("apps/admin", NEXT), ("apps/docs", NEXT)]), "apps/admin");
        assert_eq!(pick(&[("dashboard", VITE), ("frontend", VITE)]), "frontend");
        assert_eq!(pick(&[("test-apps/web", NEXT), ("example-projects/web", NEXT)]), "", "apps to test or to show");
        assert_eq!(pick(&[("test-apps/web", NEXT), ("demo-site", NEXT)]), "demo-site");
        assert_eq!(pick(&[("acme-api", NEXT), ("acme-web", NEXT)]), "acme-web");
        // Names that say nothing: the first of the shallowest.
        assert_eq!(pick(&[("sites/a/b", VITE), ("beta", VITE), ("alpha", VITE)]), "alpha");
        // A library built with Vite isn't the app, unless there's nothing else; examples never are.
        assert_eq!(pick(&[("packages/ui", VITE), ("apps/shopfront", VITE)]), "apps/shopfront");
        assert_eq!(pick(&[("packages/ui", VITE), ("packages/web", VITE)]), "packages/web");
        assert_eq!(pick(&[("packages/editor", VITE)]), "packages/editor");
        assert_eq!(pick(&[("examples/web", NEXT), ("test/fixtures/web", NEXT)]), "");
        assert_eq!(pick(&[("docs", NEXT)]), "docs");
    }

    #[test]
    fn a_site_before_its_server() {
        // `web` beside `server`, no workspace.
        let f = look(&[("web/package.json", VITE), ("server/package.json", EXPRESS), ("server/src/index.ts", "import express from 'express'")]);
        assert_eq!(f.root, "web");
        assert_eq!(f.apps.iter().map(|a| (a.folder.as_str(), a.name)).collect::<Vec<_>>(), [("server", "Express"), ("web", "Vite")]);
        // An API alone, in each language; a library beside it isn't the app.
        assert_eq!(root(&[("backend/requirements.txt", "fastapi\n"), ("backend/main.py", "app = FastAPI()\n")]), "backend");
        assert_eq!(root(&[("apps/api/package.json", EXPRESS), ("apps/api/index.js", "require('express')"), ("packages/ui/package.json", VITE)]), "apps/api");
        assert_eq!(root(&[("server/go.mod", "module x\n"), ("server/main.go", "package main\n\nfunc main() {}\n")]), "server");
        // A script that happens to be called server.js is no server to deploy.
        assert_eq!(root(&[("tools/mock/server.js", ""), ("README.md", "")]), "");
        // A language's preset names a server by its folder, not a library or a tool.
        let go = "package main\n\nfunc main() {}\n";
        let f = look(&[("tools/lint/go.mod", "module x\n"), ("tools/lint/main.go", go), ("packages/api-types/go.mod", "module y\n"), ("packages/api-types/main.go", go), ("services/user-api/go.mod", "module z\n"), ("services/user-api/main.go", go)]);
        assert_eq!(f.apps, [App { folder: "services/user-api".into(), framework: "go", name: "Go" }]);
        assert_eq!(f.root, "services/user-api");
        // Listed, but with no code that serves: not an app.
        assert_eq!(look(&[("jobs/requirements.txt", "requests\n"), ("jobs/run.py", "print(1)")]).apps, []);
    }

    #[test]
    fn a_workspace_that_lists_its_apps_framework_at_the_top() {
        let top = r#"{"workspaces": ["apps/*"], "devDependencies": {"next": "16"}}"#;
        assert_eq!(root(&[("package.json", top), ("apps/web/package.json", NEXT), ("apps/web/app/page.tsx", "")]), "apps/web");
        // Nothing below it: the top.
        assert_eq!(root(&[("package.json", top), ("packages/x/index.js", "")]), "");
    }

    #[test]
    fn a_folders_own_config_names_its_framework() {
        let f = look(&[("a/package.json", VITE), ("a/vercel.json", r#"{"framework": null}"#), ("b/package.json", VITE), ("b/vercel.json", r#"{"framework": "astro"}"#)]);
        assert_eq!(f.apps, [App { folder: "b".into(), framework: "astro", name: "Astro" }]);
    }

    #[test]
    fn a_huge_repository_is_cut_from_its_deepest_folders() {
        let paths: Vec<String> = (0..MAX_FOLDERS).map(|i| format!("data/{i}/x.txt")).collect();
        let f = look(&paths.iter().map(|p| (p.as_str(), "")).chain([("web/package.json", VITE)]).collect::<Vec<_>>());
        assert_eq!((f.folders.len(), f.complete, f.root.as_str()), (MAX_FOLDERS, false, "web"));
        assert!(f.folders.contains(&"data".to_owned()) && f.folders.contains(&"web".to_owned()));
    }

    #[test]
    fn paths_stay_inside() {
        assert!(safe("apps/web/package.json") && safe("a b/ü"));
        for path in ["", "../x", "a/../../x", "/etc/passwd", "a//b", "a\\b", "./a"] {
            assert!(!safe(path), "{path}");
        }
    }

    fn source_zip(files: &[(&str, &str)]) -> Cursor<Vec<u8>> {
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, text) in files {
            writer.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
            writer.write_all(text.as_bytes()).unwrap();
        }
        let mut bytes = writer.finish().unwrap();
        bytes.set_position(0);
        bytes
    }

    #[tokio::test]
    async fn source_zip_discovers_workspaces_and_applies_static_config() {
        let zip = source_zip(&[
            ("package.json", WORKSPACE),
            ("pnpm-lock.yaml", "lockfileVersion: '9.0'"),
            ("apps/web/package.json", VITE),
            ("apps/web/vercel.toml", "framework = 'vite'\nbuildCommand = 'pnpm run compile'\noutputDirectory = 'site'"),
            ("apps/web/src/main.ts", "throw new Error('must never run')"),
            ("docs/index.html", "<h1>Docs</h1>"),
            ("packages/ui/package.json", LIBRARY),
        ]);
        let found = inspect_source_zip(zip).await.unwrap();
        assert_eq!(found.root, "apps/web");
        assert_eq!(found.folders, ["apps", "apps/web", "apps/web/src", "docs", "packages", "packages/ui"]);
        assert!(found.complete);
        assert_eq!(found.apps.iter().map(|a| (a.folder.as_str(), a.framework)).collect::<Vec<_>>(), [("apps/web", "vite"), ("docs", "static")]);
        let web = &found.details["apps/web"];
        assert_eq!((web.manager, web.build.as_deref(), web.output.as_deref(), web.workspace), (Some("pnpm"), Some("pnpm run compile"), Some("site"), Some(true)));
        assert_eq!(found.details["docs"].output.as_deref(), Some("."));
    }

    #[tokio::test]
    async fn source_zip_distinguishes_unknown_invalid_and_explicitly_unsupported() {
        let unknown = inspect_source_zip(source_zip(&[("README.md", "Notes"), ("vercel.ts", "throw new Error('must never run')")])).await.unwrap();
        assert_eq!(unknown.apps[0].framework, "unknown");
        assert_eq!(unknown.details[""].invalid, None);
        assert_eq!(unknown.details[""].unsupported, None);

        let bad = inspect_source_zip(source_zip(&[
            ("vercel.json", r#"{"framework":"definitely-unsupported"}"#),
            ("apps/invalid/package.json", "{"),
            ("apps/web/package.json", VITE),
        ])).await.unwrap();
        assert_eq!(bad.root, "apps/web");
        assert_eq!(bad.details[""].unsupported, Some(true));
        assert_eq!(bad.details["apps/invalid"].invalid, Some(true));
        assert_eq!(bad.details["apps/invalid"].unsupported, None);
    }

    #[tokio::test]
    async fn source_zip_rejects_traversal_links_and_path_collisions() {
        for paths in [
            vec![("../escape", ""), ("index.html", "site")],
            vec![("C:/index.html", "site")],
            vec![("apps", ""), ("apps/index.html", "site")],
        ] {
            assert!(inspect_source_zip(source_zip(&paths)).await.is_err());
        }
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        writer.add_symlink("outside", "/etc/passwd", zip::write::SimpleFileOptions::default()).unwrap();
        let bytes = writer.finish().unwrap().into_inner();
        assert!(inspect_source_zip(bytes.as_slice()).await.is_err());
        assert!(inspect_source_zip(std::io::repeat(0).take(SOURCE_ZIP_BYTES + 1)).await.is_err());
    }

    #[tokio::test]
    async fn source_zip_ignores_external_manifest_paths() {
        let found = inspect_source_zip(source_zip(&[
            ("package.json", r#"{"main":"/etc/passwd","dependencies":{"express":"5"}}"#),
            ("apps/api/pyproject.toml", "[tool.vercel]\nentrypoint = '/etc/passwd:app'"),
        ])).await.unwrap();
        assert_eq!(found.details[""].invalid, Some(true));
        assert_eq!(found.details["apps/api"].invalid, Some(true));
        assert!(found.apps.iter().all(|app| app.framework == "unknown"));
    }

    /// A stand-in for GitHub with one repository, `ada/shop`: a commit, its tree and its files,
    /// each by its path as its hash. Counts what's asked.
    async fn serve_github(files: Vec<(&'static str, &'static str)>, asked: Arc<Mutex<Vec<String>>>) -> u16 {
        use serde_json::json;
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else { return };
                let mut head = Vec::new();
                let mut buf = [0u8; 4096];
                while !head.windows(4).any(|w| w == b"\r\n\r\n") {
                    match stream.read(&mut buf).await {
                        Ok(n) if n > 0 => head.extend_from_slice(&buf[..n]),
                        _ => break,
                    }
                }
                let path = String::from_utf8_lossy(&head).split_whitespace().nth(1).unwrap_or_default().to_owned();
                asked.lock().unwrap().push(path.clone());
                let hash = |path: &str| path.replace('/', "~");
                let answer = match path.as_str() {
                    "/repos/ada/shop/installation" => Some(json!({"id": 11})),
                    "/app/installations/11/access_tokens" => Some(json!({"token": "tok-11"})),
                    "/repos/ada/shop" => Some(json!({"id": 77, "full_name": "ada/shop", "private": true, "default_branch": "main", "pushed_at": null, "html_url": ""})),
                    "/repositories/77/git/ref/heads/main" => Some(json!({"object": {"sha": "c0ffee"}})),
                    "/repositories/77/git/trees/c0ffee?recursive=1" => {
                        let mut tree: Vec<Value> = files.iter().map(|(p, t)| json!({"path": p, "type": "blob", "mode": "100644", "sha": hash(p), "size": t.len()})).collect();
                        let folders: std::collections::BTreeSet<&str> = files.iter().flat_map(|(p, _)| p.match_indices('/').map(|(at, _)| &p[..at])).collect();
                        tree.extend(folders.into_iter().map(|p| json!({"path": p, "type": "tree", "mode": "040000", "sha": hash(p)})));
                        Some(json!({"tree": tree, "truncated": false}))
                    }
                    p => p.strip_prefix("/repositories/77/git/blobs/").and_then(|sha| files.iter().find(|(p, _)| hash(p) == sha)).map(|(_, text)| {
                        // In lines, as GitHub gives it.
                        let content: Vec<String> = STANDARD.encode(text).as_bytes().chunks(60).map(|c| format!("{}\n", String::from_utf8_lossy(c))).collect();
                        json!({"encoding": "base64", "content": content.concat()})
                    }),
                };
                let (status, body) = answer.map_or(("404 Not Found", json!({"message": "Not Found"})), |a| ("200 OK", a));
                let body = body.to_string();
                let answer = format!("HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
                let _ = stream.write_all(answer.as_bytes()).await;
                let _ = stream.shutdown().await;
            }
        });
        port
    }

    #[tokio::test]
    async fn only_the_files_that_say_what_an_app_is_are_fetched() {
        let made = std::process::Command::new("openssl").args(["genrsa", "-traditional", "2048"]).stderr(std::process::Stdio::null()).output();
        let Some(pem) = made.ok().and_then(|out| String::from_utf8(out.stdout).ok()).filter(|pem| pem.contains("BEGIN RSA PRIVATE KEY")) else {
            eprintln!("skipped: no openssl here");
            return;
        };
        let asked = Arc::new(Mutex::new(Vec::new()));
        let files = vec![
            ("package.json", WORKSPACE),
            ("apps/web/package.json", r#"{"name": "web", "scripts": {"build": "vite build"}, "devDependencies": {"vite": "8", "typescript": "6"}}"#),
            ("apps/web/src/main.ts", "secret()"),
            ("server/package.json", EXPRESS),
            ("server/src/index.js", "const app = require('express')()\napp.listen(3000)"),
            ("server/src/keys.js", "secret()"),
            ("packages/ui/package.json", LIBRARY),
        ];
        let port = serve_github(files, asked.clone()).await;
        let app = serde_json::from_value(serde_json::json!({
            "id": 4242, "slug": "orbit-test", "name": "orbit (test)", "client_id": "Iv1.test", "html_url": "https://github.com/apps/orbit-test",
            "owner": {"id": 1, "login": "ada"}, "callback": "https://dash.example.com/auth/github/callback", "callbacks": [], "webhook": "",
        }))
        .unwrap();
        let api = Api { http: crate::fetch::Http::new().unwrap(), base: format!("http://127.0.0.1:{port}"), app, key: super::super::key_of(&pem).unwrap(), tokens: Mutex::default(), listed: Mutex::default() };

        let found = api.folders("ada/shop", None).await.unwrap();
        assert_eq!((found.branch.as_str(), found.root.as_str(), found.complete), ("main", "apps/web", true));
        assert_eq!(found.apps.iter().map(|a| (a.folder.as_str(), a.name)).collect::<Vec<_>>(), [("apps/web", "Vite"), ("server", "Express")]);
        let mut read: Vec<String> = asked.lock().unwrap().iter().filter_map(|p| p.strip_prefix("/repositories/77/git/blobs/").map(str::to_owned)).collect();
        read.sort();
        assert_eq!(read, ["apps~web~package.json", "package.json", "packages~ui~package.json", "server~package.json", "server~src~index.js"], "manifests, and a server's entry");

        // The same commit again: nothing of it is read twice.
        let before = asked.lock().unwrap().len();
        assert_eq!(api.folders("ada/shop", Some("main")).await.unwrap(), found);
        assert!(asked.lock().unwrap()[before..].iter().all(|p| !p.contains("/trees/") && !p.contains("/blobs/")));
        // Workspace calls can use the same result only after checking both live identities.
        let workspace = api.workspace_folders("ada/shop", None, 77, 11).await.unwrap();
        assert_eq!(workspace["branch"], found.branch);
        assert_eq!(workspace["sha"], "c0ffee");
        assert_eq!(workspace["root"], found.root);
        assert_eq!(workspace["apps"], serde_json::to_value(found.apps).unwrap());
        assert_eq!(workspace["details"]["apps/web"]["manager"], "npm");
        assert_eq!(workspace["details"]["apps/web"]["build"], "npm run build");
        assert_eq!(workspace["details"]["apps/web"]["output"], "dist");
        assert_eq!(workspace["details"]["apps/web"]["workspace"], true);
        let before = asked.lock().unwrap().len();
        for (repository, installation) in [(76, 11), (77, 12)] {
            assert!(api.workspace_folders("ada/shop", None, repository, installation).await.is_err());
        }
        assert!(asked.lock().unwrap()[before..].iter().all(|p| !p.contains("/git/")));
        // No such branch, and a repository the app doesn't reach.
        assert!(format!("{:#}", api.folders("ada/shop", Some("nope")).await.unwrap_err()).contains("ada/shop has no branch nope"));
        assert!(api.folders("grace/notes", None).await.is_err());
    }
}
