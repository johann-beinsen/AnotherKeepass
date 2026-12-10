# challenge_response 0.5.46, patched for AnotherKeepass

Copy of the crates.io release (MIT, see LICENSE), used through `[patch.crates-io]` in `src-tauri/Cargo.toml`.

The only change is in `src/usb.rs` (`Backend::wait`) and `src/error.rs` (`Timeout`):
the published version polls the key in a loop with no end. When the slot is not set up for
challenge-response, the touch never comes or the key is pulled out, the call never returns,
so the unlock screen loaded forever and the next attempt fought the stuck one over the device.

Now `wait` gives up after 3 s, or after 20 s while the key reports that it waits for a touch
(`RESP_TIMEOUT_WAIT_FLAG`, 0x20, as in ykpers), and returns `ChallengeResponseError::Timeout`.

Drop this copy once a release upstream has a time limit.
