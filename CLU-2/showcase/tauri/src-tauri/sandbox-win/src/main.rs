// CLU Project Evolve, round 3b: the Windows execution boundary for generated code.
//
//   roamies-sandbox check
//   roamies-sandbox run --dir <candidate> --write <candidate\data> --wall-ms N --cpu-ms N --mem-mb N -- <node.exe> <args…>
//
// `run` starts one process (Node, running CLU's harness) and waits for it:
// - in an AppContainer with no capabilities: no internet, no local network, no loopback; none of the user's files
//   (their profile, documents, CLU's data and keys) unless granted to this container. The container is per candidate
//   ("CLU.Evolve.<hash of its folder>"), granted read on the candidate's folder and write on its data folder only.
//   The program itself (node.exe) is granted read and execute for app containers (ALL APPLICATION PACKAGES), as
//   Windows grants its own programs.
// - in a Job Object: one process (no children: also the child-process policy), a memory cap, a CPU-time cap, killed
//   when this launcher ends (KILL_ON_JOB_CLOSE: a stop or a crash of CLU kills it), no clipboard, desktop or system
//   settings.
// - with an environment of SystemRoot and the profile paths Windows needs to start an app container (TEMP, TMP,
//   LOCALAPPDATA, APPDATA, USERPROFILE: Windows points the app-data and temp ones at the container's own folders;
//   without them CreateProcess fails with ERROR_ENVVAR_NOT_FOUND). No keys, proxies or anything else of CLU's.
//   Its stdin, stdout and stderr are this launcher's (the only handles it gets).
// After --wall-ms the job is ended: exit 124, "wall" on stderr. Otherwise the exit code is the process's.
// Node's own permission model (passed in the args by CLU) is a second layer inside; this is the boundary.

#[cfg(not(windows))]
fn main() {
    eprintln!("roamies-sandbox: Windows only");
    std::process::exit(2);
}

#[cfg(windows)]
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let code = match args.first().map(String::as_str) {
        Some("check") => match win::check() {
            Ok(()) => { println!("{{\"ok\":true,\"kind\":\"win-appcontainer\"}}"); 0 }
            Err(e) => { println!("{{\"ok\":false,\"error\":{:?}}}", e); 1 }
        },
        Some("run") => match win::parse(&args[1..]).and_then(|o| win::run(&o)) {
            Ok(c) => c,
            Err(e) => { eprintln!("roamies-sandbox: {e}"); 125 }
        },
        _ => { eprintln!("usage: roamies-sandbox check | run --dir D --write W --wall-ms N --cpu-ms N --mem-mb N -- program args…"); 2 }
    };
    std::process::exit(code);
}

#[cfg(windows)]
mod win {
    use std::ffi::c_void;
    use std::mem::{size_of, zeroed};
    use std::os::windows::ffi::OsStrExt;
    use std::path::{Path, PathBuf};
    use windows::core::{HRESULT, PCWSTR, PWSTR};
    use windows::Win32::Foundation::*;
    use windows::Win32::Security::Authorization::*;
    use windows::Win32::Security::Isolation::*;
    use windows::Win32::Security::*;
    use windows::Win32::Storage::FileSystem::*;
    use windows::Win32::System::Console::*;
    use windows::Win32::System::JobObjects::*;
    use windows::Win32::System::Threading::*;

    // Attribute numbers (WinBase.h); defined here so the code doesn't depend on which the bindings export.
    const ATTR_HANDLE_LIST: usize = 0x0002_0002;
    const ATTR_SECURITY_CAPABILITIES: usize = 0x0002_0009;
    const ATTR_CHILD_PROCESS_POLICY: usize = 0x0002_000E;
    const CHILD_PROCESS_RESTRICTED: u32 = 0x01;
    // The only variables passed in (see the top of this file). Sorted, as Windows expects of an environment block.
    const ENV_KEEP: [&str; 6] = ["APPDATA", "LOCALAPPDATA", "SystemRoot", "TEMP", "TMP", "USERPROFILE"];

    // ui: "basic" (default: no clipboard, global atoms, system or display settings, no logging off), "all" (also no
    // desktops or outside USER handles), "none". console: "none" (default: DETACHED_PROCESS, stdio pipes only) or
    // "hidden" (a new console with no window). job: on (default) or off. The non-defaults exist for diagnosis on CI.
    pub struct Opts { dir: PathBuf, write: PathBuf, wall_ms: u32, cpu_ms: u64, mem_mb: usize, program: PathBuf, args: Vec<String>, ui: String, console: String, job: bool, container: bool }

    pub fn parse(a: &[String]) -> Result<Opts, String> {
        let mut dir = None; let mut write = None; let (mut wall, mut cpu, mut mem) = (20_000u32, 10_000u64, 512usize);
        let (mut ui, mut console, mut job, mut container) = ("basic".to_string(), "none".to_string(), true, true);
        let mut i = 0;
        while i < a.len() {
            let v = || a.get(i + 1).cloned().ok_or_else(|| format!("{} needs a value", a[i]));
            match a[i].as_str() {
                "--dir" => { dir = Some(PathBuf::from(v()?)); i += 2; }
                "--write" => { write = Some(PathBuf::from(v()?)); i += 2; }
                "--wall-ms" => { wall = v()?.parse().map_err(|_| "bad --wall-ms")?; i += 2; }
                "--cpu-ms" => { cpu = v()?.parse().map_err(|_| "bad --cpu-ms")?; i += 2; }
                "--mem-mb" => { mem = v()?.parse().map_err(|_| "bad --mem-mb")?; i += 2; }
                "--ui" => { ui = v()?; if !["basic", "all", "none"].contains(&ui.as_str()) { return Err("bad --ui".into()); } i += 2; }
                "--console" => { console = v()?; if !["none", "hidden"].contains(&console.as_str()) { return Err("bad --console".into()); } i += 2; }
                "--no-job" => { job = false; i += 1; }
                // Diagnosis only (CI's table): no AppContainer at all. CLU never passes it (evolve-sandbox.mjs).
                "--diagnose-no-container" => { container = false; i += 1; }
                "--" => { i += 1; break; }
                x => return Err(format!("unknown option {x}")),
            }
        }
        let rest = &a[i..];
        let program = PathBuf::from(rest.first().ok_or("no program")?);
        let dir = std::fs::canonicalize(dir.ok_or("no --dir")?).map_err(|e| format!("--dir: {e}"))?;
        let write = std::fs::canonicalize(write.ok_or("no --write")?).map_err(|e| format!("--write: {e}"))?;
        if !write.starts_with(&dir) { return Err("--write must be inside --dir".into()); }
        if !(1_000..=600_000).contains(&wall) || !(100..=600_000).contains(&cpu) || !(32..=4096).contains(&mem) { return Err("limits out of range".into()); }
        Ok(Opts { dir, write, wall_ms: wall, cpu_ms: cpu, mem_mb: mem, program, args: rest[1..].to_vec(), ui, console, job, container })
    }

    fn wide(s: &str) -> Vec<u16> { s.encode_utf16().chain(std::iter::once(0)).collect() }
    fn wide_path(p: &Path) -> Vec<u16> {
        // Without the \\?\ prefix canonicalize adds: the ACL and process APIs take ordinary paths.
        let s = p.to_string_lossy();
        let s = s.strip_prefix(r"\\?\").unwrap_or(&s);
        std::ffi::OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    }
    fn plain(p: &Path) -> String { let s = p.to_string_lossy().into_owned(); s.strip_prefix(r"\\?\").map(str::to_owned).unwrap_or(s) }

    /// The container for one candidate: created once, then found again by name.
    fn container(name: &str) -> Result<PSID, String> {
        let n = wide(name); let d = wide("CLU evolved skill sandbox");
        unsafe {
            match CreateAppContainerProfile(PCWSTR(n.as_ptr()), PCWSTR(d.as_ptr()), PCWSTR(d.as_ptr()), None) {
                Ok(sid) => Ok(sid),
                Err(e) if e.code() == HRESULT::from_win32(ERROR_ALREADY_EXISTS.0) => DeriveAppContainerSidFromAppContainerName(PCWSTR(n.as_ptr())).map_err(|e| format!("container: {e}")),
                Err(e) => Err(format!("container: {e}")),
            }
        }
    }

    /// Adds an allow entry for `sid` to a file's or folder's ACL (merged with what's there; idempotent).
    fn grant(path: &Path, sid: PSID, access: u32, inherit: bool) -> Result<(), String> {
        let p = wide_path(path);
        unsafe {
            let mut old: *mut ACL = std::ptr::null_mut();
            let mut sd = PSECURITY_DESCRIPTOR::default();
            let r = GetNamedSecurityInfoW(PCWSTR(p.as_ptr()), SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, None, None, Some(&mut old), None, &mut sd);
            if r != ERROR_SUCCESS { return Err(format!("reading the ACL of {}: {}", path.display(), r.0)); }
            let ea = EXPLICIT_ACCESS_W {
                grfAccessPermissions: access,
                grfAccessMode: GRANT_ACCESS,
                grfInheritance: if inherit { SUB_CONTAINERS_AND_OBJECTS_INHERIT } else { NO_INHERITANCE },
                Trustee: TRUSTEE_W { TrusteeForm: TRUSTEE_IS_SID, TrusteeType: TRUSTEE_IS_WELL_KNOWN_GROUP, ptstrName: PWSTR(sid.0 as *mut u16), ..zeroed() },
            };
            let mut new: *mut ACL = std::ptr::null_mut();
            let r = SetEntriesInAclW(Some(&[ea]), Some(old), &mut new);
            if r != ERROR_SUCCESS { let _ = LocalFree(Some(HLOCAL(sd.0))); return Err(format!("building the ACL of {}: {}", path.display(), r.0)); }
            let r = SetNamedSecurityInfoW(PCWSTR(p.as_ptr()), SE_FILE_OBJECT, DACL_SECURITY_INFORMATION, None, None, Some(new), None);
            let _ = LocalFree(Some(HLOCAL(new as *mut c_void)));
            let _ = LocalFree(Some(HLOCAL(sd.0)));
            if r != ERROR_SUCCESS { return Err(format!("setting the ACL of {}: {}", path.display(), r.0)); }
        }
        Ok(())
    }

    fn all_app_packages() -> Result<PSID, String> {
        let s = wide("S-1-15-2-1");
        let mut sid = PSID::default();
        unsafe { ConvertStringSidToSidW(PCWSTR(s.as_ptr()), &mut sid) }.map_err(|e| format!("SID: {e}"))?;
        Ok(sid)
    }

    fn fnv(s: &str) -> u64 { s.to_lowercase().bytes().fold(0xcbf29ce484222325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3)) }

    fn quote(a: &str) -> String {
        if !a.is_empty() && !a.contains([' ', '\t', '"']) { return a.to_string(); }
        let mut out = String::from('"'); let mut bs = 0;
        for c in a.chars() {
            match c { '\\' => bs += 1, '"' => { out.push_str(&"\\".repeat(bs * 2 + 1)); out.push('"'); bs = 0; } _ => { out.push_str(&"\\".repeat(bs)); out.push(c); bs = 0; } }
        }
        out.push_str(&"\\".repeat(bs * 2)); out.push('"'); out
    }

    /// The APIs work here: a container can be made and a job created.
    pub fn check() -> Result<(), String> {
        let sid = container("CLU.Evolve.check")?;
        unsafe { let _ = FreeSid(sid); }
        let job = unsafe { CreateJobObjectW(None, PCWSTR::null()) }.map_err(|e| format!("job: {e}"))?;
        unsafe { let _ = CloseHandle(job); }
        Ok(())
    }

    pub fn run(o: &Opts) -> Result<i32, String> {
        let sid = container(&format!("CLU.Evolve.{:016x}", fnv(&plain(&o.dir))))?;
        let rx = (FILE_GENERIC_READ | FILE_GENERIC_EXECUTE).0;
        grant(&o.dir, sid, rx, true)?;
        grant(&o.write, sid, (FILE_GENERIC_READ | FILE_GENERIC_WRITE | FILE_GENERIC_EXECUTE).0 | DELETE.0, true)?;
        let aap = all_app_packages()?;
        let prog = std::fs::canonicalize(&o.program).map_err(|e| format!("program: {e}"))?;
        grant(&prog, aap, rx, false)?;
        unsafe { let _ = LocalFree(Some(HLOCAL(aap.0))); }

        unsafe {
            // The job: limits first, the process joins it before it runs a single instruction.
            let job = CreateJobObjectW(None, PCWSTR::null()).map_err(|e| format!("job: {e}"))?;
            let mut lim: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
            lim.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_ACTIVE_PROCESS | JOB_OBJECT_LIMIT_PROCESS_MEMORY
                | JOB_OBJECT_LIMIT_PROCESS_TIME | JOB_OBJECT_LIMIT_DIE_ON_UNHANDLED_EXCEPTION;
            lim.BasicLimitInformation.ActiveProcessLimit = 1;
            lim.BasicLimitInformation.PerProcessUserTimeLimit = (o.cpu_ms as i64) * 10_000;
            lim.ProcessMemoryLimit = o.mem_mb * 1024 * 1024;
            SetInformationJobObject(job, JobObjectExtendedLimitInformation, &lim as *const _ as *const c_void, size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32).map_err(|e| format!("job limits: {e}"))?;
            let basic = JOB_OBJECT_UILIMIT_DISPLAYSETTINGS | JOB_OBJECT_UILIMIT_EXITWINDOWS | JOB_OBJECT_UILIMIT_GLOBALATOMS | JOB_OBJECT_UILIMIT_READCLIPBOARD
                | JOB_OBJECT_UILIMIT_SYSTEMPARAMETERS | JOB_OBJECT_UILIMIT_WRITECLIPBOARD;
            let class = match o.ui.as_str() { "all" => basic | JOB_OBJECT_UILIMIT_DESKTOP | JOB_OBJECT_UILIMIT_HANDLES, "basic" => basic, _ => JOB_OBJECT_UILIMIT(0) };
            if class.0 != 0 {
                let ui = JOBOBJECT_BASIC_UI_RESTRICTIONS { UIRestrictionsClass: class };
                SetInformationJobObject(job, JobObjectBasicUIRestrictions, &ui as *const _ as *const c_void, size_of::<JOBOBJECT_BASIC_UI_RESTRICTIONS>() as u32).map_err(|e| format!("job UI limits: {e}"))?;
            }

            // Its only handles: this launcher's stdin, stdout and stderr.
            let std = [GetStdHandle(STD_INPUT_HANDLE), GetStdHandle(STD_OUTPUT_HANDLE), GetStdHandle(STD_ERROR_HANDLE)];
            let mut handles: Vec<HANDLE> = Vec::new();
            for h in std.iter().flatten() { if !h.is_invalid() && !h.0.is_null() { let _ = SetHandleInformation(*h, HANDLE_FLAG_INHERIT.0, HANDLE_FLAG_INHERIT); if !handles.contains(h) { handles.push(*h); } } }
            let pick = |i: usize| std[i].clone().unwrap_or_default();

            let mut caps = SECURITY_CAPABILITIES { AppContainerSid: sid, Capabilities: std::ptr::null_mut(), CapabilityCount: 0, Reserved: 0 };
            let policy: u32 = CHILD_PROCESS_RESTRICTED;
            let mut size = 0usize;
            let _ = InitializeProcThreadAttributeList(None, 3, None, &mut size);
            let mut buf = vec![0u8; size];
            let list = LPPROC_THREAD_ATTRIBUTE_LIST(buf.as_mut_ptr() as *mut c_void);
            InitializeProcThreadAttributeList(Some(list), 3, None, &mut size).map_err(|e| format!("attributes: {e}"))?;
            if o.container { UpdateProcThreadAttribute(list, 0, ATTR_SECURITY_CAPABILITIES, Some(&mut caps as *mut _ as *const c_void), size_of::<SECURITY_CAPABILITIES>(), None, None).map_err(|e| format!("container attribute: {e}"))?; }
            UpdateProcThreadAttribute(list, 0, ATTR_CHILD_PROCESS_POLICY, Some(&policy as *const _ as *const c_void), size_of::<u32>(), None, None).map_err(|e| format!("child policy: {e}"))?;
            if !handles.is_empty() { UpdateProcThreadAttribute(list, 0, ATTR_HANDLE_LIST, Some(handles.as_ptr() as *const c_void), handles.len() * size_of::<HANDLE>(), None, None).map_err(|e| format!("handle list: {e}"))?; }

            let mut si: STARTUPINFOEXW = zeroed();
            si.StartupInfo.cb = size_of::<STARTUPINFOEXW>() as u32;
            si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
            si.StartupInfo.hStdInput = pick(0); si.StartupInfo.hStdOutput = pick(1); si.StartupInfo.hStdError = pick(2);
            si.lpAttributeList = list;

            let mut cmd: Vec<u16> = wide(&std::iter::once(plain(&prog)).chain(o.args.iter().cloned()).map(|a| quote(&a)).collect::<Vec<_>>().join(" "));
            let mut block = String::new();
            for k in ENV_KEEP { if let Ok(v) = std::env::var(k) { if !v.is_empty() && !v.contains('\0') { block.push_str(&format!("{k}={v}\0")); } } }
            if !block.starts_with("SystemRoot=") && std::env::var("SystemRoot").is_err() { block.insert_str(0, "SystemRoot=C:\\Windows\0"); }
            block.push('\0');
            let env: Vec<u16> = block.encode_utf16().collect();
            let app = wide_path(&prog); let cwd = wide_path(&o.dir);
            let mut pi: PROCESS_INFORMATION = zeroed();
            let made = CreateProcessW(PCWSTR(app.as_ptr()), Some(PWSTR(cmd.as_mut_ptr())), None, None, !handles.is_empty(),
                EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT | if o.console == "hidden" { CREATE_NO_WINDOW } else { DETACHED_PROCESS },
                Some(env.as_ptr() as *const c_void), PCWSTR(cwd.as_ptr()), &si.StartupInfo, &mut pi);
            DeleteProcThreadAttributeList(list);
            let _ = FreeSid(sid);
            made.map_err(|e| format!("starting it in the container: {e}"))?;
            if o.job { if let Err(e) = AssignProcessToJobObject(job, pi.hProcess) { let _ = TerminateProcess(pi.hProcess, 125); return Err(format!("job: {e}")); } }
            ResumeThread(pi.hThread);
            let _ = CloseHandle(pi.hThread);
            let w = WaitForSingleObject(pi.hProcess, o.wall_ms);
            let code = if w == WAIT_TIMEOUT {
                let _ = TerminateJobObject(job, 124);
                let _ = WaitForSingleObject(pi.hProcess, 5_000);
                eprintln!("roamies-sandbox: wall limit ({} ms)", o.wall_ms);
                124
            } else {
                let mut c = 0u32; let _ = GetExitCodeProcess(pi.hProcess, &mut c); c as i32
            };
            let _ = CloseHandle(pi.hProcess);
            let _ = CloseHandle(job);
            Ok(code)
        }
    }
}
