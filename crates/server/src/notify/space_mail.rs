//! Workspace mail uses the local notifier and separate process-only SMTP settings.

use anyhow::{Result, bail};
use hyper::Uri;
use serde_json::{Value, json};

use super::{Notify, mail, words};

const UNAVAILABLE: &str = "mail_unavailable";
const FAILED: &str = "mail_failed";

impl Notify {
    pub(super) async fn space_mail(&self, request: &Value) -> Value {
        let reply = |error: &str| json!({"ok": false, "error": error});
        if std::env::var("ORBIT_DATA").as_deref() == Ok("sample") {
            return reply(UNAVAILABLE);
        }
        let Some(to) = request["to"].as_str().filter(|s| mail::valid(s)) else { return reply(FAILED) };
        let env = |name: &str| std::env::var(name).ok();
        let origin = if env("ORBIT_LOCAL_CONSOLE").as_deref() == Some("1") {
            Some("http://127.0.0.1:3041".to_owned())
        } else {
            env("ORBIT_CONSOLE_ORIGIN")
        };
        let letter = match render(request, origin.as_deref()) {
            Ok(letter) => letter,
            Err(code) => return reply(code),
        };
        let Ok(config) = Smtp::read(env) else {
            tracing::warn!("workspace SMTP is missing or misconfigured");
            return reply(UNAVAILABLE);
        };
        let Ok(http) = self.http.as_ref() else { return reply(UNAVAILABLE) };
        if mail::send(http, &config.server(), &mail::From { address: &config.from, name: &config.name }, to, &letter).await.is_err() {
            // Provider replies can contain credentials, addresses or message content.
            tracing::warn!("workspace SMTP delivery failed");
            return reply(FAILED);
        }
        json!({"ok": true})
    }
}

struct Smtp {
    host: String,
    port: u16,
    tls: bool,
    from: String,
    name: String,
    login: Option<(String, String)>,
}

impl Smtp {
    fn read(env: impl Fn(&str) -> Option<String>) -> Result<Self> {
        let setting = |key| env(key).map(|s| s.trim().to_owned()).filter(|s| !s.is_empty());
        let Some(host) = setting("ORBIT_SPACE_SMTP_HOST").filter(|host| {
            host.len() <= 253 && host.split('.').all(|label| {
                !label.is_empty() && label.len() <= 63 && !label.starts_with('-') && !label.ends_with('-')
                    && label.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            })
        }) else { bail!("invalid SMTP host") };
        let Some(from) = setting("ORBIT_SPACE_SMTP_FROM").filter(|s| mail::valid(s)) else { bail!("invalid SMTP sender") };
        let port = setting("ORBIT_SPACE_SMTP_PORT").map(|s| s.parse::<u16>()).transpose()?;
        if port == Some(0) {
            bail!("invalid SMTP port");
        }
        let tls = match setting("ORBIT_SPACE_SMTP_SECURITY").as_deref() {
            None => port == Some(465),
            Some("tls") => true,
            Some("starttls") => false,
            Some(_) => bail!("invalid SMTP security"),
        };
        let user = setting("ORBIT_SPACE_SMTP_USER");
        // Preserve significant whitespace in passwords.
        let password = env("ORBIT_SPACE_SMTP_PASSWORD").filter(|s| !s.is_empty());
        let login = match (user, password) {
            (Some(user), Some(password)) => Some((user, password)),
            (None, None) => None,
            _ => bail!("incomplete SMTP login"),
        };
        Ok(Self {
            host,
            port: port.unwrap_or(if tls { 465 } else { 587 }),
            tls,
            from,
            name: setting("ORBIT_SPACE_SMTP_FROM_NAME").unwrap_or_else(|| "Orbit".into()),
            login,
        })
    }

    fn server(&self) -> mail::Server<'_> {
        mail::Server {
            host: &self.host,
            port: self.port,
            tls: self.tls,
            login: self.login.as_ref().map(|(user, password)| (user.as_str(), password.as_str())),
        }
    }
}

fn sign_in(origin: &str) -> Option<String> {
    let raw = origin.trim();
    if raw == "http://127.0.0.1:3041" && std::env::var("ORBIT_LOCAL_CONSOLE").as_deref() == Ok("1") {
        return Some(format!("{raw}/sign-in"));
    }
    let url = raw.parse::<Uri>().ok()?;
    let authority = url.authority()?;
    if url.scheme_str() != Some("https") || url.path() != "/" || url.query().is_some()
        || authority.host().is_empty() || authority.as_str().contains('@') || raw.contains('#')
    {
        return None;
    }
    Some(format!("https://{authority}/sign-in"))
}

fn render(request: &Value, origin: Option<&str>) -> std::result::Result<words::Written, &'static str> {
    let login = match request["kind"].as_str() {
        Some("space_login") => true,
        Some("space_invite") => false,
        _ => return Err(FAILED),
    };
    let zh = request["locale"].as_str().unwrap_or_default().split(['-', '_'])
        .next().is_some_and(|language| language.eq_ignore_ascii_case("zh"));
    let value = request["value"].as_str().ok_or(FAILED)?;
    let (title, body, link) = if login {
        if !(4..=32).contains(&value.len()) || !value.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
            return Err(FAILED);
        }
        let (title, body) = if zh {
            ("Orbit 登录验证码", format!("你的 Orbit 工作空间登录验证码为 {value}。如果你没有尝试登录，请忽略这封邮件。"))
        } else {
            ("Your Orbit sign-in code", format!("Enter {value} to sign in to your Orbit workspace. If you didn’t try to sign in, you can ignore this email."))
        };
        (title, body, None)
    } else {
        let name = value.trim();
        if name.is_empty() || name.chars().count() > 160 || value.chars().any(char::is_control) {
            return Err(FAILED);
        }
        let link = origin.and_then(sign_in).ok_or(UNAVAILABLE)?;
        let (title, body) = if zh {
            ("Orbit 工作空间邀请", format!("你已受邀加入工作空间「{name}」。请使用收到这封邮件的邮箱登录 Orbit。"))
        } else {
            ("You’re invited to an Orbit workspace", format!("You’ve been invited to join the workspace “{name}”. Sign in to Orbit with the email address that received this invitation."))
        };
        (title, body, Some(link))
    };
    Ok(words::Mail {
        title,
        body: &body,
        link: link.as_deref(),
        action: if zh { "登录 Orbit" } else { "Sign in to Orbit" },
        settings: None,
    }.write_in(if zh { "zh-CN" } else { "en" }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn login_codes_are_only_in_the_message_body() {
        for (locale, subject, footer) in [
            ("zh-Hans", "Orbit 登录验证码", "由 Orbit 发送。"),
            ("en-US", "Your Orbit sign-in code", "Sent by orbit."),
        ] {
            let mail = render(&json!({"kind": "space_login", "value": "014293", "locale": locale}), None).unwrap();
            assert_eq!(mail.subject, subject);
            assert!(mail.text.contains("014293") && mail.html.contains("014293"));
            assert!(mail.text.contains(footer) && mail.html.contains(footer));
            assert!(!mail.subject.contains("014293") && !mail.html.contains("href="));
        }
        assert!(render(&json!({"kind": "space_login", "value": "1\r\nBcc: x@example.test"}), None).is_err());
    }

    #[test]
    fn invitation_only_links_to_the_configured_console() {
        let request = json!({
            "kind": "space_invite", "value": "<img src=x>", "locale": "zh_CN",
            "link": "https://untrusted.example.test/", "code": "123987",
        });
        let mail = render(&request, Some("https://console.example.test/")).unwrap();
        assert_eq!(mail.subject, "Orbit 工作空间邀请");
        assert!(mail.text.contains("<img src=x>") && mail.html.contains("&lt;img src=x&gt;"));
        assert!(mail.html.contains("href=\"https://console.example.test/sign-in\""));
        assert!(!mail.html.contains("<img") && !mail.text.contains("untrusted") && !mail.text.contains("123987"));
        assert!(render(&request, None).is_err());
        for bad in ["//console.example.test", "http://console.example.test", "https://a@console.example.test",
            "https://console.example.test/extra", "https://console.example.test/?code=1", "https://console.example.test/#fragment"] {
            assert!(sign_in(bad).is_none(), "{bad}");
        }
        let mail = render(&json!({"kind": "space_invite", "value": "Team", "locale": "fr"}), Some("https://console.example.test")).unwrap();
        assert_eq!(mail.subject, "You’re invited to an Orbit workspace");
    }

    #[test]
    fn smtp_defaults_to_starttls_and_requires_complete_authentication() {
        let base = |name: &str| match name {
            "ORBIT_SPACE_SMTP_HOST" => Some("smtp.example.test".to_owned()),
            "ORBIT_SPACE_SMTP_FROM" => Some("orbit@example.test".to_owned()),
            _ => None,
        };
        let default = Smtp::read(base).unwrap();
        assert_eq!((default.server().port, default.server().tls), (587, false));
        let tls = Smtp::read(|name| match name {
            "ORBIT_SPACE_SMTP_PORT" => Some("465".into()),
            "ORBIT_SPACE_SMTP_USER" => Some("orbit".into()),
            "ORBIT_SPACE_SMTP_PASSWORD" => Some(" test ".into()),
            _ => base(name),
        }).unwrap();
        assert_eq!((tls.server().port, tls.server().tls, tls.server().login), (465, true, Some(("orbit", " test "))));
        assert!(Smtp::read(|name| (name == "ORBIT_SPACE_SMTP_USER").then(|| "orbit".into()).or_else(|| base(name))).is_err());
        assert!(Smtp::read(|name| (name == "ORBIT_SPACE_SMTP_SECURITY").then(|| "plain".into()).or_else(|| base(name))).is_err());
    }
}
