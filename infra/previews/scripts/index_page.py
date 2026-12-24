"""The preview index at https://jammers-index.dilger.dev/ (and jammers-preview.dilger.dev; P1-D05), rendered from the git record (scripts/record.py).

Newest first, pinned builds on top (`pin/<id>` tags; a pin's label such as "Playtest 1" shows on its card). Per preview:
  Build        id, branch, short commit, time (shown in the viewer's local time)
  What it is   the commit's one-line title and a "What changed" disclosure (commits since the previous preview)
  Status       "Smoke passed: <steps>", or "Not playable" with the reason; never a claim for a step that didn't run
  Keep         pinned / latest / one of the 3 newest / expires in Xh (counted down in the browser from the 24 h age limit),
               and a Pin or Unpin link to the Retention workflow's run form on Gitea (owner sign-in; scripts/preview-pin.sh
               does the same from a shell)
  Open         Host and Join (on the preview's own base path; a build that failed its smoke gets small "Try … anyway" links
               under a "probably not playable" warning instead) and its CI run as evidence
Retired previews sit below, greyed and folded away, with the reason they were retired. Above the list, the 0.2 brand
(the wordmark and the Cruz Missile render, served by the edge from /brand/) and a "Jump in" panel for the Latest
playable build; the share card is the Latest build's own og-card.png. Styled from edge/tokens.json (a copy of the
game's UI token file: swap it for the accepted set and re-render, no template change).
"""

import html
import json
import pathlib
from datetime import datetime, timezone

import retention

ROOT = pathlib.Path(__file__).resolve().parent.parent
TOKENS = ROOT / "edge" / "tokens.json"
FONT_BASE = "/"  # the edge serves the design mirror (fonts/…) at the site root
# How many commit titles a card lists under What changed before linking to the rest (a size bound, see changed_html).
CHANGED_SHOWN = 6
PIN_FORM = "https://git.dilger.dev/cdilga/multiplayer-racer/actions?workflow=deploy-retention.yml"
PUBLIC = "https://jammers-preview.dilger.dev"
# The index's own name (owner 2026-11-23: each game's builds index is at <name>-index.dilger.dev). The same edge answers
# both hosts; previews keep their /p/<id>/ addresses on PUBLIC, where old links and join codes point.
INDEX = "https://jammers-index.dilger.dev"
# Player feedback (br-1s9h): the one inbox the owner's party games share; this is its plain send page for this game.
FEEDBACK = "https://games-feedback.dilger.dev/send?game=jammers"


def tokens() -> dict:
    return json.loads(TOKENS.read_text())


def style(t: dict) -> str:
    pal = t["palette"]
    vars_ = "".join(f"--{k}:{v['hex']};" for k, v in pal.items())
    faces = ""
    for role in ("display", "body"):
        f = t["fonts"][role]
        for file in f["files"]:
            faces += (f"@font-face{{font-family:'{f['family']}';font-weight:{file['weight']};font-style:{file['style']};"
                      f"font-display:swap;src:url('{FONT_BASE}{file['file']}') format('woff2');}}")
    fallback = ", ".join(t["fonts"]["fallback"])
    ink_w = t["ink"]["outlinePx"]["desk"]
    shadow_y = t["ink"]["stickerShadow"]["y"]
    return faces + f"""
  :root {{ {vars_} --display:'{t['fonts']['display']['family']}', {fallback}; --body:'{t['fonts']['body']['family']}', {fallback}; --line:{ink_w}px; --lift:{shadow_y}px; --sh:0 var(--lift) 0 rgba(21,32,58,.85); }}
  * {{ box-sizing:border-box; }}
  html {{ background:var(--red-earth); }}
  body {{ margin:0; color:var(--ink); font:500 17px/1.45 var(--body);
    background:radial-gradient(rgba(21,32,58,.13) 28%,transparent 31%) 0 0/11px 11px,linear-gradient(var(--sandstone) 0 420px,var(--ochre) 420px 452px,var(--red-earth) 452px); }}
  main {{ max-width:1040px; margin:0 auto; padding:0 16px 40px; }}
  .hero {{ position:relative; overflow-x:clip; min-height:420px; display:grid; align-content:center; padding:28px 0 40px; }}
  .hero .word {{ width:min(560px,82vw); height:auto; display:block; filter:drop-shadow(0 6px 0 rgba(21,32,58,.25)); }}
  .hero p {{ max-width:24em; margin:14px 0 0; font:700 clamp(18px,2.4vw,22px)/1.3 var(--body); }}
  .car {{ position:absolute; right:-40px; bottom:-34px; width:min(520px,52vw); height:auto; animation:drive 1.1s cubic-bezier(.2,.9,.25,1.15) both; filter:drop-shadow(0 14px 0 rgba(21,32,58,.22)); pointer-events:none; }}
  .dust {{ position:absolute; right:min(470px,47vw); bottom:-10px; width:90px; height:46px; border-radius:50%; background:var(--paper); opacity:0; animation:puff 1.4s .5s ease-out both; }}
  @keyframes drive {{ from {{ transform:translateX(70vw) rotate(-4deg); }} 70% {{ transform:translateX(-14px) rotate(1.5deg); }} to {{ transform:none; }} }}
  @keyframes puff {{ 0% {{ opacity:.8; transform:scale(.3); }} to {{ opacity:0; transform:translateX(-60px) scale(1.6); }} }}
  @media (prefers-reduced-motion:reduce) {{ .car {{ animation:none; }} .dust {{ display:none; }} }}
  .tag {{ display:inline-block; background:var(--saffron); border:var(--line) solid var(--ink); padding:1px 10px; font:900 italic 16px/1.5 var(--display); text-transform:uppercase; letter-spacing:.04em; transform:rotate(-3deg) skewX(-10deg); }}
  .tag.t {{ background:var(--teal); }} .tag.r {{ background:var(--red-earth); color:var(--paper); }}
  .hero .tag {{ justify-self:start; margin-bottom:14px; font-size:20px; }}
  .play {{ position:relative; margin:-6px 0 26px; background:var(--ink); color:var(--paper); border:var(--line) solid var(--ink); border-radius:16px; padding:22px 24px; box-shadow:0 var(--lift) 0 rgba(0,0,0,.45); display:grid; grid-template-columns:minmax(0,1fr) auto; gap:14px 24px; align-items:center; }}
  .play .tag {{ position:absolute; top:-16px; left:18px; }}
  .play h2 {{ margin:6px 0 2px; font:900 italic clamp(28px,4.4vw,44px)/1 var(--display); text-transform:uppercase; color:var(--saffron); }}
  .play .ttl {{ margin:0; color:var(--paper-shade); }}
  .steps {{ grid-column:1 / -1; display:flex; flex-wrap:wrap; gap:8px 18px; margin:0; padding:0; list-style:none; font:700 15px/1.3 var(--body); color:var(--paper-shade); }}
  .steps b {{ display:inline-grid; place-items:center; width:24px; height:24px; margin-right:6px; border-radius:50%; background:var(--saffron); color:var(--ink); font:900 14px/1 var(--display); }}
  .acts {{ display:flex; flex-wrap:wrap; gap:10px; align-items:center; }}
  a.btn {{ display:inline-flex; align-items:center; min-height:48px; padding:0 20px; border:var(--line) solid var(--ink); border-radius:10px; background:var(--saffron); color:var(--ink); box-shadow:var(--sh); font:900 italic 20px/1 var(--display); text-transform:uppercase; text-decoration:none; transform:skewX(-6deg); }}
  a.btn.alt {{ background:var(--paper); }}
  a.btn:hover {{ transform:skewX(-6deg) translateY(-2px); }}
  .play a.btn {{ min-height:58px; font-size:26px; padding:0 26px; border-color:var(--paper); }}
  h2.sec {{ margin:30px 0 6px; font:900 italic 26px/1.1 var(--display); text-transform:uppercase; color:var(--paper); text-shadow:0 3px 0 rgba(21,32,58,.5); }}
  .card {{ position:relative; border:var(--line) solid var(--ink); border-radius:14px; background:var(--paper); padding:16px 18px; margin:18px 0; box-shadow:var(--sh); display:grid; gap:8px 22px; grid-template-columns:minmax(0,1.7fr) minmax(0,1fr); }}
  .card.pinned {{ box-shadow:0 0 0 5px var(--saffron), 0 calc(var(--lift) + 5px) 0 rgba(21,32,58,.85); }}
  .card.retired {{ opacity:.72; background:var(--paper-shade); box-shadow:none; }}
  .gone-list {{ margin:.5rem 0 0; padding-left:1.1rem; font-size:.85rem; line-height:1.5; }}
  .card h3 {{ margin:0 0 2px; font:800 13px/1.2 var(--display); text-transform:uppercase; letter-spacing:.8px; color:var(--ink-soft); }}
  .wide {{ grid-column:1 / -1; display:flex; flex-wrap:wrap; gap:8px 12px; align-items:center; }}
  .id {{ font:900 italic 26px/1 var(--display); }}
  .meta {{ font-size:14px; color:var(--ink-soft); }}
  .ci {{ margin-left:auto; padding:2px 8px; border-radius:6px; font:800 13px/1.4 var(--body); }} .ci.ok {{ background:var(--teal); }} .ci.bad {{ background:var(--red-earth); color:var(--paper); }} .ci.muted {{ background:var(--paper-shade); }}
  .ci + .stamp {{ margin-left:10px; }} .play .green {{ grid-column:1 / -1; margin:0; color:var(--paper-shade); }} .play .green a.ev, .play .green code {{ color:var(--saffron); }}
  .stamp {{ margin-left:auto; padding:2px 10px; border:3px solid currentColor; border-radius:6px; font:900 italic 15px/1.4 var(--display); text-transform:uppercase; transform:rotate(2deg); }}
  code {{ font-size:.9em; }}
  .ok {{ color:var(--success); font-weight:700; }} .bad {{ color:var(--danger); font-weight:700; }}
  .why {{ background:var(--danger-tint); border-radius:8px; padding:6px 10px; margin:4px 0 0; font-size:15px; }}
  .good {{ background:var(--success-tint); border-radius:8px; padding:6px 10px; margin:4px 0 0; font-size:15px; }}
  .muted {{ color:var(--ink-soft); }}
  details {{ margin-top:6px; }} summary {{ cursor:pointer; font-weight:700; color:var(--cobalt-deep); min-height:32px; }}
  ul.changed {{ margin:6px 0 0; padding-left:20px; }}
  a.ev {{ color:var(--cobalt-deep); font-weight:700; }}
  details.debug {{ grid-column:1 / -1; }} details.debug a.ev {{ display:inline-flex; align-items:center; min-height:32px; margin-right:16px; }}
  .play details.debug summary, .play details.debug a.ev {{ color:var(--saffron); }}
  details.gone > summary {{ color:var(--paper); font:900 italic 22px/1.4 var(--display); text-transform:uppercase; }}
  .foot {{ color:var(--paper); }} .rules {{ margin:0; max-width:52em; font-size:15px; }} .foot a {{ color:var(--saffron); font-weight:700; }}
  a:focus-visible, summary:focus-visible {{ outline:3px solid var(--cobalt); outline-offset:2px; }}
  @media (max-width:720px) {{ .card, .play {{ grid-template-columns:1fr; }} .hero {{ min-height:0; padding-bottom:150px; }} .car {{ width:340px; right:-60px; bottom:-20px; }} .stamp {{ margin-left:0; }} }}
"""


def parse(ts: str | None) -> datetime | None:
    return datetime.fromisoformat(ts) if ts else None


def time_tag(ts: str | None) -> str:
    if not ts:
        return ""
    return f'<time data-local datetime="{html.escape(ts)}">{html.escape(ts.replace("T", " ").replace("+00:00", " UTC"))}</time>'


def keep_html(p: dict, pinned_by: list[str], is_latest: bool, keep: set[str], newest: set[str], now: datetime) -> str:
    if p.get("retired"):
        return f'<span class="muted">Retired {time_tag(p["retired"])}</span>'
    out = []
    if pinned_by:
        out.append("<b>\U0001F4CC Pinned</b>: kept until unpinned")
    if is_latest:
        out.append("<b>Latest</b>: kept while it is the newest")
    if not out:
        published = parse(p.get("publishedAt"))
        if p["id"] in newest:
            out.append(f"<b>{retention.NEWEST_KEPT} newest</b>: kept until {retention.NEWEST_KEPT} newer builds are up and it is 24 h old")
        elif p["id"] in keep and published:
            left = retention.MAX_AGE - (now - published)
            hours = max(0, left.total_seconds()) / 3600
            iso = (published + retention.MAX_AGE).isoformat(timespec="seconds")
            out.append(f'Expires <span data-expires="{iso}">in {hours:.0f} h</span>')
        else:
            out.append("Retires at the next publish")
    pid = html.escape(p["id"])
    if pinned_by:
        out.append(f'<a class="ev" href="{PIN_FORM}" title="Run workflow with unpin = {pid}">Unpin</a> <span class="muted">(unpin = <code>{pid}</code>)</span>')
    else:
        out.append(f'<a class="ev" href="{PIN_FORM}" title="Run workflow with pin = {pid}">\U0001F4CC Pin</a> <span class="muted">(pin = <code>{pid}</code>)</span>')
    return "<br>".join(out)


def status_html(p: dict) -> str:
    if p.get("retired"):
        return f'<span class="bad">Retired</span><div class="why">{html.escape(p.get("retiredReason", "Retired by the retention policy."))}</div>'
    if p.get("status") == "playable":
        steps = ", ".join(p.get("smoke", []))
        when = f" {time_tag(p['smokedAt'])}" if p.get("smokedAt") else ""
        return f'<span class="ok">Smoke passed</span><div class="good">Ran: {html.escape(steps)}.{when}</div>'
    return f'<span class="bad">Not playable</span><div class="why">{html.escape(p.get("reason") or "No reason recorded.")}</div>'


def changed_html(p: dict) -> str:
    items = p.get("changed") or []
    if not items:
        return '<details><summary>What changed</summary><p class="muted">No change list recorded (first preview, or the compare failed).</p></details>'
    # The first CHANGED_SHOWN titles, then a link to the full history: the whole index travels inside the edge app's
    # compose through the TrueNAS middleware, whose messages stop at 64 kB (a busy day's 14 previews overflowed it).
    lis = "".join(f"<li>{html.escape(title_text(c))}</li>" for c in items[:CHANGED_SHOWN])
    if len(items) > CHANGED_SHOWN and p.get("sha"):
        more = len(items) - CHANGED_SHOWN
        url = f"https://git.dilger.dev/cdilga/multiplayer-racer/commits/commit/{html.escape(p['sha'])}"
        lis += f'<li class="muted"><a href="{url}">and {more} more</a></li>'
    return f'<details><summary>What changed ({len(items)} commit{"s" if len(items) != 1 else ""})</summary><ul class="changed">{lis}</ul></details>'


# The host's dev features (owner 2026-10-17: "add a debug link to the kickoff region for the builds, otherwise I forget
# the features"). Each is a host URL flag; the tuning panel (?tune) holds the Feel Lab, the generator and the seeds.
DEBUG_LINKS = (
    ("host?tune", "Tune + Feel Lab", "Owner tuning panel: handling values, the Feel Lab, the track generator, the session seed"),
    ("host?drive&tune", "Free drive", "Claimed seats drive at once, no rounds, with the tuning panel open"),
    ("host?tune&seed=1", "Seed 1", "A room on a fixed seed (change the number to replay any seed)"),
    ("host?tune=off", "Tune off", "Hide the tuning panel again (it stays on once opened)"),
    ("host?bench", "Render bench", "The renderer's many-car bench"),
)


def debug_html(base: str) -> str:
    links = "".join(f'<a class="ev" href="{base}{html.escape(href)}" title="{html.escape(why)}">{html.escape(label)}</a>'
                    for href, label, why in DEBUG_LINKS)
    return f'<details class="debug"><summary>Debug</summary>{links}</details>'


def open_html(p: dict) -> str:
    base = f"/p/{html.escape(p['id'])}/"
    links = []
    if p.get("game") == "chaos" and not p.get("retired"):
        if p.get("status") == "playable":
            links.append(f'<a class="btn" href="{base}host">Drive Copper Creek</a><a class="btn alt" href="{base}">Join</a>')
        else:
            links.append(f'<a class="ev" href="{base}host">Try Copper Creek anyway</a>')
    elif p.get("status") == "playable" and not p.get("retired"):
        links.append(f'<a class="btn" href="{base}host">Host</a><a class="btn alt" href="{base}">Join</a>')
        # The full debug list lives once, in Jump in (the 64 kB page limit); each card keeps the one most used.
        links.append(f'<a class="ev" href="{base}host?tune">Tune</a>')
    elif not p.get("retired"):
        # Still deployed: open it anyway, but it failed its smoke, so the links say so and stay small.
        links.append(f'<span class="bad">Failed its smoke, probably not playable:</span>'
                     f'<a class="ev" href="{base}host">Try Host anyway</a><a class="ev" href="{base}">Try Join anyway</a>')
    if p.get("ciRun"):
        # Gitea reports run URLs on its LAN address; the page is public, so link the public host.
        ci = p["ciRun"].replace("http://192.168.11.12:3001/", "https://git.dilger.dev/")
        links.append(f'<a class="ev" href="{html.escape(ci)}">CI run (evidence)</a>')
    return "".join(links) or '<span class="muted">No links</span>'


def title_text(t: str) -> str:
    """Titles recorded before the publisher cut at a word (exactly 200 characters, cut mid-word) end at a word here."""
    if len(t) >= 200 and not t.endswith("…"):
        return t[:200].rsplit(" ", 1)[0].rstrip(",;:") + "…"
    return t


# A preview's CI verdict (owner 2026-10-17: "why doesn't [the page] have the build that was green on CI?"): every built
# run publishes, red or green, so each card says which it was, refreshed from Gitea on every poll (publish.refresh_ci).
CI_CHIP = {"green": ("ok", "CI green"), "red": ("bad", "CI red"), "running": ("muted", "CI running")}


def ci_chip(p: dict) -> str:
    kind, text = CI_CHIP.get(p.get("ci", ""), ("muted", "CI unknown"))
    return f'<span class="ci {kind}">{text}</span>'


def stamp(p: dict) -> str:
    if p.get("retired"):
        return '<span class="stamp muted">Retired</span>'
    if p.get("status") == "playable":
        return '<span class="stamp ok">Playable</span>'
    return '<span class="stamp bad">Not playable</span>'


def gone_row(p: dict) -> str:
    """A retired build as one line: id, commit title, when and why."""
    title = html.escape(title_text(p.get("title", ""))[:90])
    why = html.escape(p.get("retiredReason", "Retired by the retention policy."))
    return f'<li id="{html.escape(p["id"])}"><code>{html.escape(p["id"])}</code> {title} <span class="muted">· {why}</span></li>'


def card(p: dict, pinned_by: list[str], is_latest: bool, keep: set[str], newest: set[str], now: datetime) -> str:
    tags = "".join(f'<span class="tag{" r" if label != "Latest" else ""}">{html.escape(label)}</span>'
                   for label in pinned_by + (["Latest"] if is_latest else []))
    cls = "card" + (" pinned" if pinned_by else "") + (" retired" if p.get("retired") else "")
    branch = html.escape(p.get("branch", ""))
    sha = html.escape(p.get("sha", "")[:12])
    return (f'<article class="{cls}" id="{html.escape(p["id"])}">'
            f'<div class="wide">{tags}<span class="id">{html.escape(p["id"])}</span>{ci_chip(p)}{stamp(p)}</div>'
            f'<div><h3>What it is</h3>{html.escape(title_text(p.get("title", ""))) or "<span class=muted>No title</span>"}{changed_html(p)}'
            f'<p class="meta">{branch + " " if branch else ""}<code>{sha}</code> · {time_tag(p.get("publishedAt"))}</p></div>'
            f'<div><h3>Status</h3>{status_html(p)}<h3 style="margin-top:10px">Keep</h3>{keep_html(p, pinned_by, is_latest, keep, newest, now)}</div>'
            f'<div class="wide acts">{open_html(p)}</div></article>')


def jump_in(p: dict | None, green: dict | None = None) -> str:
    """The Latest playable build, up front: the one most people opening this page want; when it isn't CI-green yet, the
    newest playable green build is offered beside it."""
    if not p or p.get("status") != "playable" or p.get("retired"):
        return ""
    base = f"/p/{html.escape(p['id'])}/"
    if p.get("game") == "chaos":
        return (f'<section class="play" aria-label="Play the latest build"><span class="tag t">Latest build</span>'
                f'<div><h2>Copper Creek</h2><p class="ttl">{html.escape(title_text(p.get("title", "")))}</p></div>'
                f'<div class="acts"><a class="btn" href="{base}host">Drive Copper Creek</a>'
                f'<a class="btn alt" href="{base}">Join</a></div></section>')
    also = ""
    if p.get("ci") != "green" and green and green["id"] != p["id"]:
        gb = f"/p/{html.escape(green['id'])}/"
        also = (f'<p class="green">This build is {CI_CHIP.get(p.get("ci", ""), ("", "not yet green on CI"))[1].replace("CI ", "")} on CI. '
                f'Last green build: <code>{html.escape(green["id"])}</code> '
                f'<a class="ev" href="{gb}host">Host</a> <a class="ev" href="{gb}">Join</a> <a class="ev" href="#{html.escape(green["id"])}">card</a></p>')
    return (f'<section class="play" aria-label="Play the latest build"><span class="tag t">Latest build</span>'
            f'<div><h2>Jump in</h2><p class="ttl">{html.escape(title_text(p.get("title", "")))}</p></div>'
            f'<div class="acts"><a class="btn" href="{base}host">Host a room</a><a class="btn alt" href="{base}">Join</a></div>'
            f'<ol class="steps"><li><b>1</b>Open Host on the TV or laptop</li><li><b>2</b>Scan its QR with your phones</li>'
            f'<li><b>3</b>Race, wreck, repeat</li></ol>{also}{debug_html(base)}</section>')


SCRIPT = """
(() => {
  const fmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  document.querySelectorAll('time[data-local]').forEach((t) => { const d = new Date(t.dateTime); if (!isNaN(d)) t.textContent = fmt.format(d); });
  const tick = () => document.querySelectorAll('[data-expires]').forEach((e) => {
    const ms = new Date(e.dataset.expires) - Date.now();
    e.textContent = ms <= 0 ? 'at the next publish' : ms < 5400e3 ? 'in ' + Math.max(1, Math.round(ms / 60e3)) + ' min' : 'in ' + Math.round(ms / 3600e3) + ' h';
  });
  tick(); setInterval(tick, 60e3);
})();
"""


def render(reg: dict, now: datetime | None = None) -> str:
    now = now or datetime.now(timezone.utc)
    previews = reg.get("previews", [])
    pins = set(reg.get("pins", []))
    labels: dict[str, list[str]] = {}
    for label, pid in reg.get("labels", {}).items():
        if label != "Latest":
            labels.setdefault(pid, []).append(label)
    latest = reg.get("labels", {}).get("Latest")
    keep = retention.keep_set(reg, now) if previews else set()
    newest = {p["id"] for p in retention.newest_unpinned(reg)[:retention.NEWEST_KEPT]}

    def pinned_by(p):
        return labels.get(p["id"], []) or (["Pinned"] if p["id"] in pins else [])

    live = [p for p in previews if not p.get("retired")]
    gone = [p for p in previews if p.get("retired")]
    top = [p for p in live if p["id"] in pins or p["id"] in labels]
    rest = [p for p in live if p not in top]
    body = "".join(card(p, pinned_by(p), p["id"] == latest, keep, newest, now) for p in top + rest)
    if not body:
        body = '<article class="card"><div class="wide"><strong>No previews yet.</strong> Every 0.2 build CI builds lands here, green or not.</div></article>'
    if gone:
        # One line per retired build, not a full card: the whole page rides in the edge app's config, and TrueNAS's
        # middleware refuses messages over 64 kB (the publish failed from 28 retired cards, runs 5087-5091).
        body += (f'<details class="gone"><summary>Retired ({len(gone)})</summary><ul class="gone-list">'
                 + "".join(gone_row(p) for p in gone) + "</ul></details>")
    hero_p = next((p for p in live if p["id"] == latest), None)
    green_p = next((p for p in live if p.get("ci") == "green" and p.get("status") == "playable"), None)
    desc = "Every Joystick Jammers 0.2 build, live and playable, each marked green or red on CI: host on the big screen, steer from your phone."
    share = ""
    if hero_p:
        # The share card ships in every build (web/public/assets/og-card.png); the index names the Latest one's.
        img = f"{PUBLIC}/p/{html.escape(hero_p['id'])}/assets/og-card.png"
        share = (f'<meta property="og:image" content="{img}"><meta property="og:image:width" content="1200">'
                 f'<meta property="og:image:height" content="630"><meta name="twitter:image" content="{img}">')
    return f"""<!doctype html>
<html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Jammers previews</title><meta name="description" content="{desc}"><meta name="theme-color" content="#15203A">
<meta property="og:type" content="website"><meta property="og:url" content="{INDEX}/"><meta property="og:site_name" content="Joystick Jammers">
<meta property="og:title" content="Joystick Jammers 0.2: rainbow previews"><meta property="og:description" content="{desc}">
<meta name="twitter:card" content="summary_large_image">{share}
<link rel="icon" href="/brand/favicon.svg"><style>{style(tokens())}</style></head>
<body><main><header class="hero"><span class="tag">Rainbow previews · 0.2</span>
<img class="word" src="/brand/wordmark.svg" alt="Joystick Jammers" width="720" height="292">
<p>Every 0.2 build, live and playable; each card says if CI passed. Host on the big screen, steer from your phone.</p>
<span class="dust" aria-hidden="true"></span><img class="car" src="/brand/renders/cruz-missile-hero.png" alt="" width="956" height="490"></header>
{jump_in(hero_p, green_p)}<h2 class="sec">All builds</h2>
<p class="foot rules">Newest first, pinned builds on top. A build that fails its smoke test is listed as not playable, with the reason. The {retention.NEWEST_KEPT} newest builds always stay up, and so does anything under 24 hours old; pinned builds stay until unpinned.</p>
{body}
<p class="foot"><small>The current release is at <a href="https://jammers.dilger.dev">jammers.dilger.dev</a>. The design POC is at <a href="/poc/">/poc/</a>. <a href="{FEEDBACK}" data-feedback>Send feedback</a> about any build.</small></p>
</main><script>{SCRIPT}</script></body></html>
"""


if __name__ == "__main__":
    import record
    reg = record.load()
    (ROOT / "edge" / "index.html").write_text(render(reg))
    print("edge/index.html rendered")
