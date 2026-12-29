//! Quick access: a small always-on-top search window on a global shortcut (like 1Password /
//! Proton Pass). Enter copies the password, Ctrl+Enter types it via Auto-Type into the window
//! that was active before. The global Auto-Type uses the same window to pick an entry.
//! The window is created on the shortcut and destroyed when it closes or
//! loses focus: a hidden, transparent, always-on-top window lingering in the background got drawn
//! as an empty white box by screen hooks (e.g. TeamViewer) once capture protection was off.

use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

use tauri::{AppHandle, Manager, PhysicalPosition, Runtime, WebviewUrl, WebviewWindowBuilder};

use crate::{
    autotype::{Pick, Target},
    desktop,
    vault::{VaultDto, Vaults},
};

pub const LABEL: &str = "quick";
const SIZE: (f64, f64) = (640.0, 460.0);

/// Auto-Type picker request for the open window (None = plain quick access).
static PICK: Mutex<Option<Pick>> = Mutex::new(None);
/// When the window was opened: a focus loss right after that is the focus settling, not a click outside.
static OPENED: Mutex<Option<Instant>> = Mutex::new(None);

/// The search was asked for with every vault locked: it opens once one is unlocked.
struct Waiting {
    since: Instant,
    /// window the user came from (Ctrl+Enter types there)
    target: Option<isize>,
    /// how the main window was before it came up for unlocking
    hidden: bool,
    minimized: bool,
}
static WAITING: Mutex<Option<Waiting>> = Mutex::new(None);
/// Unlocked later than this: the user has moved on, no search window out of nowhere.
const WAIT_MAX: Duration = Duration::from_secs(120);

/// Focus lost: close, unless the window has only just opened.
pub fn on_blur<R: Runtime>(window: &tauri::Window<R>) {
    let settled = OPENED.lock().ok().and_then(|o| *o).is_none_or(|at| at.elapsed() > Duration::from_millis(400));
    if settled {
        let _ = window.destroy();
    }
}

fn create<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let w = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html?quick=1".into()))
        .title("AnotherKeepass")
        .inner_size(SIZE.0, SIZE.1)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .center()
        .focused(true)
        .content_protected(desktop::prefs(app).screen_protect)
        .build()?;
    // then move it to the screen with the mouse (no cursor position on Wayland: stays centered).
    // Not created hidden and shown later: that window lost the focus at once and closed again.
    if let Some(m) = app.cursor_position().ok().and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten()) {
        let (pos, size, scale) = (m.position(), m.size(), m.scale_factor());
        let x = pos.x + (size.width as i32 - (SIZE.0 * scale) as i32) / 2;
        let y = pos.y + (size.height as i32 - (SIZE.1 * scale) as i32) / 2;
        w.set_position(PhysicalPosition::new(x, y))?;
    }
    // take the keyboard focus for sure: without it neither Esc nor a click outside reach us
    w.set_focus()?;
    Ok(())
}

/// Shortcut pressed: show the search (vaults unlocked) or the main window to unlock first.
pub fn toggle<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.destroy();
        return;
    }
    if app.state::<Vaults>().0.lock().map(|m| m.is_empty()).unwrap_or(true) {
        unlock_first(app, crate::autotype::foreground_hwnd());
        return;
    }
    // remember the window the user came from: Ctrl+Enter types there
    if let Ok(mut t) = app.state::<Target>().0.lock() {
        *t = crate::autotype::foreground_hwnd();
    }
    show(app, None);
}

/// Bring up the main window for unlocking; the search follows (`after_unlock`).
fn unlock_first<R: Runtime>(app: &AppHandle<R>, target: Option<isize>) {
    crate::autotype::forget_waiting();
    let main = desktop::main_window(app);
    if let Ok(mut w) = WAITING.lock() {
        *w = Some(Waiting {
            since: Instant::now(),
            target,
            hidden: main.as_ref().is_some_and(|w| !w.is_visible().unwrap_or(true)),
            minimized: main.as_ref().is_some_and(|w| w.is_minimized().unwrap_or(false)),
        });
    }
    desktop::show_for_unlock(app);
}

/// Auto-Type was asked for instead: of two requests made while locked, the last one counts.
pub fn forget_waiting() {
    if let Ok(mut w) = WAITING.lock() {
        *w = None;
    }
}

/// A vault was unlocked: open the search if it was waiting for that, with the main window back
/// where it was. False if nothing was waiting.
pub fn after_unlock(app: &AppHandle) -> bool {
    let Some(wait) = WAITING.lock().ok().and_then(|mut w| w.take()).filter(|w| w.since.elapsed() < WAIT_MAX) else { return false };
    if let Ok(mut t) = app.state::<Target>().0.lock() {
        *t = wait.target;
    }
    let app = app.clone();
    // off the main thread: a window made inside a command would block it
    std::thread::spawn(move || {
        if let Some(w) = desktop::main_window(&app) {
            if wait.hidden {
                let _ = w.hide();
            } else if wait.minimized && !desktop::prefs(&app).lock_on_minimize {
                let _ = w.minimize();
            }
        }
        show(&app, None);
    });
    true
}

/// The browser extension's "Search in AnotherKeepass".
pub fn search_from_browser<R: Runtime>(app: &AppHandle<R>) {
    if let Ok(mut t) = app.state::<Target>().0.lock() {
        *t = crate::autotype::foreground_hwnd().map(owner_window);
    }
    show(app, None);
}

/// The extension's popup is a window of its own that closes right away: take the browser window behind it.
#[cfg(windows)]
fn owner_window(hwnd: isize) -> isize {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GA_ROOTOWNER, GetAncestor};
    let owner = unsafe { GetAncestor(hwnd as _, GA_ROOTOWNER) } as isize;
    if owner == 0 { hwnd } else { owner }
}

#[cfg(not(windows))]
fn owner_window(hwnd: isize) -> isize {
    hwnd
}

/// Open the window: plain search, or the Auto-Type picker (target window already remembered).
pub fn show<R: Runtime>(app: &AppHandle<R>, pick: Option<Pick>) {
    if let Ok(mut p) = PICK.lock() {
        *p = pick;
    }
    if let Some(w) = app.get_webview_window(LABEL) {
        // already open (Auto-Type while searching): load it again for the new request
        let _ = w.eval("location.reload()");
        let _ = w.set_focus();
        return;
    }
    if let Ok(mut o) = OPENED.lock() {
        *o = Some(Instant::now());
    }
    // a press right after closing can still find the label taken; the next press works
    if let Err(e) = create(app) {
        log::warn!("quick access window: {e}");
    }
}

/// All open vaults (the quick window has no state of its own).
#[tauri::command]
pub fn vaults_listing(state: tauri::State<'_, Vaults>) -> Result<Vec<VaultDto>, String> {
    let map = state.0.lock().map_err(|_| "lock")?;
    Ok(map.iter().map(|(id, v)| v.listing(id)).collect())
}

/// What the quick window was opened for: Some = Auto-Type picker.
#[tauri::command]
pub fn quick_pick() -> Option<Pick> {
    PICK.lock().ok().and_then(|p| p.clone())
}

/// The vaults were locked while the search was open: Enter there goes on to unlocking.
#[tauri::command]
pub fn quick_unlock_first(app: AppHandle) {
    let target = app.state::<Target>().0.lock().ok().and_then(|t| *t);
    unlock_first(&app, target);
    quick_hide(app);
}

#[tauri::command]
pub fn quick_hide(app: AppHandle) {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.destroy();
    }
}
