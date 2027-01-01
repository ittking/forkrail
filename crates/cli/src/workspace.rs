use std::path::PathBuf;

use anyhow::{Context, Result, bail};
use bytes::Bytes;
use clap::Subcommand;
use orbit_cli::{api, login, mcp};
use serde_json::{Map, Value, json};
use tokio::io::AsyncReadExt;

#[derive(Subcommand)]
pub(super) enum Command {
    /// List projects in the configured workspace.
    #[command(visible_alias = "ls")]
    Projects,
    /// List deployments by internal project ID.
    Deployments { id: String },
    /// Upload a ZIP of at most 16 MiB. Requires a workspace write token.
    #[command(visible_alias = "deploy")]
    Upload { id: String, zip: PathBuf },
    /// Send a workspace API action with a JSON object (use - for stdin).
    Call {
        action: String,
        #[arg(value_name = "JSON")]
        payload: Option<String>,
        #[arg(long)]
        op: Option<String>,
        #[arg(long)]
        id: Option<String>,
    },
    /// Show the current workspace and the token owner's role.
    Whoami,
    /// Relay the configured workspace's read-only MCP over stdin and stdout.
    Mcp,
}

pub(super) async fn run(config: login::Workspace, command: Command) -> Result<()> {
    let client = api::WorkspaceClient::new(config)?;
    let answer = match command {
        Command::Projects => client.call("projects", Map::new()).await?,
        Command::Deployments { id } => {
            client
                .call("deployments", Map::from_iter([("id".into(), json!(id))]))
                .await?
        }
        Command::Upload { id, zip } => {
            api::workspace_project_id(&id)?;
            let metadata = tokio::fs::metadata(&zip)
                .await
                .context("reading ZIP file metadata")?;
            if !metadata.is_file()
                || metadata.len() == 0
                || metadata.len() > api::WORKSPACE_ZIP_MAX as u64
            {
                bail!("supply a ZIP file between 1 byte and 16 MiB");
            }
            let file = tokio::fs::File::open(zip)
                .await
                .context("opening ZIP file")?;
            let mut body = Vec::new();
            file.take(api::WORKSPACE_ZIP_MAX as u64 + 1)
                .read_to_end(&mut body)
                .await
                .context("reading ZIP file")?;
            client.upload(&id, Bytes::from(body)).await?
        }
        Command::Call {
            action,
            payload,
            op,
            id,
        } => {
            let mut data = match payload.as_deref() {
                Some("-") => {
                    let mut bytes = Vec::new();
                    tokio::io::stdin()
                        .take(api::WORKSPACE_JSON_MAX as u64 + 1)
                        .read_to_end(&mut bytes)
                        .await
                        .context("reading JSON from stdin")?;
                    parse_data(&bytes)?
                }
                Some(json) => parse_data(json.as_bytes())?,
                None => Map::new(),
            };
            for (key, value) in [("op", op), ("id", id)] {
                if let Some(value) = value {
                    if data.contains_key(key) {
                        bail!("provide {key} either as a flag or in JSON");
                    }
                    data.insert(key.into(), Value::String(value));
                }
            }
            client.call(&action, data).await?
        }
        Command::Whoami => {
            let view = client.call("view", Map::new()).await?;
            view.get("current")
                .filter(|v| v.is_object())
                .cloned()
                .context("workspace API did not return the current workspace")?
        }
        Command::Mcp => return mcp::serve_workspace(&client).await,
    };
    println!("{}", serde_json::to_string_pretty(&answer)?);
    Ok(())
}

fn parse_data(bytes: &[u8]) -> Result<Map<String, Value>> {
    if bytes.len() > api::WORKSPACE_JSON_MAX {
        bail!("workspace call input exceeds 8 KiB");
    }
    serde_json::from_slice(bytes)
        .map_err(|_| anyhow::anyhow!("workspace call input must be a JSON object"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::Parser;

    #[test]
    fn workspace_dispatch_blocks_instance_commands() {
        for args in [
            vec!["login"],
            vec!["logout"],
            vec!["deploy"],
            vec!["server", "doctor"],
        ] {
            let cli = crate::Cli::try_parse_from(std::iter::once("orbit").chain(args)).unwrap();
            assert!(crate::workspace_command(cli.command).is_err());
        }
        let cli = crate::Cli::try_parse_from(["orbit", "ls"]).unwrap();
        assert!(matches!(
            crate::workspace_command(cli.command).unwrap(),
            Command::Projects
        ));
    }

    #[test]
    fn workspace_call_accepts_payload_and_global_json_flag() {
        let cli = crate::Cli::try_parse_from([
            "orbit",
            "workspace",
            "call",
            "releases",
            "{}",
            "--op",
            "list",
            "--json",
        ])
        .unwrap();
        assert!(cli.json);
        assert!(matches!(cli.command,
            crate::Command::Workspace { command: Command::Call { action, payload: Some(payload), op: Some(op), id: None } }
                if action == "releases" && payload == "{}" && op == "list"));
        assert!(parse_data(b"[]").is_err());
        assert!(parse_data(br#"{"op":"list"}"#).is_ok());
    }
}
