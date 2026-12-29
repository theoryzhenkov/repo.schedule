// schedule.theor.net — Daylight.
// Bookable time is drawn against the real sun over the guest's sky and the
// owner's. API calls are the same as before: /api/config, /api/busy,
// /api/book, /api/manage, /api/reschedule, /api/cancel.
import { sunAlt, light, fit, dither, cssVar, hm, dayLabel, localDate, offset, hourLabel, guestPlace, isoWeek, weekCode } from "./sky.js";

const main = document.getElementById("main");
const mobile = () => matchMedia("(max-width: 760px)").matches;
const DAY = 86400000;
const S = {
  config: null, // /api/config (or the manage page's copy)
  you: null, // guest place, from the browser
  theo: null, // owner place, from config (null: UTC)
  typeSlug: null,
  token: null,
  booking: null, // manage page booking
  moving: false, // rescheduling the booking
  busy: new Map(), // ds -> [{start, end}] | "error"
  day: null, // UTC date being picked from
  sel: null, // { start, dur } in UTC minutes of `day`
  view: "days",
};

/* ---------------- small helpers ---------------- */
const h = (html) => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const now = () => Date.now();
const base = (ds) => Date.parse(ds + "T00:00:00Z");
const ds = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (d, n) => ds(base(d) + n * DAY);
const todayDs = () => ds(now());
const mins = (s) => { const [a, b] = s.split(":").map(Number); return a * 60 + b; };
const utcHM = (m) => String(Math.floor(m / 60) % 24).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
const firstName = () => S.config.ownerName.split(" ")[0];
const colors = () => ({ skyList: cssVar("--sky-list"), sun: cssVar("--sun"), sun2: cssVar("--sun-2"), green: cssVar("--accent-hi"), ink4: cssVar("--ink-4"), ink2: cssVar("--ink-2") });
const deg = (a) => (a < 0 ? "\u2212" : "") + Math.abs(Math.round(a)) + "\u00b0";
const youTZ = () => S.you.timeZone;
const theoTZ = () => (S.theo ? S.theo.timeZone : "UTC");
const theoName = () => (S.theo ? S.theo.city : "UTC");
const rangeOf = () => {
  const s = mins(S.config.workingHoursStart), rawE = mins(S.config.workingHoursEnd);
  return { s, e: rawE <= s ? rawE + 1440 : rawE, step: S.config.slotStepMinutes };
};
const isWorkday = (d) => S.config.workingDays.includes(new Date(base(d)).getUTCDay());
/** "16:00–18:00", or "22:00–02:00 (Tue 29)" when a call crosses midnight. */
function formatRange(a, z, tz) {
  const d0 = dayLabel(a, tz), d1 = dayLabel(z - 1, tz);
  return d0 === d1 ? `${hm(a, tz)}–${hm(z, tz)}` : `${hm(a, tz)}–${hm(z, tz)} (${d1.slice(0, 6).trim()})`;
}
/** "45 min", "2 h", "2 h 15 min" */
const durShort = (m) => [m >= 60 && `${Math.floor(m / 60)} h`, m % 60 && `${m % 60} min`].filter(Boolean).join(" ");
const durLong = (m) => (m >= 60 && m % 60 === 0 ? `${m / 60} hour${m === 60 ? "" : "s"}` : `${m} minutes`);
/**
 * A long call is a big ask, and looks like one: green up to an hour, through
 * ochre and orange, to red at eight. Fills carry the cream text at 4.5:1 or
 * better; the second set is for text and lines on the dark ground.
 */
const HEAT = [[60, [29, 106, 53], [111, 192, 134]], [180, [122, 94, 16], [217, 180, 74]], [330, [158, 71, 20], [232, 147, 90]], [480, [168, 35, 29], [239, 111, 95]]];
function durColor(m) {
  const i = Math.max(1, HEAT.findIndex(([x]) => m <= x)), [x0, f0, h0] = HEAT[m >= 480 ? 2 : i - 1], [x1, f1, h1] = HEAT[m >= 480 ? 3 : i];
  const t = Math.max(0, Math.min(1, (m - x0) / (x1 - x0)));
  const mix = (a, b) => `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * t)).join(" ")})`;
  const fill = mix(f0, f1);
  return { fill, line: document.documentElement.dataset.theme === "light" ? fill : mix(h0, h1) };
}
/** Colour everything about one call inside `el` by its length. */
function heat(el, m) {
  if (!(m > 60)) { el.style.removeProperty("--accent"); el.style.removeProperty("--accent-hi"); return; }
  const c = durColor(m);
  el.style.setProperty("--accent", c.fill);
  el.style.setProperty("--accent-hi", c.line);
}
const minutesOf = (a, z) => Math.round((Date.parse(z) - Date.parse(a)) / 60000);
function durText() {
  const { minDuration: a, maxDuration: b } = S.config;
  return a === b ? `A call, ${durLong(a)}.` : `A call, ${durLong(a)} to ${durLong(b)}.`;
}

/* ---------------- availability ---------------- */
function busyOf(d) { const b = S.busy.get(d); return Array.isArray(b) ? b : null; }
/** Whether instant tMs falls inside any working day's window (including wrap-around tails). */
function inWorkingHours(tMs) {
  const { s, e } = rangeOf();
  const d0 = ds(tMs), b0 = base(d0);
  if (isWorkday(d0) && tMs >= b0 + s * 60000 && tMs < b0 + e * 60000) return true;
  if (e > 1440) {
    const dp = addDays(d0, -1), bp = base(dp);
    if (isWorkday(dp) && tMs >= bp + s * 60000 && tMs < bp + e * 60000) return true;
  }
  return false;
}
function isStepFree(tMs) {
  const { step } = rangeOf(), d0 = ds(tMs), b = busyOf(d0);
  if (!b || tMs < now() || !inWorkingHours(tMs)) return false;
  const t2 = tMs + step * 60000;
  return !b.some((x) => tMs < x.end && t2 > x.start);
}
function isFree(d, m) { return isStepFree(base(d) + m * 60000); }
function fitsMs(startMs, dur) {
  const { step } = rangeOf();
  for (let t = startMs; t < startMs + dur * 60000; t += step * 60000) if (!isStepFree(t)) return false;
  return true;
}
function fits(d, start, dur) { return fitsMs(base(d) + start * 60000, dur); }
function freeMinutes(d) { const { s, e, step } = rangeOf(); let n = 0; for (let m = s; m < e; m += step) if (isFree(d, m)) n += step; return n; }
function lastDay() { return addDays(todayDs(), S.config.maxDaysAhead); }
/** Whether day d's working window connects seamlessly into day d+1's working window. */
function isContinuous(d) {
  const { s, e } = rangeOf();
  return e - s >= 1440 && isWorkday(addDays(d, 1));
}
/** Right edge (in minutes from base(d)) of the zoomed-in day view. */
function daySpanEnd(d) {
  const { e } = rangeOf();
  return isContinuous(d) ? e + Math.min(S.config.maxDuration, 480) : e;
}
/** Busy periods affecting [startMs, endMs), spanning two UTC days when needed. */
function busyAt(tMs) {
  const b = busyOf(ds(tMs));
  return b ? b.some((p) => tMs < p.end && tMs + 60000 > p.start) : false;
}

async function loadBusy(from, to) {
  // /api/busy takes up to 7 days at a time.
  const jobs = [];
  for (let a = from; a <= to; a = addDays(a, 7)) {
    const b = addDays(a, 6) < to ? addDays(a, 6) : to;
    const days = []; for (let d = a; d <= b; d = addDays(d, 1)) days.push(d);
    if (days.every((d) => S.busy.has(d) && S.busy.get(d) !== "error")) continue;
    const url = `/api/busy?from=${a}&to=${b}` + (S.moving ? `&t=${encodeURIComponent(S.token)}` : "");
    jobs.push(fetch(url).then(async (res) => {
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      const periods = data.busyPeriods.map((p) => ({ start: Date.parse(p.start), end: Date.parse(p.end) }));
      for (const d of days) S.busy.set(d, periods.filter((p) => p.end > base(d) && p.start < base(d) + DAY));
    }).catch(() => { for (const d of days) S.busy.set(d, "error"); }));
  }
  await Promise.all(jobs);
}

/* ---------------- shell ---------------- */
function tickClock() {
  const t = now();
  const el = document.getElementById("clock");
  if (el && S.you) el.innerHTML = `<b>${hm(t, youTZ())}</b> ${esc(S.you.city)}<span class="wk"> · ${weekCode(localDate(t, youTZ())).slice(0, 8)}</span>`;
  for (const n of document.querySelectorAll("[data-now]")) n.style.left = n.dataset.now.replace("$", String((t - base(todayDs())) / 60000));
}
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem("sc-theme", t);
  const b = document.getElementById("theme");
  if (b) b.textContent = t === "dark" ? "Light" : "Dark";
}
function show(view, render) { S.view = view; main.replaceChildren(); window.scrollTo(0, 0); render(); main.focus({ preventScroll: true }); }
const rerender = () => views[S.view]?.();

/* ---------------- days ---------------- */
/** "8 h", "7½ h", "45 min" */
function hoursText(m) {
  if (m < 60) return `${m} min`;
  const half = Math.round(m / 30) / 2;
  return `${Math.floor(half) || ""}${half % 1 ? "½" : ""} h`;
}

function viewDays() {
  show("days", () => {
    const type = S.config.type, t0 = now();
    const { s, e, step } = rangeOf(), span = e - s;
    const pct = (m) => `${((m - s) / span) * 100}%`;
    const first = todayDs(), minD = S.config.minDuration, maxD = S.config.maxDuration;
    const el = h(`<section class="days">
      <div class="intro">
        ${S.moving ? `<p class="moving mono">Moving your call · was ${esc(dayLabel(Date.parse(S.booking.start), youTZ()))}, ${hm(Date.parse(S.booking.start), youTZ())}</p>` : ""}
        <h1 class="display">${type ? esc(type.title) : `Find a time<br>with ${esc(firstName())}.`}</h1>
        <p class="lede">${type?.description ? esc(type.description) + " " : ""}${durText()}</p>
        <p class="where mono">You · <b>${esc(S.you.city)} ${offset(t0, youTZ())}</b><br>${esc(firstName())} · <b>${esc(theoName())} ${offset(t0, theoTZ())}</b></p>
        ${S.moving ? `<p class="where mono"><a class="sweep" href="#" id="keep">&lt; Keep the current time</a></p>` : ""}
      </div>
      <div class="list" id="list"><div class="axis mono"><div class="hours"></div></div></div>
      <div class="dock" id="dock" hidden>
        <div class="t" id="dt" aria-live="polite"></div>
        <div class="acts"><a class="zoom mono sweep" href="#" id="zoom">Zoom in</a><button class="flood" id="go">${S.moving ? "Move here" : "Continue"} <span class="arr">→</span></button></div>
      </div></section>`);
    main.append(el);
    el.querySelector("#keep")?.addEventListener("click", (ev) => { ev.preventDefault(); S.moving = false; S.busy.clear(); viewManage(); });
    el.querySelector("#go").addEventListener("click", () => { if (S.sel) viewForm(); });
    el.querySelector("#zoom").addEventListener("click", (ev) => { ev.preventDefault(); if (S.day) viewDay(S.day); });

    const list = el.querySelector("#list"), hours = el.querySelector(".hours"), dock = el.querySelector("#dock");
    // Theo's bookable window, on the guest's clock.
    const hourStep = span > 960 ? (mobile() ? 360 : 180) : (mobile() ? 240 : 120);
    for (let m = Math.ceil(s / 60) * 60; m <= e; m += hourStep) hours.append(h(`<span style="left:${pct(m)}">${hm(base(first) + m * 60000, youTZ())}</span>`));
    const rows = [];
    for (let d = first, gap = false; d <= lastDay(); d = addDays(d, 1)) {
      if (!isWorkday(d)) { gap = rows.length > 0; continue; }
      const row = h(`<div class="row${gap ? " after" : ""}" data-ds="${d}">
        <button type="button" class="lbl mono" disabled>${dayLabel(base(d) + s * 60000, youTZ())}</button>
        <div class="bar" tabindex="0" role="slider"><canvas aria-hidden="true"></canvas></div>
      </div>`);
      list.append(row); rows.push(row);
      gap = false;
    }

    const paintSel = () => {
      for (const r of rows) for (const x of r.querySelectorAll(".dsel")) x.remove();
      heat(el, S.sel ? S.sel.dur : 0);
      if (!S.sel || !S.day) { dock.hidden = true; return; }
      const selA = base(S.day) + S.sel.start * 60000, selZ = selA + S.sel.dur * 60000;
      for (const row of rows) {
        const d = row.dataset.ds, rA = base(d) + s * 60000, rZ = base(d) + e * 60000;
        const ovA = Math.max(selA, rA), ovZ = Math.min(selZ, rZ);
        if (ovA >= ovZ) continue;
        const bar = row.querySelector(".bar");
        const leftPct = ((ovA - rA) / (rZ - rA)) * 100, widthPct = ((ovZ - ovA) / (rZ - rA)) * 100;
        const contL = ovA > selA, contR = ovZ < selZ;
        const seg = h(`<div class="dsel${contL ? " cont-l" : ""}${contR ? " cont-r" : ""}" style="left:${leftPct}%;width:${widthPct}%"></div>`);
        bar.append(seg);
        if (!contL && seg.clientWidth > 52) {
          seg.innerHTML = seg.clientWidth > 125 ? `${hm(selA, youTZ())}<small>${durShort(S.sel.dur)}</small>` : hm(selA, youTZ());
        }
      }
      dock.hidden = false;
      el.querySelector("#dt").innerHTML = `${esc(dayLabel(selA, youTZ()))} · ${formatRange(selA, selZ, youTZ())}<span class="u">your time</span><small>${durShort(S.sel.dur)} · ${utcHM(S.sel.start)}–${utcHM(S.sel.start + S.sel.dur)} UTC · ${hm(selA, theoTZ())} for ${esc(firstName())}</small>`;
    };

    const paint = () => {
      const C = colors();
      for (const row of rows) {
        const d = row.dataset.ds, b = S.busy.get(d), bar = row.querySelector(".bar"), lbl = row.querySelector(".lbl"), name = lbl.textContent;
        for (const x of bar.querySelectorAll(".now, .note, .mid")) x.remove();
        const ready = Array.isArray(b) && (e <= 1440 || Array.isArray(S.busy.get(addDays(d, 1))));
        const err = b === "error" || (e > 1440 && S.busy.get(addDays(d, 1)) === "error");
        const free = ready ? freeMinutes(d) : 0;
        lbl.disabled = !free && !err;
        row.classList.toggle("open", free > 0);
        row.classList.toggle("full", ready && !free);
        bar.tabIndex = free > 0 ? 0 : -1;
        bar.setAttribute("aria-label", `${name}, ${err ? "couldn't be read, try again" : !ready ? "loading" : free ? hoursText(free) + " open" : "full"}`);
        dither(row.querySelector("canvas"), (u, v) => {
          const m = s + Math.floor((u * span) / step) * step;
          const tMs = base(d) + (s + u * span) * 60000;
          const skyV = light(sunAlt(tMs, S.you.lat, S.you.lon)) * 0.5;
          if (v >= 0.16 && v <= 0.84) {
            if (ready && isFree(d, m)) return { v: 0.42, c: C.green };
            if (ready && busyAt(base(d) + m * 60000) && Math.abs(v - 0.5) < 0.03) return { v: 1, c: C.ink4 };
            return { v: skyV * 0.28, c: C.skyList };
          }
          return { v: skyV, c: C.skyList };
        });
        if (err) bar.append(h(`<span class="note mono">Couldn't read this day. Try again</span>`));
        // Subtle midnight divider if UTC midnight falls inside this row's window.
        if (s < 1440 && e > 1440) bar.append(h(`<i class="mid" style="left:${pct(1440)}"></i>`));
        if (d === first) bar.append(h(`<i class="now" data-now="calc(100% * ($ - ${s}) / ${span})"></i>`));
      }
      tickClock();
      paintSel();
    };

    // Map pointer (x, y) to a snapped UTC timestamp on the hovered row.
    const rowAtY = (y) => {
      let best = null, bestDist = Infinity;
      for (const r of rows) {
        const rect = r.getBoundingClientRect();
        if (y >= rect.top && y <= rect.bottom) return r;
        const dist = y < rect.top ? rect.top - y : y - rect.bottom;
        if (dist < bestDist) { bestDist = dist; best = r; }
      }
      return best;
    };
    const timeAt = (ev, row) => {
      const r = row.querySelector(".bar").getBoundingClientRect();
      const u = Math.max(0, Math.min(0.9999, (ev.clientX - r.left) / r.width));
      const m = s + Math.floor((u * span) / step) * step;
      return base(row.dataset.ds) + m * 60000;
    };
    const rowForMs = (tMs) => {
      for (const r of rows) {
        const d = r.dataset.ds, rA = base(d) + s * 60000, rZ = base(d) + e * 60000;
        if (tMs >= rA && tMs < rZ) return d;
      }
      return ds(tMs);
    };

    // Click a row to open the zoomed-in day view; drag across open time as a shortcut to select directly.
    let drag = null; // { anchorMs, startX, startY, day, moved }
    list.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0 || ev.target.closest(".lbl")) return;
      const note = ev.target.closest(".note");
      if (note) { load(); return; }
      const bar = ev.target.closest(".row.open .bar");
      if (!bar) return;
      const row = bar.closest(".row");
      const tMs = timeAt(ev, row);
      drag = { anchorMs: fitsMs(tMs, step) ? tMs : null, startX: ev.clientX, startY: ev.clientY, day: row.dataset.ds, moved: false };
      list.setPointerCapture(ev.pointerId);
    });
    list.addEventListener("pointermove", (ev) => {
      if (!drag) return;
      if (!drag.moved) {
        if (Math.hypot(ev.clientX - drag.startX, ev.clientY - drag.startY) < 6) return;
        if (drag.anchorMs === null) return;
        drag.moved = true;
        list.classList.add("dragging");
      }
      const row = rowAtY(ev.clientY);
      if (!row) return;
      const curMs = timeAt(ev, row);
      let aMs = Math.min(drag.anchorMs, curMs), zMs = Math.max(drag.anchorMs, curMs) + step * 60000;
      let dur = (zMs - aMs) / 60000;
      if (minD === maxD) {
        aMs = curMs;
        dur = minD;
      } else if (dur > maxD) {
        dur = maxD;
        if (curMs >= drag.anchorMs) zMs = aMs + maxD * 60000;
        else aMs = zMs - maxD * 60000;
      }
      if (dur >= minD && dur <= maxD && fitsMs(aMs, dur)) {
        S.day = rowForMs(aMs);
        S.sel = { start: (aMs - base(S.day)) / 60000, dur };
        paintSel();
      }
    });
    const endDrag = () => {
      if (!drag) return;
      const d = drag;
      drag = null;
      list.classList.remove("dragging");
      if (!d.moved) {
        viewDay(d.day);
        return;
      }
      if (S.sel && S.sel.dur < minD) S.sel = null;
      paintSel();
    };
    list.addEventListener("pointerup", endDrag);
    list.addEventListener("pointercancel", () => { drag = null; list.classList.remove("dragging"); });
    // Clicking away (or pressing Escape) drops the quick selection.
    const ac = new AbortController();
    document.addEventListener("pointerdown", (ev) => {
      if (!el.isConnected) { ac.abort(); return; }
      if (!S.sel) return;
      if (ev.target.closest(".row.open .bar, .row.open .lbl, .dock")) return;
      S.sel = null;
      paintSel();
    }, { signal: ac.signal });
    document.addEventListener("keydown", (ev) => {
      if (!el.isConnected) { ac.abort(); return; }
      if (ev.key === "Escape" && S.sel) { S.sel = null; paintSel(); }
    }, { signal: ac.signal });
    list.addEventListener("click", (ev) => {
      const lbl = ev.target.closest(".lbl");
      if (!lbl || lbl.disabled) return;
      const d = lbl.closest(".row").dataset.ds;
      if (S.busy.get(d) === "error") return load();
      viewDay(d);
    });
    list.addEventListener("keydown", (ev) => {
      const bar = ev.target.closest(".row.open .bar");
      if (!bar) return;
      const d = bar.closest(".row").dataset.ds;
      if (ev.key === "Enter") { if (S.sel && S.day === d) viewForm(); else viewDay(d); return; }
      const fwd = ev.key === "ArrowRight" || ev.key === "ArrowDown", back = ev.key === "ArrowLeft" || ev.key === "ArrowUp";
      if (!fwd && !back) return;
      ev.preventDefault();
      let st = S.sel && S.day === d ? S.sel.start : s - step, du = S.sel && S.day === d ? S.sel.dur : minD;
      const limit = daySpanEnd(d);
      if (ev.shiftKey && S.sel && S.day === d) du = Math.max(minD, Math.min(maxD, du + (fwd ? step : -step)));
      else st += fwd ? step : -step;
      while (st >= s && st + du <= limit && !fits(d, st, du)) st += fwd || ev.shiftKey ? step : -step;
      if (st >= s && st + du <= limit) { S.day = d; S.sel = { start: st, dur: du }; paintSel(); }
    });

    const load = () => {
      const tail = addDays(lastDay(), 1);
      for (const r of rows) if (S.busy.get(r.dataset.ds) === "error") S.busy.delete(r.dataset.ds);
      if (S.busy.get(tail) === "error") S.busy.delete(tail);
      requestAnimationFrame(() => el.isConnected && paint());
      if (rows.some((r) => !S.busy.has(r.dataset.ds)) || !S.busy.has(tail)) {
        loadBusy(first, tail).then(() => S.view === "days" && el.isConnected && paint());
      }
    };
    load();
  });
}

/* ---------------- one day ---------------- */
function nextOpenDay(d, dir = 1) {
  for (let x = addDays(d, dir); x >= todayDs() && x <= lastDay(); x = addDays(x, dir)) if (isWorkday(x) && (!S.busy.has(x) || freeMinutes(x) > 0)) return x;
  return null;
}

function viewDay(d) {
  if (S.day !== d) S.sel = null;
  S.day = d;
  show("day", () => {
    const { s, e: baseE, step } = rangeOf();
    const e = daySpanEnd(d), span = e - s;
    const t0 = base(d) + s * 60000, t1 = base(d) + e * 60000;
    const d0 = dayLabel(t0, youTZ()), d1 = dayLabel(t1 - 60000, youTZ());
    const title = d0 === d1 ? d0 : `${d0.slice(0, 6).trim()}<small> – ${d1}</small>`;
    const prev = nextOpenDay(d, -1), next = nextOpenDay(d, 1);
    const el = h(`<section class="day">
      ${S.moving ? `<p class="moving mono">Moving your call · was ${esc(dayLabel(Date.parse(S.booking.start), youTZ()))}, ${hm(Date.parse(S.booking.start), youTZ())}</p>` : ""}
      <a class="back mono sweep" href="#" id="all">&lt; All days</a>
      <div class="dayhead"><h1 class="display">${title}</h1>
        <div class="meta mono">${weekCode(d)}<br>${prev ? `<a class="sweep" href="#" data-go="${prev}">&lt; ${dayLabel(base(prev) + 43200e3, "UTC").slice(0, 6).trim()}</a>` : ""} &nbsp; ${next ? `<a class="sweep" href="#" data-go="${next}">${dayLabel(base(next) + 43200e3, "UTC").slice(0, 6).trim()} &gt;</a>` : ""}</div></div>
      <div id="ins"></div>
      <p class="legend mono"><span>Green is open · drag across it, or tab in and use ← → (shift resizes)</span><span>${esc(firstName())}'s hours ${baseE - s >= 1440 ? "00:00–24:00" : `${utcHM(s)}–${utcHM(baseE)}`} UTC · ${S.config.minDuration === S.config.maxDuration ? durShort(S.config.minDuration) : durShort(S.config.minDuration) + " to " + durShort(S.config.maxDuration)}</span></p>
      <div class="commit"><div class="t" id="t" aria-live="polite"></div><button class="flood" id="go">${S.moving ? "Move here" : "Continue"} <span class="arr">→</span></button></div></section>`);
    main.append(el);
    el.querySelector("#all").addEventListener("click", (ev) => { ev.preventDefault(); viewDays(); });
    for (const a of el.querySelectorAll("[data-go]")) a.addEventListener("click", (ev) => { ev.preventDefault(); viewDay(a.dataset.go); });
    const go = el.querySelector("#go");
    go.addEventListener("click", () => { if (S.sel) viewForm(); });

    const vertical = mobile();
    const ins = el.querySelector("#ins");
    const you = S.you, theo = S.theo;
    const at = (m) => base(d) + m * 60000;
    const C = colors();
    let track, place;

    if (!vertical) {
      const hourStep = span > 1200 ? 120 : 60;
      const hourRow = (tz, cls) => {
        const r = h(`<div class="hrs mono ${cls}"></div>`);
        for (let m = Math.ceil(s / 60) * 60; m <= e; m += hourStep) r.append(h(`<span style="left:${((m - s) / span) * 100}%">${hourLabel(at(m), tz)}</span>`));
        return r;
      };
      ins.className = "ins";
      ins.append(
        h(`<div class="who mono"><span>You · <b>${esc(you.city)}</b> ${offset(t0, you.timeZone)}</span><span id="rY"></span></div>`),
        hourRow(you.timeZone, "you"),
        h(`<canvas class="sky" id="skyY" aria-hidden="true"></canvas>`),
        h(`<canvas class="track" id="track" tabindex="0" role="slider"></canvas>`),
        theo ? h(`<canvas class="sky" id="skyT" aria-hidden="true"></canvas>`) : h(`<div></div>`),
        hourRow(theoTZ(), ""),
        h(`<div class="who mono"><span>${esc(firstName())} · <b>${esc(theoName())}</b> ${offset(t0, theoTZ())}</span><span id="rT"></span></div>`),
      );
      const sel = h(`<div class="sel" hidden><div class="beam"></div><div class="slab"></div></div>`);
      ins.append(sel);
      track = ins.querySelector("#track");
      const skyY = ins.querySelector("#skyY"), skyT = ins.querySelector("#skyT");
      place = () => {
        const W = track.clientWidth;
        const top = skyY.offsetTop, bottom = (skyT || track).offsetTop + (skyT || track).offsetHeight;
        if (!S.sel) { sel.hidden = true; ins.querySelector("#rY").textContent = ""; ins.querySelector("#rT").textContent = ""; return; }
        const x = ((S.sel.start - s) / span) * W, w = (S.sel.dur / span) * W;
        sel.hidden = false;
        sel.style.cssText = `left:${x}px;width:${w}px;top:${top}px;height:${bottom - top}px`;
        const slab = sel.querySelector(".slab");
        slab.style.cssText = `top:${track.offsetTop - top}px;height:${track.offsetHeight}px`;
        slab.innerHTML = w > 70 ? `${hm(at(S.sel.start), you.timeZone)}<small>${durShort(S.sel.dur)}</small>` : "";
        ins.querySelector("#rY").innerHTML = `${hm(at(S.sel.start), you.timeZone)} · sun <b>${deg(sunAlt(at(S.sel.start), you.lat, you.lon))}</b>`;
        ins.querySelector("#rT").innerHTML = theo ? `${hm(at(S.sel.start), theo.timeZone)} · sun <b>${deg(sunAlt(at(S.sel.start), theo.lat, theo.lon))}</b>` : `${utcHM(S.sel.start)} UTC`;
      };
      requestAnimationFrame(() => {
        const mm = (u) => s + u * span;
        dither(skyY, (u, v) => ({ v: Math.max(0.035, light(sunAlt(at(mm(u)), you.lat, you.lon)) * (0.25 + 0.6 * (1 - v))), c: C.sun }));
        if (skyT) dither(skyT, (u, v) => ({ v: Math.max(0.035, light(sunAlt(at(mm(u)), theo.lat, theo.lon)) * (0.25 + 0.6 * v)), c: C.sun }));
        paintTrack(); place();
      });
      var slotAt = (ev) => { const r = track.getBoundingClientRect(); return s + Math.max(0, Math.min(span / step - 1, Math.floor(((ev.clientX - r.left) / r.width) * (span / step)))) * step; };
    } else {
      const H = (span / step) * Math.max(14, Math.min(18, 720 / (span / step)));
      ins.className = "vins";
      ins.append(
        h(`<div class="heads mono"><span>You <b>${offset(t0, you.timeZone)}</b></span><span>${esc(firstName())} <b>${offset(t0, theoTZ())}</b></span></div>`),
        h(`<div class="lab you mono" id="lY" style="height:${H}px"></div>`),
        h(`<canvas id="skyY" style="height:${H}px" aria-hidden="true"></canvas>`),
        h(`<canvas id="track" style="height:${H}px;touch-action:none" tabindex="0" role="slider"></canvas>`),
        h(`<canvas id="skyT" style="height:${H}px" aria-hidden="true"></canvas>`),
        h(`<div class="lab mono" id="lT" style="height:${H}px"></div>`),
      );
      for (const [id, tz] of [["lY", you.timeZone], ["lT", theoTZ()]]) {
        const c = ins.querySelector("#" + id);
        for (let m = Math.ceil(s / 60) * 60; m < e; m += 60) c.append(h(`<span style="top:${((m - s) / span) * H}px">${hourLabel(at(m), tz)}</span>`));
      }
      const vs = h(`<div class="vsel" hidden><i></i><span></span></div>`);
      ins.append(vs);
      track = ins.querySelector("#track");
      const skyY = ins.querySelector("#skyY"), skyT = ins.querySelector("#skyT");
      place = () => {
        if (!S.sel) { vs.hidden = true; return; }
        vs.hidden = false;
        vs.style.cssText = `top:${track.offsetTop + ((S.sel.start - s) / span) * H}px;height:${(S.sel.dur / span) * H}px;left:${skyY.offsetLeft}px;right:${ins.clientWidth - (skyT.offsetLeft + skyT.offsetWidth)}px`;
        vs.querySelector("i").style.cssText = `left:${track.offsetLeft - skyY.offsetLeft}px;width:${track.offsetWidth}px`;
        vs.querySelector("span").style.left = `${track.offsetLeft - skyY.offsetLeft + 10}px`;
        vs.querySelector("span").textContent = hm(at(S.sel.start), you.timeZone);
      };
      requestAnimationFrame(() => {
        const mm = (t) => s + t * span;
        dither(skyY, (u, t) => ({ v: Math.max(0.035, light(sunAlt(at(mm(t)), you.lat, you.lon)) * (0.25 + 0.6 * (1 - u))), c: C.sun }));
        if (theo) dither(skyT, (u, t) => ({ v: Math.max(0.035, light(sunAlt(at(mm(t)), theo.lat, theo.lon)) * (0.25 + 0.6 * u)), c: C.sun }));
        paintTrack(); place();
      });
      var slotAt = (ev) => { const r = track.getBoundingClientRect(); return s + Math.max(0, Math.min(span / step - 1, Math.floor(((ev.clientY - r.top) / r.height) * (span / step)))) * step; };
    }

    const over = h(`<div class="over mono" hidden></div>`);
    ins.append(over);
    function paintTrack() {
      const b = S.busy.get(d), bNext = e > 1440 ? S.busy.get(addDays(d, 1)) : [];
      const ready = Array.isArray(b) && Array.isArray(bNext);
      const err = b === "error" || bNext === "error";
      dither(track, (u, v) => {
        const t = vertical ? v : u, x = vertical ? u : v;
        const m = s + Math.floor((t * span) / step) * step;
        if (ready && isFree(d, m)) return { v: 0.36, c: C.green };
        if (ready && busyAt(at(m)) && Math.abs(x - 0.5) < 0.012) return { v: 1, c: C.ink4 };
        return 0;
      });
      // Subtle midnight divider when UTC midnight falls inside the track.
      ins.querySelector(".tmid")?.remove();
      if (!vertical && s < 1440 && e > 1440) {
        const mid = h(`<div class="tmid"></div>`);
        mid.style.cssText = `top:${track.offsetTop}px;height:${track.offsetHeight}px;left:${((1440 - s) / span) * track.offsetWidth}px`;
        ins.insertBefore(mid, ins.querySelector(".sel"));
      }
      // The booking being moved, drawn as an outline.
      ins.querySelector(".ghost")?.remove();
      if (S.moving && S.booking && localDateUTC(S.booking.start) === d) {
        const a = (Date.parse(S.booking.start) - base(d)) / 60000, z = (Date.parse(S.booking.end) - base(d)) / 60000;
        const g = h(`<div class="ghost"><span>Now</span></div>`);
        g.style.cssText = vertical
          ? `left:${track.offsetLeft}px;width:${track.offsetWidth}px;top:${track.offsetTop + ((a - s) / span) * track.offsetHeight}px;height:${((z - a) / span) * track.offsetHeight}px`
          : `top:${track.offsetTop}px;height:${track.offsetHeight}px;left:${((a - s) / span) * track.offsetWidth}px;width:${((z - a) / span) * track.offsetWidth}px`;
        ins.append(g);
      }
      // Overlay states: reading, error, nothing open.
      over.hidden = true;
      const ov = (html) => { over.innerHTML = html; over.hidden = false; over.style.cssText = vertical ? `top:${track.offsetTop + 40}px` : `top:${track.offsetTop}px;height:${track.offsetHeight}px`; };
      if (!ready && !err) ov(`<span>Reading ${esc(firstName())}'s calendar…</span>`);
      else if (err) { ov(`<span class="status err">Couldn't read the calendar. <button class="sweep" id="retry">Try again</button></span>`); over.querySelector("#retry").onclick = () => { S.busy.delete(d); if (e > 1440) S.busy.delete(addDays(d, 1)); load(); }; }
      else if (!freeMinutes(d)) { const n = nextOpenDay(d); ov(`<span>Nothing open on ${dayLabel(base(d) + 43200e3, "UTC").slice(0, 6).trim()}.</span>${n ? `<a class="sweep" href="#" id="nx">Next: ${dayLabel(base(n) + 43200e3, "UTC").slice(0, 6).trim()} →</a>` : ""}`); over.querySelector("#nx")?.addEventListener("click", (ev) => { ev.preventDefault(); viewDay(n); }); }
      track.setAttribute("aria-label", `Start time on ${dayLabel(base(d) + 43200e3, "UTC")}, in your time`);
    }
    function readout() {
      const T = el.querySelector("#t");
      heat(el, S.sel ? S.sel.dur : 0);
      if (!S.sel) {
        T.className = "t idle";
        T.innerHTML = `Drag across the green<small>${S.config.minDuration === S.config.maxDuration ? "tap to place" : `${durShort(S.config.minDuration)} to ${durShort(S.config.maxDuration)} · tap for ${durShort(S.config.minDuration)}`}</small>`;
        go.setAttribute("aria-disabled", "true"); go.style.opacity = ".35";
      } else {
        const a = at(S.sel.start), z = at(S.sel.start + S.sel.dur);
        T.className = "t";
        T.innerHTML = `${formatRange(a, z, youTZ())}<span class="u">your time</span><small>${durShort(S.sel.dur)} · ${utcHM(S.sel.start)}–${utcHM(S.sel.start + S.sel.dur)} UTC · ${hm(a, theoTZ())} for ${esc(firstName())}</small>`;
        go.removeAttribute("aria-disabled"); go.style.opacity = "";
        track.setAttribute("aria-valuetext", `${formatRange(a, z, youTZ())} your time`);
      }
      place();
    }
    // Picking: drag across free time; arrows move, shift+arrows resize.
    let anchor = null;
    const minD = S.config.minDuration, maxD = S.config.maxDuration;
    track.addEventListener("pointerdown", (ev) => {
      const m = slotAt(ev);
      if (!fits(d, m, minD)) { if (!fits(d, m, step)) return; }
      anchor = m; S.sel = { start: m, dur: fits(d, m, minD) ? minD : step }; track.setPointerCapture(ev.pointerId); readout();
    });
    track.addEventListener("pointermove", (ev) => {
      if (anchor === null || minD === maxD) return;
      const m = slotAt(ev);
      let a = Math.min(anchor, m), z = Math.max(anchor, m) + step;
      if (z - a > maxD) { if (m >= anchor) z = a + maxD; else a = z - maxD; }
      if (z - a >= minD && z - a <= maxD && fits(d, a, z - a)) { S.sel = { start: a, dur: z - a }; readout(); }
    });
    track.addEventListener("pointerup", () => {
      anchor = null;
      if (S.sel && S.sel.dur < minD) S.sel = null;
      readout();
    });
    track.addEventListener("keydown", (ev) => {
      const fwd = ev.key === "ArrowRight" || ev.key === "ArrowDown", back = ev.key === "ArrowLeft" || ev.key === "ArrowUp";
      if (ev.key === "Enter" && S.sel) { viewForm(); return; }
      if (!fwd && !back) return;
      ev.preventDefault();
      let st = S.sel ? S.sel.start : s - step, du = S.sel ? S.sel.dur : minD;
      if (ev.shiftKey && S.sel) du = Math.max(minD, Math.min(maxD, du + (fwd ? step : -step)));
      else st += fwd ? step : -step;
      while (st >= s && st + du <= e && !fits(d, st, du)) st += fwd || ev.shiftKey ? step : -step;
      if (st >= s && st + du <= e) { S.sel = { start: st, dur: du }; readout(); }
    });
    async function load() {
      paintTrack(); readout();
      const loadTo = e > 1440 ? addDays(d, 1) : d;
      if (!Array.isArray(S.busy.get(d)) || (e > 1440 && !Array.isArray(S.busy.get(loadTo)))) {
        await loadBusy(d, loadTo);
        if (S.view === "day" && S.day === d) { paintTrack(); readout(); }
      }
    }
    requestAnimationFrame(load);
  });
}
const localDateUTC = (iso) => iso.slice(0, 10);

/* ---------------- details ---------------- */
function viewForm(errorHtml = "") {
  show("form", () => {
    const d = S.day, a = base(d) + S.sel.start * 60000, z = a + S.sel.dur * 60000;
    const when = `${dayLabel(a, youTZ())}, ${hm(a, youTZ())}`;
    const el = h(`<section class="form">
      <div><a class="back mono sweep" href="#" id="back">&lt; Change time</a>
        <h1 class="display">${dayLabel(a, youTZ())}<br>${hm(a, youTZ())}<span style="color:var(--ink-3);font-size:.4em"> your time</span></h1>
        <p class="meta mono">${durShort(S.sel.dur)} · until ${hm(z, youTZ())}<br>${utcHM(S.sel.start)}–${utcHM(S.sel.start + S.sel.dur)} UTC · ${weekCode(d)}<br>${hm(a, theoTZ())} for ${esc(firstName())} in ${esc(theoName())}</p></div>
      ${S.moving
        ? `<form class="sentence" id="f" novalidate><p>Move your call with ${esc(firstName())} to <b style="color:var(--ink);font-weight:400">${esc(when)}</b>?</p>
            <div class="go"><button class="flood" id="sub" type="submit">Move it <span class="arr">→</span></button><span class="err" id="err" role="alert">${errorHtml}</span></div></form>`
        : `<form class="sentence" id="f" novalidate>
            <label>My name is <input id="name" autocomplete="name" required maxlength="200" placeholder="your name" /></label><span class="p">,</span><br>
            <label>send the invite to <input id="email" type="email" autocomplete="email" required maxlength="200" placeholder="you@example.com" /></label><span class="p">.</span><br>
            <label>We'll talk about <input id="notes" maxlength="2000" placeholder="anything" /> <span class="opt">optional</span></label>
            <div class="go"><button class="flood" id="sub" type="submit">Book ${esc(dayLabel(a, youTZ()).slice(0, 6).trim())}, ${hm(a, youTZ())} <span class="arr">→</span></button><span class="err" id="err" role="alert">${errorHtml}</span></div></form>`}
      </section>`);
    main.append(el);
    heat(el, S.sel.dur);
    for (const k of ["name", "email", "notes"]) { const i = el.querySelector("#" + k); if (i && S.draft?.[k]) i.value = S.draft[k]; }
    el.querySelector("#back").addEventListener("click", (ev) => { ev.preventDefault(); viewDay(d); });
    el.querySelector("#err").addEventListener("click", (ev) => { if (ev.target.id === "repick") { ev.preventDefault(); S.busy.delete(d); S.sel = null; viewDay(d); } });
    // The held minutes, across both skies, at the foot of the page.
    if (!mobile()) {
      const held = h(`<div class="held"><span class="k">Held · not booked yet</span><canvas aria-hidden="true"></canvas></div>`);
      main.append(held);
      const C = colors(), call = durColor(S.sel.dur).line;
      const winStart = z > base(d) + DAY ? Math.floor((a - 6 * 3600000) / 3600000) * 3600000 : base(d);
      requestAnimationFrame(() => dither(held.querySelector("canvas"), (u, v) => {
        const t = winStart + u * DAY;
        if (t >= a && t < z) return { v: 1, c: call };
        const p = v < 0.5 ? S.you : S.theo;
        return p ? { v: light(sunAlt(t, p.lat, p.lon)) * 0.45, c: C.sun } : 0;
      }));
    }
    el.querySelector("#name")?.focus();
    el.querySelector("#f").addEventListener("submit", submit);
  });
}

async function submit(ev) {
  ev.preventDefault();
  const f = ev.target, btn = f.querySelector("#sub"), err = f.querySelector("#err");
  const slot = new Date(base(S.day) + S.sel.start * 60000).toISOString().replace(".000Z", "Z");
  let body;
  if (S.moving) body = { token: S.token, slot, timeZone: youTZ() };
  else {
    const name = f.querySelector("#name").value.trim(), email = f.querySelector("#email").value.trim(), notes = f.querySelector("#notes").value.trim();
    S.draft = { name, email, notes };
    if (!name) { err.textContent = "Add your name."; f.querySelector("#name").focus(); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { err.textContent = "That email doesn't look right."; f.querySelector("#email").focus(); return; }
    body = { slot, duration: S.sel.dur, type: S.typeSlug || undefined, name, email, notes: notes || undefined, timeZone: youTZ() };
  }
  err.textContent = "";
  const label = btn.innerHTML;
  btn.disabled = true; btn.classList.add("busy"); btn.firstChild.textContent = S.moving ? "Moving… " : "Booking… ";
  try {
    const res = await fetch(S.moving ? "/api/reschedule" : "/api/book", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) {
      btn.disabled = false; btn.classList.remove("busy"); btn.innerHTML = label;
      err.innerHTML = esc(data.error) + (res.status === 409 ? ` <a href="#" id="repick" class="sweep">Pick another time</a>` : "");
      return;
    }
    const start = S.moving ? data.start : slot;
    const end = S.moving ? data.end : new Date(Date.parse(slot) + S.sel.dur * 60000).toISOString();
    viewDone({ start, end, email: body.email, manageUrl: data.manageUrl, moved: S.moving });
  } catch {
    btn.disabled = false; btn.classList.remove("busy"); btn.innerHTML = label;
    err.textContent = "Something went wrong. Try again.";
  }
}

/* ---------------- booked / manage / ended ---------------- */
function isoKey(startIso, endIso) {
  const d = startIso.slice(0, 10), [y, w, wd] = isoWeek(d);
  const dur = Math.round((Date.parse(endIso) - Date.parse(startIso)) / 60000);
  const parts = [[String(y), "year"], ["-W" + String(w).padStart(2, "0"), `week ${w}`], ["-" + wd, dayLabel(Date.parse(startIso), "UTC").slice(0, 3)], ["T" + startIso.slice(11, 16) + "Z", "UTC start"], ["/", ""], ["PT" + dur + "M", durShort(dur)]];
  return `<div class="iso" aria-label="ISO 8601: ${y}-W${w}-${wd}T${startIso.slice(11, 16)}Z/PT${dur}M">${parts.map(([b, e]) => `<span class="${e ? "" : "sep"}"><b>${b}</b><em>${e || "&nbsp;"}</em></span>`).join("")}</div>`;
}

/** Both skies over the day of the call, around a horizon; the call as a column. */
function moment(startIso, endIso, { hollow = false } = {}) {
  const a = Date.parse(startIso), z = Date.parse(endIso), d = ds(a);
  const winStart = z > base(d) + DAY ? Math.floor((a - 6 * 3600000) / 3600000) * 3600000 : base(d);
  // One band per person: their own sky over their own horizon, labelled like
  // the picker. The call stands as a green column through both.
  const people = [["You", S.you], [firstName(), S.theo]];
  const band = ([who, p]) => `<div class="band">
      <div class="bl mono"><span>${esc(who)} · <b>${esc(p ? p.city : "UTC")}</b></span><span><b>${hm(a, p ? p.timeZone : "UTC")}</b>${p ? ` · sun ${deg(sunAlt(a, p.lat, p.lon))}` : ""}</span></div>
      <canvas aria-hidden="true"></canvas></div>`;
  const el = h(`<div class="moment">${people.map(band).join("")}
    <div class="ax mono">${[0, 6, 12, 18, 24].map((x) => {
      const lbl = hm(winStart + x * 3600000, "UTC").slice(0, 2);
      return `<span style="left:${(x / 24) * 100}%${x ? (x === 24 ? ";transform:translateX(-100%)" : "") : ";transform:none"}">${lbl}${x ? "" : " UTC"}</span>`;
    }).join("")}</div></div>`);
  requestAnimationFrame(() => {
    const C = colors(), call = durColor(minutesOf(startIso, endIso)).line, HZ = 0.72; // horizon height within each band
    el.querySelectorAll("canvas").forEach((cv, i) => {
      const p = people[i][1];
      const ctx = dither(cv, (u, v) => {
        const t = winStart + u * DAY;
        if (t >= a && t < z && !hollow) return { v: 1, c: call };
        if (!p) return 0;
        const alt = sunAlt(t, p.lat, p.lon);
        if (v < HZ) {
          // Sky: filled up to the sun's height (90° = top), faint glow above.
          const up = (HZ - v) / HZ;
          return up < Math.max(0, alt) / 60 ? { v: 0.78 - up * 0.4, c: C.sun } : { v: light(alt) * 0.1, c: C.sun2 };
        }
        // Below the horizon: the sun's depth at night, kept faint.
        const down = (v - HZ) / (1 - HZ);
        return down < Math.max(0, -alt) / 60 ? { v: 0.16, c: C.sun2 } : 0;
      });
      const W = cv.clientWidth, H = cv.clientHeight;
      ctx.fillStyle = C.ink4; ctx.fillRect(0, Math.round(H * HZ), W, 1);
      if (hollow) {
        const x0 = ((a - winStart) / DAY) * W, x1 = ((z - winStart) / DAY) * W;
        ctx.strokeStyle = C.ink2; ctx.setLineDash([3, 3]); ctx.strokeRect(Math.round(x0) + 0.5, 0.5, Math.max(3, Math.round(x1 - x0)), H - 1);
      }
    });
  });
  return el;
}

/** The calendar file for a booking, from its manage link. */
const inviteFile = (manageUrl) => "/api/invite.ics" + new URL(manageUrl, location.href).search;

function viewDone(args) {
  S.doneArgs = args;
  const { start, end, email, manageUrl, moved } = args;
  show("done", () => {
    const a = Date.parse(start), z = Date.parse(end);
    const el = h(`<section class="end"><div>
      <h1 class="display">${moved ? "Moved." : "Booked."}</h1>
      <p class="when">${dayLabel(a, youTZ())}, ${formatRange(a, z, youTZ())} <span class="u">your time</span></p>
      ${isoKey(start, end)}
      <p>${moved ? "An updated invite" : "A calendar invite"} is on its way${email ? ` to ${esc(email)}` : ""}. The call link is in it. You can close this page.</p>
      ${manageUrl ? `<div class="acts"><a class="sweep" href="${esc(manageUrl)}">Reschedule or cancel</a><a class="sweep" href="${esc(inviteFile(manageUrl))}" download="invite.ics">Add to calendar (.ics)</a></div>` : ""}</div></section>`);
    heat(el, minutesOf(start, end));
    el.append(moment(start, end));
    main.append(el);
  });
}

function viewManage() {
  show("manage", () => {
    const b = S.booking, a = Date.parse(b.start), z = Date.parse(b.end);
    const el = h(`<section class="end"><div>
      <h1 class="display small">Your call<br>with ${esc(firstName())}.</h1>
      <p class="when">${dayLabel(a, youTZ())}, ${formatRange(a, z, youTZ())} <span class="u">your time</span></p>
      ${isoKey(b.start, b.end)}
      <p>${b.title && b.title !== "Meeting" ? esc(b.title) + " · " : ""}${hm(a, theoTZ())} for ${esc(firstName())} in ${esc(theoName())}.</p>
      <div id="acts" class="acts"><button class="flood" id="move">Move it <span class="arr">→</span></button><button class="sweep" id="cancel">Cancel the call</button><a class="sweep" href="${esc(inviteFile(location.href))}" download="invite.ics">Add to calendar (.ics)</a></div></div></section>`);
    heat(el, minutesOf(b.start, b.end));
    el.append(moment(b.start, b.end));
    main.append(el);
    el.querySelector("#move").addEventListener("click", () => { S.moving = true; S.busy.clear(); viewDays(); });
    el.querySelector("#cancel").addEventListener("click", () => {
      const acts = el.querySelector("#acts");
      acts.outerHTML = `<div class="confirm" id="acts"><p style="margin:0;color:var(--ink)">Cancel the call on ${dayLabel(a, youTZ())} at ${hm(a, youTZ())}?</p>
        <div class="acts"><button class="flood ink" id="yes">Yes, cancel it</button><button class="sweep" id="no">Keep it</button><span class="status err" id="err" role="alert"></span></div></div>`;
      el.querySelector("#no").addEventListener("click", viewManage);
      el.querySelector("#yes").addEventListener("click", async (ev) => {
        const btn = ev.currentTarget; btn.disabled = true; btn.classList.add("busy"); btn.textContent = "Cancelling…";
        try {
          const res = await fetch("/api/cancel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: S.token, timeZone: youTZ() }) });
          const data = await res.json();
          if (!res.ok) { btn.disabled = false; btn.classList.remove("busy"); btn.textContent = "Yes, cancel it"; el.querySelector("#err").textContent = data.error; return; }
          S.booking.cancelled = true; viewCancelled(true);
        } catch { btn.disabled = false; btn.classList.remove("busy"); btn.textContent = "Yes, cancel it"; el.querySelector("#err").textContent = "Something went wrong. Try again."; }
      });
    });
  });
}

function viewCancelled(justNow) {
  show("cancelled", () => {
    const b = S.booking, a = Date.parse(b.start), z = Date.parse(b.end);
    const el = h(`<section class="end"><div>
      <h1 class="display off">Cancelled.</h1>
      <p class="when struck">${dayLabel(a, youTZ())}, ${hm(a, youTZ())}–${hm(z, youTZ())}</p>
      <p>${justNow ? "A cancellation is on its way to your inbox. " : ""}This call is off, so the link can't move it any more.</p>
      <div class="acts"><a class="flood" href="/">Book a new time <span class="arr">→</span></a></div></div></section>`);
    el.append(moment(b.start, b.end, { hollow: true }));
    main.append(el);
  });
}

function viewProblem(title, text) {
  S.problemArgs = [title, text];
  show("problem", () => {
    main.append(h(`<section class="end"><div><h1 class="display small">${esc(title)}</h1><p>${esc(text)}</p>
      <div class="acts"><a class="flood" href="/">Book a new time <span class="arr">→</span></a></div></div></section>`));
  });
}

const views = { days: viewDays, day: () => viewDay(S.day), form: () => viewForm(), done: () => viewDone(S.doneArgs), manage: viewManage, cancelled: () => viewCancelled(false), problem: () => viewProblem(...S.problemArgs) };

/* ---------------- start ---------------- */
async function init() {
  setTheme(document.documentElement.dataset.theme || "dark");
  document.getElementById("theme").addEventListener("click", () => { setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"); rerender(); });
  main.append(h(`<p class="wait mono">Reading the calendar…</p>`));
  const path = location.pathname.replace(/\/+$/, "");
  if (path === "/manage") S.token = new URLSearchParams(location.search).get("t") || "";
  else if (path) S.typeSlug = path.slice(1);
  try {
    const zones = await fetch("/zones.json").then((r) => r.json()).catch(() => ({}));
    S.you = guestPlace(zones);
    if (S.token !== null) {
      const res = await fetch("/api/manage?t=" + encodeURIComponent(S.token));
      const data = await res.json();
      if (!res.ok) {
        S.config = { ownerName: "Theo" };
        return viewProblem(res.status === 410 ? "This call is gone." : "This link doesn't work.", data.error);
      }
      S.config = data.config; S.booking = data.booking; S.typeSlug = data.config.type?.slug ?? null;
    } else {
      const res = await fetch("/api/config" + (S.typeSlug ? "?type=" + encodeURIComponent(S.typeSlug) : ""));
      if (!res.ok) throw new Error();
      S.config = await res.json();
    }
    S.theo = S.config.place;
    tickClock(); setInterval(tickClock, 30000);
    if (S.booking) return S.booking.cancelled ? viewCancelled(false) : viewManage();
    viewDays();
  } catch {
    main.replaceChildren(h(`<p class="wait mono status err">Couldn't reach the calendar. <a class="sweep" href="">Reload</a></p>`));
  }
}

let resizeT;
addEventListener("resize", () => { clearTimeout(resizeT); resizeT = setTimeout(() => ["days", "day", "done", "manage", "cancelled"].includes(S.view) && rerender(), 200); });

// Exposed for tests and screenshots.
window.__schedule = { S, viewDays, viewDay, viewForm, select(d, start, dur) { S.day = d; S.sel = { start, dur }; viewDay(d); }, rerender };
init();
