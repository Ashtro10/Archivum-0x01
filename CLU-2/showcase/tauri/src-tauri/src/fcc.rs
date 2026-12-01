// CLU 2: the Free Claude Code (FCC) proxy, the app's AI backend. The app starts the copy bundled with it
// (fetch-fcc.sh puts it in src-tauri/fcc/, installed beside the app as resources) on launch, keeps it listening on this
// computer only (127.0.0.1:8082), starts it again if it stops on its own, and stops it when the app quits. The sidecar
// finds it as the built-in "Free Claude Code" server (sidecar/local.mjs). Provider keys and models are set in FCC's own
// Admin page (http://127.0.0.1:8082/admin) and kept in FCC's own config (~/.fcc), never by this app.

use super::*;
use std::net::{SocketAddr, TcpStream};

pub(crate) const PORT: u16 = 8082;
const PROVIDER_ATTEMPTS: &str = "2";
const READ_TIMEOUT_SECS: &str = "600";
static CHILD: Mutex<Option<Child>> = Mutex::new(None);
static GENERATION: AtomicUsize = AtomicUsize::new(0);
static CRASHES: Mutex<Vec<Instant>> = Mutex::new(Vec::new());
const BACKOFF_SECS: [u64; 3] = [2, 5, 15];

/// The bundled Python with FCC installed in it, or None (a build without it: the sidecar then says FCC isn't running).
fn python(app: &AppHandle) -> Option<PathBuf> {
    let rel = if cfg!(windows) { ["fcc", "python", "python.exe"].iter().collect::<PathBuf>() } else { ["fcc", "python", "bin", "python3"].iter().collect() };
    if let Ok(dir) = app.path().resource_dir() {
        let p = dir.join(&rel);
        if p.is_file() {
            return Some(p);
        }
    }
    #[cfg(debug_assertions)]
    {
        let p = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(&rel);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

/// Something already listens on FCC's port (an FCC the user runs themselves, or one left by a crash): use it.
fn port_taken() -> bool {
    TcpStream::connect_timeout(&SocketAddr::from(([127, 0, 0, 1], PORT)), Duration::from_millis(300)).is_ok()
}

/// Runs FCC's server (`fcc-server`), after starting a watch that ends it as soon as the app's process is gone, however the
/// app ended (a crash or a forced quit included), so it never outlives CLU 2 or holds its files during an uninstall.
const BOOT: &str = r#"
import os, threading
def _watch(pid):
    if os.name == 'nt':
        import ctypes
        k = ctypes.windll.kernel32
        h = k.OpenProcess(0x00100000, False, pid)  # SYNCHRONIZE
        if not h:
            os._exit(0)
        k.WaitForSingleObject(h, 0xFFFFFFFF)
    else:
        import time
        while os.getppid() == pid:
            time.sleep(1)
    os._exit(0)
_pid = int(os.environ.get('CLU2_PARENT_PID') or 0)
if _pid:
    threading.Thread(target=_watch, args=(_pid,), daemon=True).start()
from free_claude_code.cli.entrypoints import serve
serve(['--auto-started'])
"#;

/// The command that runs FCC from the bundled Python, headless and on this computer only.
pub(crate) fn command(py: &std::path::Path) -> Command {
    let mut cmd = Command::new(py);
    hide_console(&mut cmd);
    // -I: the user's own PYTHONPATH, PYTHONHOME and site-packages can't change the bundled Python.
    cmd.args(["-I", "-c", BOOT])
        // Process settings win over FCC's saved ones (~/.fcc/.env): only this computer can reach it, on its usual port,
        // and it doesn't open a browser on every launch (the Model page has an Admin link instead).
        .env("HOST", "127.0.0.1")
        .env("PORT", PORT.to_string())
        .env("FCC_OPEN_BROWSER", "false")
        // One model answers each request, the one CLU 2 shows: FCC's own fallback list would switch models out of
        // sight, so it's off here, and CLU 2's backups (named on the Model page, said aloud when used) do that job.
        .env("MODEL_FALLBACKS", "")
        // A failing provider is tried twice, not five times, so a request fails over in seconds instead of minutes.
        .env("PROVIDER_MAX_ATTEMPTS", PROVIDER_ATTEMPTS)
        // A model on this computer's processor (Ollama, LM Studio) sends nothing while it reads a long prompt, often for
        // more than FCC's default 2 minutes (measured: 9 minutes for CLU 2's 12k-token prompt on a 4-core CPU), and FCC
        // gave up on every such request. Ten minutes, as long as the sidecar waits for a model on this computer; a cloud
        // model that stops answering is still given up on after 2 minutes by the sidecar.
        .env("HTTP_READ_TIMEOUT", READ_TIMEOUT_SECS)
        .env("CLU2_PARENT_PID", std::process::id().to_string())
        .stdin(Stdio::null());
    cmd
}

pub(crate) fn start(app: &AppHandle) {
    if sidecar::QUITTING.load(Ordering::SeqCst) {
        return;
    }
    let Some(py) = python(app) else {
        eprintln!("fcc: the bundled Free Claude Code is missing; reinstall CLU 2");
        return;
    };
    if port_taken() {
        eprintln!("fcc: port {PORT} is in use; using the Free Claude Code already running there");
        return;
    }
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    let mut cmd = command(&py);
    cmd.stdout(log_stdio("fcc.log")).stderr(log_stdio("fcc.log"));
    let child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("fcc: couldn't start Free Claude Code: {e}");
            return;
        }
    };
    let pid = child.id();
    *CHILD.lock().unwrap() = Some(child);
    let app = app.clone();
    // Watch it: started again (with a growing wait, three times in five minutes at most) if it stops on its own.
    thread::spawn(move || loop {
        thread::sleep(Duration::from_millis(500));
        let exited = {
            let mut slot = CHILD.lock().unwrap();
            match slot.as_mut() {
                Some(c) if c.id() == pid => match c.try_wait() {
                    Ok(Some(status)) => {
                        *slot = None;
                        Some(status)
                    }
                    Ok(None) => None,
                    Err(_) => return,
                },
                _ => return, // stopped or replaced
            }
        };
        let Some(status) = exited else { continue };
        if sidecar::QUITTING.load(Ordering::SeqCst) || GENERATION.load(Ordering::SeqCst) != generation {
            return;
        }
        eprintln!("fcc: Free Claude Code stopped ({status})");
        let attempt = {
            let mut crashes = CRASHES.lock().unwrap();
            crashes.retain(|t| t.elapsed() < Duration::from_secs(300));
            crashes.push(Instant::now());
            crashes.len()
        };
        if attempt > BACKOFF_SECS.len() {
            eprintln!("fcc: not restarting Free Claude Code again (it stopped {attempt} times in 5 minutes); see fcc.log");
            return;
        }
        thread::sleep(Duration::from_secs(BACKOFF_SECS[attempt - 1]));
        if sidecar::QUITTING.load(Ordering::SeqCst) || GENERATION.load(Ordering::SeqCst) != generation {
            return;
        }
        start(&app);
        return;
    });
}

/// Stops the FCC this app started (not one it found already running). Called when the app quits.
pub(crate) fn stop() {
    GENERATION.fetch_add(1, Ordering::SeqCst);
    if let Some(mut c) = CHILD.lock().unwrap().take() {
        let _ = c.kill();
        let _ = c.wait();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // The proxy is told to stay on this computer and not to open a browser, whatever FCC's saved settings say.
    #[test]
    fn fcc_runs_headless_on_localhost_only() {
        let cmd = command(std::path::Path::new("python"));
        let env: Vec<(String, String)> = cmd
            .get_envs()
            .filter_map(|(k, v)| Some((k.to_string_lossy().into_owned(), v?.to_string_lossy().into_owned())))
            .collect();
        assert!(env.contains(&("HOST".into(), "127.0.0.1".into())));
        assert!(env.contains(&("PORT".into(), "8082".into())));
        assert!(env.contains(&("FCC_OPEN_BROWSER".into(), "false".into())));
        assert!(env.contains(&("MODEL_FALLBACKS".into(), "".into())), "FCC never switches models on its own");
        assert!(env.contains(&("PROVIDER_MAX_ATTEMPTS".into(), "2".into())), "a failing provider is tried twice, not five times");
        assert!(env.contains(&("HTTP_READ_TIMEOUT".into(), "600".into())), "a slow model on this computer isn't cut off at 2 minutes");
        let args: Vec<_> = cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        assert!(args.iter().any(|a| a.contains("serve(['--auto-started'])")));
        assert!(env.iter().any(|(k, v)| k == "CLU2_PARENT_PID" && v == &std::process::id().to_string()), "it ends with the app");
    }
}
