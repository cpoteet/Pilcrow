const pitch = document.getElementById("pitch"), mark = pitch.querySelector(".mark");
const frame = document.getElementById("window"), shot = frame.querySelector("img");
const bold = document.getElementById("bold"), italic = document.getElementById("italic");
const link = document.getElementById("link"), get = pitch.querySelector(".get"), marked = [bold, italic, link];

// Each toolbar button's left and right edge in the screenshot, when that is SHOT wide.
const SHOT = 2420, TOP = 99, HEIGHT = 64, BLANK = [640, 14];
const KEYS = [
  [24, 82], [86, 145], [184, 246], [252, 316.5], [317, 376], [379, 438], [446, 500],
  [536, 595], [598, 657], [660, 720], [723, 782], [785, 845],
  [878, 937], [940, 999], [1002, 1061], [1064, 1124], [1127, 1187],
  [1228, 1332], [1348, 1475], [1492, 1609], [1626, 1753], [1770, 1888], [1906, 2042], [2061, 2218],
  [2256, 2316], [2320, 2380],
];
const BOLD = 7, ITALIC = 8, LINK = 17;
const GRAVITY = 3000, STEP = 1 / 60;

const fallTime = height => Math.sqrt(2 * height / GRAVITY);

function fall(from, to, spin) {
  const time = fallTime(to.y - from.y);
  return { time, at: t => ({ x: from.x + (to.x - from.x) * t / time, y: from.y + GRAVITY * t * t / 2, turn: spin[0] + (spin[1] - spin[0]) * t / time }) };
}

function hop(from, to, lift, spin) {
  const peak = Math.min(from.y, to.y) - lift, up = fallTime(from.y - peak), time = up + fallTime(to.y - peak);
  return { time, at: t => ({ x: from.x + (to.x - from.x) * t / time, y: peak + GRAVITY * (t - up) ** 2 / 2, turn: spin[0] + (spin[1] - spin[0]) * t / time }) };
}

function keyframes(path, scale) {
  const total = path.reduce((sum, part) => sum + part.time, 0), landing = path[0].time + path[1].time, frames = [];
  for (let t = 0; t < total + STEP; t += STEP) {
    const now = Math.min(t, total);
    let rest = now, i = 0;
    while (i < path.length - 1 && rest > path[i].time) rest -= path[i++].time;
    const { x, y, turn } = path[i].at(Math.min(rest, path[i].time)), air = Math.max(0, 1 - now / landing);
    frames.push({
      opacity: 1,
      transform: `translate(${x}px,${y}px) rotate(${turn}deg) scale(${1 + (scale - 1) * air})`,
      boxShadow: `0 ${10 * air}px ${22 * air}px rgb(29 23 35 / ${.38 * Math.min(1, air * 3)})`,
    });
  }
  return { frames, total };
}

function seeded(seed) {
  return () => (seed = seed * 16807 % 2147483647) / 2147483647;
}

let finish = () => {};

function build() {
  const origin = shot.getBoundingClientRect(), unit = origin.width / SHOT, layer = document.createDocumentFragment(), keys = [];
  const snap = (length, start) => Math.round(start + length * unit) - start;
  const place = (kind, left, right, x, y) => {
    const l = snap(left, origin.left), t = snap(TOP, origin.top), w = snap(right, origin.left) - l, h = snap(TOP + HEIGHT, origin.top) - t;
    const piece = document.createElement("div");
    piece.className = kind;
    piece.style.cssText = `left:${l}px;top:${t}px;width:${w}px;height:${h}px`;
    const picture = new Image();
    picture.alt = "";
    picture.src = shot.currentSrc;
    picture.style.cssText = `left:${x ?? -l}px;top:${y ?? -t}px;width:${origin.width}px;height:${origin.height}px`;
    piece.append(picture);
    layer.append(piece);
    return piece;
  };
  for (const [left, right] of KEYS) {
    place("gap", left, right, -BLANK[0] * unit, -BLANK[1] * unit);
    keys.push(place("key", left, right));
  }
  frame.append(layer);
  return { keys };
}

function drop({ keys }) {
  const random = seeded(41), home = { x: 0, y: 0 }, edge = shot.getBoundingClientRect();
  const targets = { [BOLD]: [bold, .05, 2.1], [ITALIC]: [italic, .4, 2.1], [LINK]: [get, .62, 1.7] };
  const timers = [], running = [];
  keys.forEach((key, i) => {
    const box = key.getBoundingClientRect(), start = -box.top - 90;
    const [target, wait, scale] = targets[i] || [null, .35 + random() * .85, 1.35 + random() * .4];
    const side = random() < .5 ? -1 : 1, tilt = side * (25 + random() * 50);
    let first;
    if (target) {
      const hit = target.getBoundingClientRect(), sink = target === get ? 0 : hit.height * .2;
      first = { x: hit.left + hit.width / 2 - box.left - box.width / 2, y: hit.top + sink - box.bottom - box.height * (scale - 1) / 4 };
    } else {
      const room = innerWidth - box.right - 24, x = side * (20 + random() * 90);
      first = { x: Math.max(24 - box.left, Math.min(room, x)), y: edge.top - box.bottom };
    }
    const path = [
      fall({ x: first.x - side * 30, y: start }, first, [-tilt * 2, tilt * .3]),
      hop(first, home, target ? 70 : 22 + random() * 50, [tilt * .3, 0]),
      hop(home, home, 9, [0, 0]),
      hop(home, home, 2.5, [0, 0]),
    ];
    const { frames, total } = keyframes(path, scale);
    running.push(key.animate(frames, { duration: total * 1000, delay: wait * 1000, fill: "forwards" }));
    if (target) timers.push(setTimeout(() => {
      (target === get ? link : target).classList.remove("raw");
      target.animate([{ translate: "0 0" }, { translate: "0 7px", easing: "ease-out" }, { translate: "0 -2px" }, { translate: "0 0" }], { duration: 380, easing: "ease-out" });
    }, (wait + path[0].time) * 1000));
  });
  return { timers, running };
}

async function enter() {
  const wide = matchMedia("(min-width:761px)").matches;
  if (wide) marked.forEach(part => part.classList.add("raw"));
  let set, moving = { timers: [], running: [] }, over = false;
  finish = () => {
    if (over) return;
    over = true;
    moving.timers.forEach(clearTimeout);
    marked.forEach(part => part.classList.remove("raw"));
    frame.querySelectorAll(".key,.gap").forEach(piece => piece.remove());
    removeEventListener("resize", finish);
  };
  const late = setTimeout(finish, 4000);
  await Promise.all([shot.decode(), document.fonts.ready]).catch(finish);
  clearTimeout(late);
  if (over) return;
  set = build();
  addEventListener("resize", finish);
  await new Promise(done => setTimeout(done, 350));
  if (over || scrollY >= 40) return finish();
  moving = drop(set);
  await Promise.allSettled(moving.running.map(one => one.finished));
  finish();
}

function show(on) {
  pitch.classList.toggle("markdown", on);
  mark.setAttribute("aria-pressed", on);
  mark.querySelector("span").textContent = on ? "Hide the Markdown" : "Show the Markdown";
}

mark.addEventListener("click", () => { finish(); show(!pitch.classList.contains("markdown")); });

if (matchMedia("(prefers-reduced-motion:no-preference)").matches && scrollY < 40) enter().catch(() => finish());
