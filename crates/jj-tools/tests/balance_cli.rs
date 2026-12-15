//! `jj balance --bank` (br-654o.1.1): the weapon balance held in CI. Eight bots race the first few bank tracks with
//! items, odds and catch-up on, and the report must sit inside `assets/items/balance.json`'s `bank` bands: every race
//! item worth using and none a must-have, a hit's median cost under the cap, no hit inside the hit shield, aimed
//! weapons landing when used in range, and the pack staying together (lead changes, the last car's gap, the last car
//! passing someone). What one hit costs on its own is `scenarios/items/one-hit-*.json`, in the scenario bank.
//!
//! Not covered here: the full 20-track envelopes (the fastest bot's share of wins needs all 20 races; run
//! `jj balance --check`, about 5 minutes of release build), people, and the derby.

use std::path::Path;
use std::process::Command;

#[test]
fn the_bank_tracks_hold_the_balance_envelopes() {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let out = Path::new(env!("CARGO_TARGET_TMPDIR")).join("balance-bank");
    let run = Command::new(env!("CARGO_BIN_EXE_jj"))
        .args(["balance", "--bank", "--out"])
        .arg(&out)
        .current_dir(&repo)
        .output()
        .unwrap();
    let md = std::fs::read_to_string(out.join("balance.md")).unwrap_or_default();
    let envelopes = md.split("## Envelopes").nth(1).unwrap_or(&md);
    assert!(
        run.status.success(),
        "jj balance --bank: {}\n{envelopes}\n{}",
        run.status,
        String::from_utf8_lossy(&run.stderr)
    );
    let report: serde_json::Value =
        serde_json::from_slice(&std::fs::read(out.join("balance.json")).unwrap()).unwrap();
    // The check really ran over every race item (a report with no envelope rows would pass by saying nothing).
    let rows = report["envelopes"].as_array().expect("envelope rows");
    for item in [
        "boomerang",
        "bunger",
        "esky",
        "magpie",
        "pie",
        "sanga",
        "thong",
        "tinnie",
    ] {
        let name = format!("{item}: value per use (s)");
        assert!(
            rows.iter().any(|r| r["name"] == name.as_str()),
            "{item} was used and held to its band:\n{envelopes}"
        );
    }
}
