// CLU: portable mode, for running from an external drive (docs/portable/PORTABLE.md).
//
// A file named portable.flag beside the app's executable makes that folder the portable root. Before anything else
// starts, the app's own state is pointed inside it, so nothing of CLU's is written to the host computer:
//   HOME, USERPROFILE          -> <root>\data   (CLU 2\Data, the sign-ins in .gg, Agents, Pictures\CLU: every path the
//                                                app and sidecar already use, unchanged, only relative to the drive)
//   WEBVIEW2_USER_DATA_FOLDER  -> <root>\cache\webview   (the panel's browser profile, normally in AppData)
//   TEMP, TMP                  -> <root>\cache\tmp
//   CLU_HOST_HOME              -> the host's real home folder, where the user's own files are (CLU's file tools)
//   CLU_PORTABLE_ROOT          -> <root>
//   ROAMIES_DATA_DIR           -> removed (portable wins)
// Nothing depends on the drive letter, the Windows user name or the computer: every path is worked out from where the
// executable is, at each start. If the folder can't be written (a read-only drive, a policy), the app says so and quits
// instead of quietly writing to the host.
use std::path::{Path, PathBuf};

pub const FLAG: &str = "portable.flag";

/// The portable root for an executable at `exe`: its folder, when portable.flag is there.
pub fn root_for(exe: &Path) -> Option<PathBuf> {
    let dir = exe.parent()?;
    if dir.join(FLAG).is_file() { Some(dir.to_path_buf()) } else { None }
}

pub fn root() -> Option<PathBuf> {
    std::env::current_exe().ok().and_then(|e| root_for(&e))
}

/// The folders inside the root, made if missing.
pub fn prepare(root: &Path) -> std::io::Result<(PathBuf, PathBuf, PathBuf)> {
    let data = root.join("data");
    let webview = root.join("cache").join("webview");
    let tmp = root.join("cache").join("tmp");
    for d in [&data, &webview, &tmp, &root.join("exports"), &root.join("logs")] {
        std::fs::create_dir_all(d)?;
    }
    // A real write, not just a folder: a drive can allow folders and still refuse files.
    let probe = data.join(".write-test");
    std::fs::write(&probe, b"ok")?;
    let _ = std::fs::remove_file(&probe);
    Ok((data, webview, tmp))
}

/// Call first in main(), before any thread starts. Returns whether CLU runs portable.
pub fn init() -> bool {
    let Some(root) = root() else { return false };
    match prepare(&root) {
        Ok((data, webview, tmp)) => {
            if let Some(h) = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME")) {
                std::env::set_var("CLU_HOST_HOME", h);
            }
            std::env::set_var("CLU_PORTABLE_ROOT", &root);
            std::env::set_var("USERPROFILE", &data);
            std::env::set_var("HOME", &data);
            std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", &webview);
            std::env::set_var("TEMP", &tmp);
            std::env::set_var("TMP", &tmp);
            std::env::remove_var("ROAMIES_DATA_DIR");
            // A note of each start, on the drive: when, which folder, where the host's home is (no user data).
            let _ = std::fs::OpenOptions::new().create(true).append(true).open(root.join("logs").join("portable-start.txt")).and_then(|mut f| {
                use std::io::Write;
                let when = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
                writeln!(f, "{when} portable root {} data {}", root.display(), data.display())
            });
            true
        }
        Err(e) => {
            refuse(&format!(
                "CLU is set to run portable from {}, but it can't write there ({e}).\n\nThe drive may be read-only, or this computer's policy may not allow programs to save files on it. CLU won't save its data on this computer instead, so it will close now.",
                root.display()
            ));
            std::process::exit(2);
        }
    }
}

#[cfg(windows)]
fn refuse(text: &str) {
    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(hwnd: *mut core::ffi::c_void, text: *const u16, caption: *const u16, kind: u32) -> i32;
    }
    let w = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
    let (t, c) = (w(text), w("CLU (portable)"));
    unsafe { MessageBoxW(std::ptr::null_mut(), t.as_ptr(), c.as_ptr(), 0x10) }; // MB_ICONERROR
}
#[cfg(not(windows))]
fn refuse(text: &str) {
    eprintln!("{text}");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flag_beside_the_exe_makes_it_portable() {
        let d = std::env::temp_dir().join(format!("clu-portable-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let exe = d.join("clu-2.exe");
        assert_eq!(root_for(&exe), None, "no flag: an ordinary install");
        std::fs::write(d.join(FLAG), b"").unwrap();
        assert_eq!(root_for(&exe), Some(d.clone()));
        let (data, webview, tmp) = prepare(&d).unwrap();
        assert!(data.ends_with("data") && webview.ends_with("webview") && tmp.ends_with("tmp"));
        assert!(d.join("exports").is_dir() && !data.join(".write-test").exists());
        std::fs::remove_dir_all(&d).unwrap();
    }
}
