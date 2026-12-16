//! The installed Windows app reads a DPAPI-protected credential store once.
//! No credential is sent through IPC or included in the executable.
use serde::Deserialize;
use std::{io::Read, path::Path, sync::OnceLock};
use tauri::{App, Manager};

const CONFIG_FILE: &str = "credentials.v1.dpapi";
const MAX_FILE: u64 = 64 * 1024;
static CREDENTIALS: OnceLock<Result<ProviderConfig, ConfigError>> = OnceLock::new();

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ConfigError {
    Missing,
    Path,
    Read,
    #[cfg(windows)]
    Decrypt,
    Invalid,
    #[cfg(not(windows))]
    Unsupported,
}

impl ConfigError {
    pub(crate) fn message(self) -> &'static str {
        match self {
            Self::Missing => "Credential store missing. Configure Podcast Index before retrying.",
            Self::Path | Self::Read => "Credential store cannot be read. Check the Onde AppData folder.",
            #[cfg(windows)]
            Self::Decrypt => "Credential store cannot be decrypted by this Windows account. Configure it again.",
            Self::Invalid => "Credential store is invalid. Configure Podcast Index again.",
            #[cfg(not(windows))]
            Self::Unsupported => "Credential store is not supported on this platform.",
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ProviderConfig {
    version: u32,
    key: String,
    secret: String,
}

fn validate(config: ProviderConfig) -> Result<ProviderConfig, ConfigError> {
    // Provider keys are printable ASCII without whitespace; reject invalid
    // authentication headers before any network request is attempted.
    if config.version != 1 || [&config.key, &config.secret].iter().any(|v| {
        v.is_empty() || v.len() > 4096 || !v.bytes().all(|b| (0x21..=0x7e).contains(&b))
    }) {
        return Err(ConfigError::Invalid);
    }
    Ok(config)
}

fn parse(bytes: &[u8]) -> Result<ProviderConfig, ConfigError> {
    validate(serde_json::from_slice(bytes).map_err(|_| ConfigError::Invalid)?)
}

fn read_blob(path: &Path) -> Result<Vec<u8>, ConfigError> {
    let file = std::fs::File::open(path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound { ConfigError::Missing } else { ConfigError::Read }
    })?;
    let mut bytes = Vec::new();
    file.take(MAX_FILE + 1).read_to_end(&mut bytes).map_err(|_| ConfigError::Read)?;
    if bytes.is_empty() || bytes.len() as u64 > MAX_FILE { return Err(ConfigError::Invalid); }
    Ok(bytes)
}

#[cfg(windows)]
fn decrypt(mut bytes: Vec<u8>) -> Result<ProviderConfig, ConfigError> {
    use std::{ptr::{null, null_mut}, slice};
    use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::{
        CryptUnprotectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN,
    }};
    let input = CRYPT_INTEGER_BLOB { cbData: bytes.len() as u32, pbData: bytes.as_mut_ptr() };
    let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
    // SAFETY: input lives through the call, output is initialized, and DPAPI
    // allocates output using LocalAlloc. Optional description/entropy/UI are null.
    let ok = unsafe { CryptUnprotectData(&input, null_mut(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output) };
    if ok == 0 { return Err(ConfigError::Decrypt); }
    if output.pbData.is_null() { return Err(ConfigError::Invalid); }
    // Parse in place, then clear the decrypted buffer before releasing it.
    let result = if output.cbData as u64 <= MAX_FILE {
        let plain = unsafe { slice::from_raw_parts(output.pbData, output.cbData as usize) };
        parse(plain)
    } else { Err(ConfigError::Invalid) };
    unsafe {
        for i in 0..output.cbData as usize { std::ptr::write_volatile(output.pbData.add(i), 0); }
        let _ = LocalFree(output.pbData.cast());
    }
    result
}

#[cfg(not(windows))]
fn decrypt(_: Vec<u8>) -> Result<ProviderConfig, ConfigError> { Err(ConfigError::Unsupported) }

fn load_file(path: &Path) -> Result<ProviderConfig, ConfigError> { decrypt(read_blob(path)?) }

#[cfg(debug_assertions)]
fn development_credentials() -> Result<ProviderConfig, ConfigError> {
    const KEY: &str = "PODCAST_INDEX_API_KEY";
    const SECRET: &str = "PODCAST_INDEX_API_SECRET";
    fn pair(key: Option<String>, secret: Option<String>) -> Result<ProviderConfig, ConfigError> {
        validate(ProviderConfig { version: 1, key: key.ok_or(ConfigError::Invalid)?, secret: secret.ok_or(ConfigError::Invalid)? })
    }
    let (key, secret) = (std::env::var(KEY).ok(), std::env::var(SECRET).ok());
    if key.is_some() || secret.is_some() { return pair(key, secret); }
    let file = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.env");
    let (mut key, mut secret) = (None, None);
    for entry in dotenvy::from_path_iter(file).map_err(|_| ConfigError::Missing)? {
        let (name, value) = entry.map_err(|_| ConfigError::Invalid)?;
        match name.as_str() { KEY => key = Some(value), SECRET => secret = Some(value), _ => {} }
    }
    pair(key, secret)
}

#[cfg(not(debug_assertions))]
fn development_credentials() -> Result<ProviderConfig, ConfigError> { Err(ConfigError::Missing) }

fn resolve(path: &Path, fallback: impl FnOnce() -> Result<ProviderConfig, ConfigError>) -> Result<ProviderConfig, ConfigError> {
    // Only absence permits the debug fallback. A broken existing vault must
    // not silently use older credentials. Release has no plaintext fallback.
    match load_file(path) { Err(ConfigError::Missing) => fallback(), other => other }
}

pub(crate) fn initialize(app: &App) {
    let _ = CREDENTIALS.get_or_init(|| {
        let result = match app.path().app_config_dir() {
            Ok(dir) => resolve(&dir.join(CONFIG_FILE), development_credentials),
            Err(_) => Err(ConfigError::Path),
        };
        match &result {
            Ok(_) => crate::diagnostics::record("credentials ready"),
            Err(error) => crate::diagnostics::record(error.message()),
        }
        result
    });
}

pub(crate) fn podcast_index_credentials() -> Result<(&'static str, &'static str), ConfigError> {
    // The opt-in native directory tests also call the HTTP module without a
    // Tauri App. Permit their normal debug credential path only in tests.
    #[cfg(test)]
    let state = Some(CREDENTIALS.get_or_init(development_credentials));
    #[cfg(not(test))]
    let state = CREDENTIALS.get();
    let config = state.ok_or(ConfigError::Path)?.as_ref().map_err(|error| *error)?;
    Ok((&config.key, &config.secret))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_version_and_printable_credentials() {
        assert!(parse(br#"{"version":1,"key":"example-key","secret":"example-secret"}"#).is_ok());
        for bytes in [
            br#"{"version":2,"key":"x","secret":"y"}"#.as_slice(),
            br#"{"version":1,"key":"x"}"#,
            br#"{"version":1,"key":"x y","secret":"y"}"#,
            br#"{"version":1,"key":"x","secret":"\n"}"#,
            br#"{"version":1,"key":"x","secret":""}"#,
            br#"{"version":1,"key":"x","secret":"y","extra":true}"#,
        ] { assert!(matches!(parse(bytes), Err(ConfigError::Invalid))); }
    }

    #[test]
    fn missing_file_allows_only_explicit_fallback() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(CONFIG_FILE);
        assert!(matches!(resolve(&path, || Err(ConfigError::Missing)), Err(ConfigError::Missing)));
        assert!(resolve(&path, || parse(br#"{"version":1,"key":"x","secret":"y"}"#)).is_ok());
        std::fs::write(&path, b"").unwrap();
        assert!(matches!(resolve(&path, || panic!("must not fall back")), Err(ConfigError::Invalid)));
    }

    #[test]
    fn oversized_and_corrupt_blobs_fail_closed() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(CONFIG_FILE);
        std::fs::write(&path, vec![0; MAX_FILE as usize + 1]).unwrap();
        assert!(matches!(read_blob(&path), Err(ConfigError::Invalid)));
        std::fs::write(&path, b"not encrypted").unwrap();
        assert!(resolve(&path, || panic!("must not fall back")).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn dpapi_current_user_roundtrip() {
        use std::{ptr::{null, null_mut}, slice};
        use windows_sys::Win32::{Foundation::LocalFree, Security::Cryptography::{CryptProtectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN}};
        let mut plain = br#"{"version":1,"key":"test-key","secret":"test-secret"}"#.to_vec();
        let input = CRYPT_INTEGER_BLOB { cbData: plain.len() as u32, pbData: plain.as_mut_ptr() };
        let mut output = CRYPT_INTEGER_BLOB { cbData: 0, pbData: null_mut() };
        assert_ne!(unsafe { CryptProtectData(&input, null(), null(), null(), null(), CRYPTPROTECT_UI_FORBIDDEN, &mut output) }, 0);
        assert!(!output.pbData.is_null());
        let encrypted = unsafe { slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec() };
        unsafe { let _ = LocalFree(output.pbData.cast()); }
        assert_ne!(encrypted, plain);
        let config = decrypt(encrypted).unwrap();
        assert_eq!((config.key.as_str(), config.secret.as_str()), ("test-key", "test-secret"));
    }
}
