//! `jj finish --tracks 4,28 --check` (br-654o.2.9, br-654o.2.8): the two tracks whose live rooms did not end on
//! 2026-12-14 (track seed 4: three phone cars on the autopilot never finished two laps in 423 s; track seed 28: two
//! laps not over after 240 to 300 s), raced as those rooms were: nine bots and three seats' cars on the autopilot.
//! With the phones' cars at the idle pace (phones put down: no player, so no clock, br-654o.2.14) every car finishes,
//! inside `assets/profiles/race.json` `envelope`; at the capture's full pace (players driving) the round ends on the
//! clock after the first of them and no car is stopped for good. The 30-seed tables are `docs/evidence/br-654o.2.9/`
//! and `docs/evidence/br-654o.2.14/`.

use std::path::Path;
use std::process::Command;

fn finish(name: &str, more: &[&str]) -> serde_json::Value {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let out = Path::new(env!("CARGO_TARGET_TMPDIR")).join(name);
    let run = Command::new(env!("CARGO_BIN_EXE_jj"))
        .args(["finish", "--tracks", "4,28", "--cars", "12", "--seats", "3"])
        .args(more)
        .arg("--out")
        .arg(&out)
        .current_dir(&repo)
        .output()
        .unwrap();
    let md = std::fs::read_to_string(out.join("finish.md")).unwrap_or_default();
    assert!(
        run.status.success(),
        "jj finish: {}\n{md}\n{}",
        run.status,
        String::from_utf8_lossy(&run.stderr)
    );
    serde_json::from_slice(&std::fs::read(out.join("finish.json")).unwrap()).unwrap()
}

/// The clock (br-654o.2.14): once a car a player drove is home (`windowOpensS`) the round is over within the finish
/// window (60 s + 10 s a lap); with no player home no clock runs and the round ends when every car is in. Never the
/// absolute deadline.
fn ends_on_the_clock(t: &serde_json::Value) {
    let rules = jj_sim::race::RaceRules::standard();
    let laps = t["laps"].as_u64().unwrap();
    let window = (rules.window_base_ticks + rules.window_per_lap_ticks * laps) as f64
        / f64::from(jj_sim::TICK_HZ);
    let end = t["endS"].as_f64().unwrap();
    match t["windowOpensS"].as_f64() {
        Some(open) => assert!(
            end - open <= window + 0.05,
            "seed {}: ended {end} s, the window opened at {open} s and runs {window} s",
            t["seed"]
        ),
        None => assert_eq!(t["end"], "all finished", "no player home, no clock: {t}"),
    }
    assert_ne!(t["end"], "deadline", "{t}");
}

/// Seats' cars at the pace the host gives a phone that has been put down (the idle pace): every car finishes, inside
/// the envelope.
#[test]
fn the_two_rooms_that_did_not_end_finish_with_every_car_home() {
    let report = finish("finish-rooms-idle", &["--check"]);
    let s = &report["summary"];
    assert_eq!(s["rounds"], 2, "{s}");
    assert_eq!(s["dnfCars"], 0, "every car finishes: {s}");
    for t in report["tracks"].as_array().unwrap() {
        assert_eq!(t["finished"], 12, "{t}");
        assert_eq!(t["end"], "all finished", "{t}");
        ends_on_the_clock(t);
    }
    for row in report["envelope"].as_array().unwrap() {
        assert_eq!(row["ok"], true, "{row}");
    }
}

/// Seats' cars at the autopilot's full pace, as the live capture drove its phones: the round ends on the clock, and no
/// car is stopped for good (a car the clock cut off was still gaining ground in its last 25 s).
#[test]
fn the_two_rooms_that_did_not_end_end_on_the_clock_with_phones_at_full_pace() {
    let report = finish("finish-rooms-full", &["--seat-pace", "1000"]);
    for t in report["tracks"].as_array().unwrap() {
        ends_on_the_clock(t);
        let end = t["endS"].as_f64().unwrap();
        assert!(t["finished"].as_u64().unwrap() >= 10, "{t}");
        for d in t["dnf"].as_array().unwrap() {
            let last = d["lastGainS"].as_f64().unwrap();
            assert!(
                end - last <= 25.0,
                "seed {}: a car stopped for good: {d}",
                t["seed"]
            );
        }
    }
}
