//! `jj feel --check` (br-654o.3): the feel table held in CI. Every roster vehicle, bikes included, is measured on the
//! skidpad and the greybox straight and must sit inside every target in `assets/profiles/feel.json` (each names the
//! arcade game it is taken from): turn-in, the whole stick live at every speed, the full-stick radius at top and boost
//! speed, a slide that starts, exits and is caught, a weapon's spin that agrees with the one-hit fixtures, wall and
//! rail brushes that keep their speed, a nose-on wall, a roof, a landing, a noisy first-time thumb on a straight and
//! round the skidpad's bend, and (br-654o.3.2.1.1) the same thumb from the grid of a generated track to its first fast
//! bend on the help a new phone starts with: through every time, inside the road's half width, no guard rail, never
//! put back. The skidpad bend's "at most 11 m off the line" is gone: a car in the rail passed it.
//!
//! Known gaps (not asserted here, named in docs/evidence/br-654o.3/README.md): a bike into a rail at 20 degrees, a
//! bike landing a jump with the throttle pinned, and a car thrown sideways with no hands on the sticks. With assists
//! Off the flat-out thumb still meets the rail at that bend in every vehicle (the `road.off` rows): by the manager's
//! decision of 2026-12-15 that bend asks for a lift, and the tile's cue is what tells an unassisted player.

use std::path::Path;
use std::process::Command;

#[test]
fn every_roster_vehicle_holds_the_feel_targets() {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let out = Path::new(env!("CARGO_TARGET_TMPDIR")).join("feel");
    let run = Command::new(env!("CARGO_BIN_EXE_jj"))
        .args(["feel", "--check", "--out"])
        .arg(&out)
        .current_dir(&repo)
        .output()
        .unwrap();
    assert!(
        run.status.success(),
        "jj feel --check: {}\n{}\n{}",
        run.status,
        String::from_utf8_lossy(&run.stdout),
        String::from_utf8_lossy(&run.stderr)
    );
    let table: serde_json::Value =
        serde_json::from_slice(&std::fs::read(out.join("feel.json")).unwrap()).unwrap();
    // The check really ran: every roster vehicle has a row, and the targets are not an empty list.
    let roster: serde_json::Value =
        serde_json::from_slice(&std::fs::read(repo.join("web/shared/src/roster.json")).unwrap())
            .unwrap();
    let cars = roster["cars"].as_array().expect("roster cars");
    let rows = table["vehicles"].as_array().expect("vehicle rows");
    assert_eq!(rows.len(), cars.len(), "a row for every roster vehicle");
    let data: serde_json::Value =
        serde_json::from_slice(&std::fs::read(repo.join("assets/profiles/feel.json")).unwrap())
            .unwrap();
    let targets = data["targets"].as_array().expect("targets");
    assert!(targets.len() >= 15, "{} targets", targets.len());
    for t in targets {
        assert!(
            t["from"].as_str().is_some_and(|s| !s.is_empty()),
            "a target without its reference: {t}"
        );
    }
}
