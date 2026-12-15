//! The first-time thumb on a real road (br-654o.3.2.1.1). The skidpad has no rails, so 7 m off the line is "through"
//! there; a generated track has a road with edges, guard rail on the outside of its bends and a long straight before
//! some of them. Here the same scripted thumb ([`super::Thumb`]: flat out, lifts only, never brakes) drives a generated
//! track from the grid in a race, at each learner-assist level, and every bend it meets is measured against the road:
//! the speed it arrived at, how far off the centre line it ran against half the road's width, whether it moved a guard
//! rail, whether it was put back, and the time through against a Normal bot's.
//!
//! `jj feel` holds the reference bend (`road` in `assets/profiles/feel.json`) for every roster vehicle;
//! `jj feel --road [--tracks a,b,…]` surveys every bend of the named bank tracks.

use jj_sim::assist::AssistLevel;

use super::*;

/// The route as points 1 m apart (so an index is metres along the lap) with half the road's width at each.
pub(crate) struct Line {
    pts: Vec<[f32; 2]>,
    half: Vec<f32>,
}

/// One bend: heading change over a rolling 20 m tighter than a 150 m radius, 25 degrees or more in all.
#[derive(Clone, Copy, Debug)]
pub(crate) struct BendAt {
    pub from: usize,
    pub to: usize,
    /// Degrees, + to the left.
    pub turn_deg: f32,
    /// The tightest 20 m of it.
    pub radius_m: f32,
    /// Road from the end of the bend before to the start of this one.
    pub straight_m: f32,
}

impl Line {
    pub(crate) fn of(map: &LoadedMap) -> Self {
        let src = &map.map.route.points;
        let (mut pts, mut half) = (vec![], vec![]);
        for (i, a) in src.iter().enumerate() {
            let b = &src[(i + 1) % src.len()];
            let (ax, az) = (a.x as f32 / 1000.0, a.z as f32 / 1000.0);
            let (bx, bz) = (b.x as f32 / 1000.0, b.z as f32 / 1000.0);
            let k = f32::hypot(bx - ax, bz - az).round().max(1.0) as usize;
            for j in 0..k {
                let f = j as f32 / k as f32;
                pts.push([ax + (bx - ax) * f, az + (bz - az) * f]);
                half.push((a.width as f32 + (b.width as f32 - a.width as f32) * f) / 2000.0);
            }
        }
        Self { pts, half }
    }

    pub(crate) fn n(&self) -> usize {
        self.pts.len()
    }

    fn pt(&self, i: isize) -> [f32; 2] {
        self.pts[i.rem_euclid(self.n() as isize) as usize]
    }

    /// The road's direction at metre `i` (radians about +y, 0 = +z).
    fn heading(&self, i: isize) -> f32 {
        let (a, b) = (self.pt(i), self.pt(i + 1));
        f32::atan2(b[0] - a[0], b[1] - a[1])
    }

    /// The metre nearest (x, z), searched a little either side of `from` (the whole lap when that is far away).
    fn nearest(&self, from: usize, x: f32, z: f32) -> usize {
        let d = |i: usize| (self.pts[i][0] - x).powi(2) + (self.pts[i][1] - z).powi(2);
        let n = self.n() as isize;
        let near = (-8..=90)
            .map(|k| (from as isize + k).rem_euclid(n) as usize)
            .min_by(|&a, &b| d(a).total_cmp(&d(b)))
            .unwrap_or(from);
        if d(near) <= 900.0 {
            return near;
        }
        (0..self.n())
            .min_by(|&a, &b| d(a).total_cmp(&d(b)))
            .unwrap_or(near)
    }

    pub(crate) fn bends(&self) -> Vec<BendAt> {
        let n = self.n();
        let mut raw: Vec<(usize, usize, f32, f32)> = vec![];
        for i in 0..n {
            let k = wrap(self.heading(i as isize + 10) - self.heading(i as isize - 10)) / 20.0;
            if k.abs() <= 1.0 / 150.0 {
                continue;
            }
            match raw.last_mut() {
                Some(c) if (k > 0.0) == (c.2 > 0.0) && i - c.1 <= 12 => {
                    c.1 = i;
                    c.2 += k;
                    c.3 = c.3.max(k.abs());
                }
                _ => raw.push((i, i, k, k.abs())),
            }
        }
        let kept: Vec<_> = raw
            .into_iter()
            .filter(|b| b.2.to_degrees().abs() >= 25.0)
            .collect();
        kept.iter()
            .enumerate()
            .map(|(j, b)| {
                let before = kept[(j + kept.len() - 1) % kept.len()].1;
                BendAt {
                    from: b.0,
                    to: b.1,
                    turn_deg: b.2.to_degrees(),
                    radius_m: 1.0 / b.3,
                    straight_m: ((b.0 + n - before) % n) as f32,
                }
            })
            .collect()
    }
}

/// The thumb's starting lane fades to the centre line over this distance (m, an e-fold).
const LANE_FADE_M: f32 = 150.0;

/// One tick of a drive.
#[derive(Clone, Copy)]
struct Row {
    tick: u64,
    /// Metres along the lap, and metres driven since GO (legal or not).
    at: usize,
    gone: f32,
    off: f32,
    half: f32,
    v: f32,
    raw: f32,
    braking: bool,
    rail: f32,
    hopped: bool,
    slip: f32,
}

pub(crate) struct Drive {
    rows: Vec<Row>,
    n: usize,
    pub seconds: f32,
    pub upright: bool,
}

/// Who holds the stick: the first-time thumb at an assist level, or the autopilot at a bot's pace (per mille).
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Hand {
    Thumb(AssistLevel),
    Bot(u16),
}

/// From the grid in a one-car race until `stop_m` metres are driven or `max_s` seconds pass.
#[allow(clippy::too_many_arguments)]
pub(crate) fn drive(
    map: &LoadedMap,
    line: &Line,
    p: &VehicleProfile,
    t: &Value,
    hand: Hand,
    seed: u64,
    stop_m: f32,
    max_s: u64,
) -> Drive {
    let mut sim = Sim::new(map, &jj_procgen::registry(), 1, p.clone());
    let car = sim.spawn_grid(1)[0];
    match hand {
        Hand::Thumb(level) => sim.set_assist(car, level),
        Hand::Bot(pace) => {
            sim.set_autopilot(car, true);
            sim.set_bot_pace(car, pace);
        }
    }
    // `JJ_ASSIST_JSON=<file>` drives with that assist data instead of the shipped file (a sweep needs no rebuild).
    if let Some(prof) = std::env::var("JJ_ASSIST_JSON")
        .ok()
        .and_then(|f| std::fs::read_to_string(f).ok())
        .and_then(|j| jj_sim::assist::AssistProfile::from_json(&j).ok())
    {
        sim.set_assist_profile(prof);
    }
    sim.start_race(99);
    let mut thumb = Thumb::new(t, seed);
    // `JJ_ROAD_TRACE=off|some|lots` prints that level's drive four times a second to stderr (one vehicle, one track).
    let trace = std::env::var("JJ_ROAD_TRACE").is_ok_and(|w| {
        LEVELS
            .iter()
            .any(|(n, l)| *n == w && hand == Hand::Thumb(*l))
    });
    let state = |sim: &Sim| {
        sim.car_state(car)
            .unwrap_or_else(|| unreachable!("the car exists"))
    };
    let mut st = state(&sim);
    let mut at = line.nearest(0, st.position[0], st.position[2]);
    at = (0..line.n())
        .min_by(|&a, &b| {
            let d = |i: usize| {
                (line.pts[i][0] - st.position[0]).powi(2)
                    + (line.pts[i][1] - st.position[2]).powi(2)
            };
            d(a).total_cmp(&d(b))
        })
        .unwrap_or(at);
    let n = line.n();
    let (mut rows, mut gone, mut slow, mut go) = (vec![], 0.0f32, 0u64, None);
    let mut last = [st.position[0], st.position[2]];
    let mut lane0 = None;
    while gone < stop_m {
        let tick = sim.tick();
        if go.is_none() && sim.race().started_at.is_some_and(|g| tick >= g) {
            go = Some(tick);
        }
        if go.is_some_and(|g| tick - g >= max_s * S) {
            break;
        }
        let v = hspeed(&st);
        if matches!(hand, Hand::Thumb(_)) {
            let look = thumb.look(v).round() as isize;
            // It keeps the lane it started in and drifts to the middle of the road over the first few hundred metres:
            // nobody dives for the centre line off the grid.
            let lane = *lane0.get_or_insert_with(|| {
                let h = line.heading(at as isize);
                (st.position[0] - line.pts[at][0]) * h.cos()
                    - (st.position[2] - line.pts[at][1]) * h.sin()
            }) * f32::exp(-gone.max(0.0) / LANE_FADE_M);
            let [mut ax, mut az] = line.pt(at as isize + look);
            let ah = line.heading(at as isize + look);
            ax += lane * ah.cos();
            az -= lane * ah.sin();
            let aim = wrap(f32::atan2(ax - st.position[0], az - st.position[2]) - st.heading);
            sim.set_input(
                car,
                thumb.step(tick, aim, Thumb::turn_of(p, st.forward_speed)),
            );
        }
        sim.step();
        st = state(&sim);
        let hopped = f32::hypot(st.position[0] - last[0], st.position[2] - last[1]) > 12.0;
        last = [st.position[0], st.position[2]];
        let was = at;
        at = line.nearest(at, st.position[0], st.position[2]);
        let step = ((at + n - was + n / 2) % n) as f32 - (n / 2) as f32;
        if go.is_some() {
            gone += step;
            let h = line.heading(at as isize);
            let off = (st.position[0] - line.pts[at][0]) * h.cos()
                - (st.position[2] - line.pts[at][1]) * h.sin();
            let rail = sim
                .rail_states()
                .iter()
                .map(|r| r.displacement_m.abs())
                .fold(0.0, f32::max);
            rows.push(Row {
                tick,
                at,
                gone,
                off,
                half: line.half[at],
                v: hspeed(&st),
                raw: thumb.raw,
                braking: sim.assist_report(car).is_some_and(|r| r.brake_assist > 0.0),
                rail,
                hopped,
                slip: slip(&st),
            });
            if trace && tick.is_multiple_of(15) {
                eprintln!(
                    "{:.2} at={} gone={:.0} off={:.2} v={:.1} raw={:.2} seen={:.1} lift={} brake={} up={:.2} y={:.2} wheels={} hop={}",
                    (tick - go.unwrap_or(tick)) as f32 * DT,
                    at,
                    gone,
                    off,
                    hspeed(&st),
                    thumb.raw,
                    thumb.seen_deg,
                    u8::from(thumb.lifted),
                    u8::from(rows.last().is_some_and(|r| r.braking)),
                    st.up_y,
                    st.position[1],
                    st.wheels_in_contact,
                    u8::from(hopped)
                );
            }
            // A player who sits stuck for 3 s presses Recover.
            slow = if st.forward_speed.abs() < 1.0 {
                slow + 1
            } else {
                0
            };
            if slow >= 3 * S && matches!(hand, Hand::Thumb(_)) {
                sim.recover(car);
                slow = 0;
            }
        }
    }
    Drive {
        seconds: go.map_or(0.0, |g| (sim.tick() - g) as f32 * DT),
        upright: st.up_y > 0.5,
        rows,
        n,
    }
}

/// What a drive did at one bend: from 10 m before it to 30 m past it for the line, and from 150 m before it to 100 m
/// past it for the time.
pub(crate) fn at_bend(d: &Drive, b: &BendAt) -> Option<Value> {
    let n = d.n as isize;
    // Metres from the bend's start to a row's place on the lap, −n/2..n/2.
    let rel = |r: &Row| (r.at as isize - b.from as isize + n + n / 2).rem_euclid(n) - n / 2;
    let len = (b.to - b.from) as isize;
    // The first pass only: the rows from the first one inside the window while they stay inside it.
    let first = d
        .rows
        .iter()
        .position(|r| (-10..=len + 30).contains(&rel(r)))?;
    let rows: Vec<&Row> = d.rows[first..]
        .iter()
        .take_while(|r| (-10..=len + 30).contains(&rel(r)) || r.hopped)
        .collect();
    if rows.len() < 5 {
        return None;
    }
    let before = d.rows[..first].iter().rev();
    let lead: Vec<&Row> = before
        .clone()
        .take_while(|r| (-150..0).contains(&rel(r)))
        .collect();
    // How far out the help's brake first came on, looking back as far as 400 m.
    let slowed_from = before
        .take_while(|r| (-400..0).contains(&rel(r)))
        .filter(|r| r.braking)
        .map(|r| -rel(r))
        .max();
    let max = |f: &dyn Fn(&Row) -> f32| rows.iter().map(|r| f(r)).fold(f32::MIN, f32::max);
    let over = max(&|r| r.off.abs() - r.half);
    let rail0 = d.rows[first].rail;
    let rail = max(&|r| r.rail);
    let put_back = rows.iter().any(|r| r.hopped);
    // The time through: the first row at or past 150 m before the bend to the first at or past 100 m after it.
    let t_in = lead.last().map(|r| r.tick);
    let t_out = d.rows[first..]
        .iter()
        .find(|r| rel(r) >= len + 100 || rel(r) < -200)
        .filter(|r| rel(r) >= len + 100)
        .map(|r| r.tick);
    let seconds = match (t_in, t_out) {
        (Some(a), Some(b)) if lead.len() as f32 * DT > 1.0 => Some((b - a) as f32 * DT),
        _ => None,
    };
    let share = |f: &dyn Fn(&Row) -> bool| {
        r2(rows.iter().filter(|r| f(r)).count() as f32 / rows.len() as f32)
    };
    Some(json!({
        "fromM": b.from, "turnDeg": r2(b.turn_deg), "radiusM": r2(b.radius_m), "straightM": r2(b.straight_m),
        "halfM": r2(rows[0].half),
        "arriveMps": r2(rows[0].v), "lowestMps": r2(rows.iter().map(|r| r.v).fold(f32::MAX, f32::min)),
        "exitMps": r2(rows[rows.len() - 1].v),
        "offMaxM": r2(max(&|r| r.off.abs())), "overEdgeM": r2(over.max(0.0)),
        "railM": r2(rail), "rail": rail > 0.03 && rail > rail0 + 0.02, "putBack": put_back,
        "slipMaxDeg": r2(max(&|r| r.slip.abs())),
        "atRim": share(&|r| r.raw.abs() >= 0.95),
        "slowedFromM": slowed_from.map_or(Value::Null, |m| json!(m)),
        "seconds": opt(seconds),
    }))
}

const LEVELS: [(&str, AssistLevel); 3] = [
    ("off", AssistLevel::Off),
    ("some", AssistLevel::Some),
    ("lots", AssistLevel::Lots),
];

/// `thumb.road` of a vehicle's feel row: the reference bend (`road` in the feel data) from the grid at each assist
/// level, the worst of `seeds` thumbs, and `newcomer`: the level a new phone starts on.
pub(crate) fn reference(p: &VehicleProfile, data: &Value, map: &LoadedMap) -> Value {
    let (t, road) = (&data["thumb"], &data["road"]);
    let line = Line::of(map);
    let bends = line.bends();
    let want = road["bendAtM"].as_f64().unwrap_or(0.0) as isize;
    let Some(b) = bends.iter().min_by_key(|b| (b.from as isize - want).abs()) else {
        return Value::Null;
    };
    let seeds = road["seeds"].as_u64().unwrap_or(3);
    let stop = (b.to + 130) as f32;
    let bot = drive(map, &line, p, t, Hand::Bot(900), 0, stop, 120);
    let bot_s = at_bend(&bot, b).and_then(|v| v["seconds"].as_f64());
    let mut out = json!({ "bend": { "fromM": b.from, "turnDeg": r2(b.turn_deg), "radiusM": r2(b.radius_m), "straightM": r2(b.straight_m) },
        "botS": bot_s });
    for (name, level) in LEVELS {
        let runs: Vec<Value> = (0..seeds)
            .filter_map(|k| {
                at_bend(
                    &drive(map, &line, p, t, Hand::Thumb(level), k, stop, 120),
                    b,
                )
            })
            .collect();
        let hi = |k: &str| {
            runs.iter()
                .filter_map(|r| r[k].as_f64())
                .fold(f64::MIN, f64::max)
        };
        let lo = |k: &str| {
            runs.iter()
                .filter_map(|r| r[k].as_f64())
                .fold(f64::MAX, f64::min)
        };
        // How many of the thumbs: a count, so a target can hold it at none.
        let any = |k: &str| runs.iter().filter(|r| r[k] == true).count();
        let stopped = runs
            .iter()
            .filter(|r| r["lowestMps"].as_f64().is_some_and(|v| v < 3.0))
            .count();
        let through = runs
            .iter()
            .filter(|r| r["seconds"].is_number() && r["putBack"] == false)
            .count();
        let secs = (through == runs.len() && !runs.is_empty()).then(|| hi("seconds"));
        out[name] = json!({
            "through": through, "of": seeds, "arriveMps": r2(hi("arriveMps") as f32), "lowestMps": r2(lo("lowestMps") as f32),
            "offMaxM": r2(hi("offMaxM") as f32), "overEdgeM": r2(hi("overEdgeM") as f32), "halfM": runs.first().map_or(Value::Null, |r| r["halfM"].clone()),
            "rail": any("rail"), "stopped": stopped, "putBack": any("putBack"), "slipMaxDeg": r2(hi("slipMaxDeg") as f32),
            "slowedFromM": runs.iter().filter_map(|r| r["slowedFromM"].as_f64()).fold(None, |a: Option<f64>, v| Some(a.map_or(v, |a| a.min(v)))),
            "seconds": secs, "lostS": secs.zip(bot_s).map(|(s, b)| r2((s - b) as f32)),
        });
    }
    let newcomer = road["newcomer"].as_str().unwrap_or("off");
    out["newcomer"] = out[newcomer].clone();
    out["newcomerLevel"] = json!(newcomer);
    out
}

/// `jj feel --road`: every bend of each named bank track, each vehicle, each assist level: one lap from the grid.
pub(crate) fn survey(roster: &[(String, VehicleProfile)], data: &Value, tracks: &[u64]) -> Value {
    let t = &data["thumb"];
    // `JJ_ROAD_SEED=<n>`: another thumb (its tremor and resting offset) for the same survey.
    let thumb_seed: u64 = std::env::var("JJ_ROAD_SEED")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let maps: Vec<(u64, LoadedMap)> = tracks
        .iter()
        .filter_map(|&s| crate::balance::load(s).map(|(m, _)| (s, m)))
        .collect();
    let rows: Vec<Value> = std::thread::scope(|sc| {
        let hands: Vec<_> = maps
            .iter()
            .flat_map(|(seed, map)| roster.iter().map(move |(id, p)| (seed, map, id, p)))
            .map(|(seed, map, id, p)| {
                sc.spawn(move || {
                    let line = Line::of(map);
                    let bends = line.bends();
                    let lap = line.n() as f32 + 60.0;
                    let bot = drive(map, &line, p, t, Hand::Bot(900), 0, lap, 300);
                    let mut per: Vec<Value> = bends
                        .iter()
                        .map(|b| json!({ "fromM": b.from, "turnDeg": r2(b.turn_deg), "radiusM": r2(b.radius_m), "straightM": r2(b.straight_m),
                            "bot": at_bend(&bot, b) }))
                        .collect();
                    let mut laps = json!({ "bot": r2(bot.seconds) });
                    for (name, level) in LEVELS {
                        let d = drive(map, &line, p, t, Hand::Thumb(level), thumb_seed, lap, 300);
                        laps[name] = json!({ "seconds": r2(d.seconds), "lapped": d.rows.last().is_some_and(|r| r.gone >= lap), "upright": d.upright,
                            "putBacks": d.rows.iter().filter(|r| r.hopped).count() });
                        for (b, out) in bends.iter().zip(per.iter_mut()) {
                            out[name] = at_bend(&d, b).unwrap_or(Value::Null);
                        }
                    }
                    json!({ "track": seed, "car": id, "lapM": line.n(), "laps": laps, "bends": per })
                })
            })
            .collect();
        hands.into_iter().filter_map(|h| h.join().ok()).collect()
    });
    json!({ "format": "jj-feel-road.v1", "tracks": tracks, "rows": rows })
}

pub(crate) fn survey_markdown(v: &Value) -> String {
    let mut md = String::from(
        "# The first-time thumb on real roads (`jj feel --road`)\n\nOne lap from the grid, flat out, lifts only, never brakes. `over` is metres past the road's edge; `rail` a guard rail moved; `back` put back on the road. Time is from 150 m before the bend to 100 m after it; the bot is Normal.\n\n| track | car | bend at m | turn deg | radius m | straight m | level | arrive m/s | lowest | off m (half) | over m | rail | back | s | bot s |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|\n",
    );
    let s = |v: &Value| match v {
        Value::Null => "-".to_owned(),
        Value::Bool(b) => if *b { "yes" } else { "" }.to_owned(),
        v => v.to_string(),
    };
    for row in v["rows"].as_array().into_iter().flatten() {
        for b in row["bends"].as_array().into_iter().flatten() {
            for (name, _) in LEVELS {
                let r = &b[name];
                if r.is_null() {
                    continue;
                }
                md.push_str(&format!(
                    "| {} | {} | {} | {} | {} | {} | {} | {} | {} | {} ({}) | {} | {} | {} | {} | {} |\n",
                    row["track"], row["car"].as_str().unwrap_or("?"), b["fromM"], b["turnDeg"], b["radiusM"], b["straightM"], name,
                    s(&r["arriveMps"]), s(&r["lowestMps"]), s(&r["offMaxM"]), s(&r["halfM"]), s(&r["overEdgeM"]), s(&r["rail"]),
                    s(&r["putBack"]), s(&r["seconds"]), s(&b["bot"]["seconds"]),
                ));
            }
        }
    }
    md.push_str("\n## Laps\n\n| track | car | lap m | bot s | off s (put back) | some s (put back) | lots s (put back) |\n|---|---|---|---|---|---|---|\n");
    for row in v["rows"].as_array().into_iter().flatten() {
        let l = &row["laps"];
        let lv = |k: &str| {
            format!(
                "{}{} ({})",
                l[k]["seconds"],
                if l[k]["lapped"] == true { "" } else { " DNF" },
                l[k]["putBacks"]
            )
        };
        md.push_str(&format!(
            "| {} | {} | {} | {} | {} | {} | {} |\n",
            row["track"],
            row["car"].as_str().unwrap_or("?"),
            row["lapM"],
            l["bot"],
            lv("off"),
            lv("some"),
            lv("lots")
        ));
    }
    md
}
