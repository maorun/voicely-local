//! Manual release check. One user action sends one anonymous GET request. The request carries no version, no ID and no cookie.
use serde::{Deserialize, Serialize};
use std::{io::Read, time::Duration};

const MAX_RESPONSE_BYTES: u64 = 65_536;

const LATEST_RELEASE_API: &str = "https://api.github.com/repos/maorun/voicely-local/releases/latest";
const RELEASE_PAGE: &str = "https://github.com/maorun/voicely-local/releases/latest";

#[derive(Deserialize)]
struct ReleaseResponse { tag_name: String }

#[derive(Serialize, Debug, PartialEq, Eq)] #[serde(rename_all = "camelCase")]
pub struct ReleaseCheck { pub latest_version: String, pub newer: bool, pub url: String }

/// Parses `v1.2.3` or `1.2.3` into numeric parts. Returns None for any other form.
pub fn parse_version(text: &str) -> Option<Vec<u64>> {
    let trimmed = text.trim().trim_start_matches(['v', 'V']);
    if trimmed.is_empty() || trimmed.len() > 32 { return None; }
    trimmed.split('.').map(|part| if part.is_empty() || part.len() > 9 { None } else { part.parse::<u64>().ok() }).collect()
}

/// True when `latest` is a higher version than `current`. Missing parts count as zero.
pub fn is_newer(latest: &[u64], current: &[u64]) -> bool {
    for index in 0..latest.len().max(current.len()) {
        let (a, b) = (latest.get(index).copied().unwrap_or(0), current.get(index).copied().unwrap_or(0));
        if a != b { return a > b; }
    }
    false
}

pub fn evaluate(tag: &str, current: &str) -> Result<ReleaseCheck, String> {
    let latest = parse_version(tag).ok_or("Der neueste Release-Tag hat kein Versionsformat.")?;
    let installed = parse_version(current).ok_or("Die installierte Version ist unbekannt.")?;
    let latest_version = latest.iter().map(u64::to_string).collect::<Vec<_>>().join(".");
    Ok(ReleaseCheck { newer: is_newer(&latest, &installed), latest_version, url: RELEASE_PAGE.to_string() })
}

/// Reads the latest release tag. The caller starts this only from a button click.
pub fn check(current: &str) -> Result<ReleaseCheck, String> {
    let client = reqwest::blocking::Client::builder().timeout(Duration::from_secs(10)).user_agent("voicely-local").build().map_err(|e| format!("Update-Prüfung nicht möglich: {e}"))?;
    let response = client.get(LATEST_RELEASE_API).header(reqwest::header::ACCEPT, "application/vnd.github+json").send().map_err(|_| "GitHub ist nicht erreichbar.".to_string())?;
    if !response.status().is_success() { return Err(format!("GitHub antwortete mit Status {}.", response.status().as_u16())); }
    let release = parse_release(response)?;
    evaluate(&release.tag_name, current)
}

/// Reads at most `MAX_RESPONSE_BYTES`. The host is untrusted input, so an oversized body fails.
fn parse_release(response: reqwest::blocking::Response) -> Result<ReleaseResponse, String> {
    let invalid = || "Die Antwort von GitHub ist ungültig.".to_string();
    let mut body = String::new();
    response.take(MAX_RESPONSE_BYTES + 1).read_to_string(&mut body).map_err(|_| invalid())?;
    if body.len() as u64 > MAX_RESPONSE_BYTES { return Err("Die Antwort von GitHub ist zu groß.".into()); }
    serde_json::from_str(&body).map_err(|_| invalid())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn equal_version_is_not_newer() {
        let result = evaluate("v0.1.28", "0.1.28").expect("check");
        assert!(!result.newer);
        assert_eq!(result.latest_version, "0.1.28");
    }

    #[test]
    fn higher_version_is_newer_and_links_the_release_page() {
        let result = evaluate("v0.2.0", "0.1.28").expect("check");
        assert!(result.newer);
        assert_eq!(result.url, RELEASE_PAGE);
        assert!(evaluate("0.1.100", "0.1.28").expect("check").newer);
    }

    #[test]
    fn lower_version_is_not_newer() {
        assert!(!evaluate("v0.1.2", "0.1.28").expect("check").newer);
    }

    #[test]
    fn invalid_tags_are_rejected() {
        assert!(evaluate("nightly", "0.1.28").is_err());
        assert!(evaluate("v1..2", "0.1.28").is_err());
        assert!(evaluate("v1.2.3", "unbekannt").is_err());
    }
}
