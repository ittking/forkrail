//! Authorization for Git operations on workspace projects.
use anyhow::{Context, Result, bail};
use aws_sdk_dynamodb::{
    Client,
    types::{AttributeValue as A, ConditionCheck, TransactWriteItem},
};
use serde::Deserialize;

use super::{Api, Connect, GitLink, Method, Project, Push, Pushed, check_project, check_repo_name};
use crate::{
    deploy::{Ctx, new_project, project_record},
    state,
};

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Guard {
    pub workspace_id: String,
    pub workspace_slug: String,
    pub project_name: String,
    pub repository_id: u64,
    pub installation_id: u64,
    pub revision: String,
}

fn hex(s: &str, len: usize) -> bool {
    s.len() == len
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn project_id(id: &str) -> bool {
    id.strip_prefix("prj-").is_some_and(|s| hex(s, 32))
}

fn uuid(s: &str) -> bool {
    let lengths = [8, 4, 4, 4, 12];
    s.split('-').count() == lengths.len() && s.split('-').zip(lengths).all(|(s, len)| hex(s, len))
}

fn slug(s: &str) -> bool {
    let label = |c: u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    s.len() <= 40
        && s.bytes().next().is_some_and(label)
        && s.bytes().last().is_some_and(label)
        && s.bytes().all(|c| label(c) || c == b'-')
}

pub fn enabled() -> bool {
    std::env::var("ORBIT_WORKSPACE_GIT").as_deref() == Ok("1")
        && std::env::var("ORBIT_DATA").as_deref() != Ok("sample")
}

pub(super) fn legacy(project: &str, link: Option<&GitLink>) -> Result<()> {
    if project_id(project) || link.is_some_and(|link| link.workspace_id.is_some()) {
        bail!("workspace Git requires a scoped request");
    }
    Ok(())
}

fn s(value: &str) -> A {
    A::S(value.into())
}
fn n(value: u64) -> A {
    A::N(value.to_string())
}
type Row = std::collections::HashMap<String, A>;
fn field<'a>(row: &'a Row, name: &str) -> Result<&'a str> {
    row.get(name)
        .and_then(|v| v.as_s().ok())
        .map(String::as_str)
        .context("workspace Git authorization denied")
}

struct Table {
    db: Client,
    name: String,
}
impl Table {
    async fn read(&self, pk: &str, sk: &str) -> Result<Row> {
        self.db
            .get_item()
            .table_name(&self.name)
            .key("pk", s(pk))
            .key("sk", s(sk))
            .consistent_read(true)
            .send()
            .await
            .context("workspace Git authorization store unavailable")?
            .item
            .context("workspace Git authorization denied")
    }

    fn check(&self, pk: &str, sk: &str, fields: &[(&str, A)]) -> Result<TransactWriteItem> {
        let mut item = ConditionCheck::builder()
            .table_name(&self.name)
            .key("pk", s(pk))
            .key("sk", s(sk));
        let mut terms = Vec::new();
        for (i, (key, value)) in fields.iter().enumerate() {
            let name = format!("#a{i}");
            let arg = format!(":v{i}");
            terms.push(format!("{name} = {arg}"));
            item = item
                .expression_attribute_names(name, *key)
                .expression_attribute_values(arg, value.clone());
        }
        Ok(TransactWriteItem::builder()
            .condition_check(item.condition_expression(terms.join(" AND ")).build()?)
            .build())
    }
}

/// All facts come from the dashboard's canonical rows. Compare them in a single transaction
/// immediately before changing the native link or dispatching a build.
pub(super) struct Authorized<'a> {
    table: Table,
    checks: Vec<TransactWriteItem>,
    pub guard: &'a Guard,
    pub repository: String,
    pub branch: String,
    pub directory: String,
}

impl<'a> Authorized<'a> {
    pub async fn recheck(&self) -> Result<()> {
        self.table
            .db
            .transact_write_items()
            .set_transact_items(Some(self.checks.clone()))
            .send()
            .await
            .context("workspace Git authorization no longer current")?;
        Ok(())
    }

    async fn read(
        ctx: &Ctx,
        project: &str,
        guard: &'a Guard,
        actor: Option<&str>,
        phase: &str,
    ) -> Result<Self> {
        let uid = actor
            .and_then(|s| s.strip_prefix("workspace:"))
            .filter(|s| uuid(s))
            .context("workspace Git authorization denied")?;
        if !enabled()
            || !project_id(project)
            || !uuid(&guard.workspace_id)
            || !slug(&guard.workspace_slug)
            || !slug(&guard.project_name)
            || !hex(&guard.revision, 32)
            || guard.repository_id == 0
            || guard.installation_id == 0
        {
            bail!("workspace Git authorization denied");
        }
        let table = Table {
            db: Client::new(&ctx.config),
            name: std::env::var("ORBIT_WEB_TABLE").unwrap_or_else(|_| "orbit-web".into()),
        };
        let space = format!("spaces-space#{}", guard.workspace_slug);
        let user = format!("spaces-user#{uid}");
        let account = table.read(&user, "account").await?;
        let email = field(&account, "email")?;
        let inbox = format!("spaces-email#{email}");
        let inbox_sk = format!("space#{}", guard.workspace_slug);
        let identity = table.read(&inbox, &inbox_sk).await?;
        let member_id = field(&identity, "id")?;
        if !uuid(member_id) {
            bail!("workspace Git authorization denied");
        }
        let member_sk = format!("member#{member_id}");
        let member = table.read(&space, &member_sk).await?;
        let role = field(&member, "role")?;
        if !matches!(role, "owner" | "admin") {
            bail!("workspace Git authorization denied");
        }
        let live = format!("workspace-git-live#{}", guard.workspace_id);
        let live_sk = format!("project#{project}");
        let row = table.read(&live, &live_sk).await?;
        let repository = field(&row, "repository")?.to_owned();
        check_repo_name(&repository)?;
        let branch = field(&row, "branch")?.to_owned();
        let directory = field(&row, "directory")?.to_owned();
        let grant_revision = field(&row, "grantRevision")?;
        if !hex(grant_revision, 32) {
            bail!("workspace Git authorization denied");
        }
        let projects = format!("workspace-projects#{}", guard.workspace_id);
        let grants = format!("workspace-git-grants#{}", guard.workspace_id);
        let grant_sk = format!("repo#{}", repository.to_ascii_lowercase());
        let checks = vec![
            table.check(&user, "account", &[("id", s(uid)), ("email", s(email))])?,
            table.check(
                &space,
                "space",
                &[
                    ("id", s(&guard.workspace_id)),
                    ("slug", s(&guard.workspace_slug)),
                ],
            )?,
            table.check(
                &inbox,
                &inbox_sk,
                &[("id", s(member_id)), ("spaceId", s(&guard.workspace_id))],
            )?,
            table.check(
                &space,
                &member_sk,
                &[
                    ("spaceId", s(&guard.workspace_id)),
                    ("email", s(email)),
                    ("role", s(role)),
                    ("pending", A::Bool(false)),
                ],
            )?,
            table.check(
                &projects,
                &format!("project#{}", guard.project_name),
                &[("id", s(project)), ("name", s(&guard.project_name))],
            )?,
            table.check(
                &grants,
                &grant_sk,
                &[
                    ("enabled", A::Bool(true)),
                    ("revision", s(grant_revision)),
                    ("repository", s(&repository)),
                    ("repositoryId", n(guard.repository_id)),
                    ("installationId", n(guard.installation_id)),
                ],
            )?,
            table.check(
                &live,
                &live_sk,
                &[
                    ("projectId", s(project)),
                    ("uid", s(uid)),
                    ("phase", s(phase)),
                    ("revision", s(&guard.revision)),
                    ("grantRevision", s(grant_revision)),
                    ("repository", s(&repository)),
                    ("repositoryId", n(guard.repository_id)),
                    ("installationId", n(guard.installation_id)),
                    ("branch", s(&branch)),
                    ("directory", s(&directory)),
                ],
            )?,
        ];
        let auth = Self {
            table,
            checks,
            guard,
            repository,
            branch,
            directory,
        };
        auth.recheck().await?;
        Ok(auth)
    }

    pub(super) fn link(&self, project: &Project, id: &str, existing: bool) -> Result<()> {
        if project.name != id || super::push_refused(project, None).is_some() {
            bail!("workspace Git authorization denied");
        }
        match &project.git {
            None if !existing => Ok(()),
            Some(link)
                if link.workspace_id.as_deref() == Some(&self.guard.workspace_id)
                    && link.repo_id == self.guard.repository_id
                    && link.installation_id == self.guard.installation_id =>
            {
                Ok(())
            }
            _ => bail!("workspace Git authorization denied"),
        }
    }

    pub(super) async fn token(&self, api: &Api) -> Result<String> {
        #[derive(Deserialize)]
        struct Granted {
            token: String,
        }
        let path = format!(
            "/app/installations/{}/access_tokens",
            self.guard.installation_id
        );
        let granted: Granted = api
            .call(
                Method::POST,
                &path,
                &api.jwt()?,
                Some(serde_json::json!({"repository_ids": [self.guard.repository_id], "permissions": {"contents": "read"}})),
            )
            .await?;
        Ok(granted.token)
    }

    pub(super) fn active_link(&self, project: &Project, id: &str) -> Result<()> {
        self.link(project, id, true)?;
        let link = project
            .git
            .as_ref()
            .context("workspace Git connection missing")?;
        if link.repo != self.repository
            || link.production_branch != self.branch
            || link.root.as_deref().unwrap_or_default() != self.directory
        {
            bail!("workspace Git connection changed");
        }
        Ok(())
    }

    pub(super) async fn branch_tip(
        &self,
        api: &Api,
        token: &str,
        branch: &str,
    ) -> Result<Option<String>> {
        super::check_branch(branch)?;
        if branch
            .split('/')
            .any(|part| part.starts_with('.') || part.ends_with(".lock"))
            || branch.ends_with('.')
            || branch.contains("@{")
            || branch == "@"
        {
            bail!("invalid workspace Git branch");
        }
        #[derive(Deserialize)]
        struct Reference {
            #[serde(rename = "ref")]
            name: String,
            object: Object,
        }
        #[derive(Deserialize)]
        struct Object {
            #[serde(rename = "type")]
            kind: String,
            sha: String,
        }
        let path = format!(
            "/repositories/{}/git/ref/heads/{}",
            self.guard.repository_id,
            super::encode_rev(branch)
        );
        let found: Reference = match api.call(Method::GET, &path, token, None).await {
            Ok(found) => found,
            Err(error) if super::refused(&error, 404) => return Ok(None),
            Err(error) => return Err(error),
        };
        if found.name != format!("refs/heads/{branch}")
            || found.object.kind != "commit"
            || !hex(&found.object.sha, 40)
        {
            bail!("workspace Git branch identity changed");
        }
        Ok(Some(found.object.sha))
    }
}

pub async fn connect(
    ctx: &Ctx,
    guard: &Guard,
    c: Connect,
    api: impl AsyncFnOnce() -> Result<std::sync::Arc<Api>>,
) -> Result<GitLink> {
    let auth = Authorized::read(ctx, &c.project, guard, c.actor.as_deref(), "pending").await?;
    check_project(&c.project)?;
    if c.repo != auth.repository
        || c.branch.as_deref() != Some(&auth.branch)
        || c.root.as_deref().unwrap_or_default() != auth.directory
        || c.workspace
    {
        bail!("workspace Git authorization denied");
    }
    let key = state::project_key(&c.project);
    let previous = ctx.store.get::<Project>(&key).await?;
    let mut project = previous
        .as_ref()
        .map(|(p, _)| p.clone())
        .unwrap_or_else(|| new_project(&c.project));
    auth.link(&project, &c.project, false)?;
    super::check_branch(&auth.branch)?;
    let root = super::check_root(&auth.directory)?;
    let api = api().await?;
    let token = auth.token(&api).await?;
    let repo: super::Repo = api
        .call(
            Method::GET,
            &format!("/repositories/{}", guard.repository_id),
            &token,
            None,
        )
        .await?;
    if repo.id != guard.repository_id || repo.full_name != auth.repository {
        bail!("workspace Git repository identity changed");
    }
    if auth.branch_tip(&api, &token, &auth.branch).await?.is_none() {
        bail!("workspace Git branch does not exist");
    }
    let link = GitLink {
        repo_id: repo.id,
        repo: repo.full_name,
        installation_id: guard.installation_id,
        production_branch: auth.branch.clone(),
        root,
        workspace: false,
        private: repo.private,
        connected_at: project
            .git
            .as_ref()
            .map(|link| link.connected_at.clone())
            .unwrap_or_else(state::now_rfc3339),
        connected_by: c.actor,
        workspace_id: Some(guard.workspace_id.clone()),
    };
    project.git = Some(link.clone());
    auth.recheck().await?;
    let saved = match previous {
        Some((_, version)) => ctx.store.replace(&key, &project, &version).await?,
        None => ctx.store.create(&key, &project).await?,
    };
    if !saved {
        bail!("workspace Git project changed");
    }
    Ok(link)
}

pub async fn disconnect(
    ctx: &Ctx,
    project: &str,
    guard: &Guard,
    actor: Option<&str>,
) -> Result<GitLink> {
    let auth = Authorized::read(ctx, project, guard, actor, "pending").await?;
    let key = state::project_key(project);
    let (mut record, version) = ctx
        .store
        .get::<Project>(&key)
        .await?
        .context("workspace Git project missing")?;
    auth.link(&record, project, true)?;
    let link = record
        .git
        .take()
        .context("workspace Git connection missing")?;
    auth.recheck().await?;
    if !ctx.store.replace(&key, &record, &version).await? {
        bail!("workspace Git project changed");
    }
    Ok(link)
}

pub async fn push(
    ctx: &Ctx,
    guard: &Guard,
    push: Push,
    actor: Option<&str>,
    api: impl AsyncFnOnce() -> Result<std::sync::Arc<Api>>,
) -> Result<Pushed> {
    if push.repo_id != guard.repository_id
        || !push.webhook
        || push.sha.as_deref().is_none_or(|sha| !hex(sha, 40))
        || push.hook.is_some()
    {
        bail!("workspace Git authorization denied");
    }
    let auth = Authorized::read(ctx, &push.project, guard, actor, "active").await?;
    let project = project_record(ctx, &push.project).await?;
    auth.active_link(&project, &push.project)?;
    let api = api().await?;
    super::push_with(ctx, &api, push, Some(&auth)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workspace_project_ids_are_reserved_in_legacy_git() {
        assert!(legacy("prj-0123456789abcdef0123456789abcdef", None).is_err());
        assert!(legacy("app", None).is_ok());
        assert!(!project_id("prj-123"));
        assert!(!project_id("prj-0123456789abcdef0123456789abcdeF"));
    }
}
