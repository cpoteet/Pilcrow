// Reordering tabs by dragging, with pointer events: HTML drag and drop reaches the app as a file drop.

const THRESHOLD = 4;
const EDGE = 28;

// The dragged tab's slot in the list without it: a neighbour yields once an edge passes its middle.
export const dropIndex = (mids, from, center, half) =>
  mids.filter((m, i) => (i < from ? m <= center - half : i > from && m < center + half)).length;

export const moved = (list, from, to) => {
  const out = list.slice();
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
};

let drag = null;

export const tabDragging = () => !!drag?.live;

// After a drag, onEnd gets the tabs' ids in their new order, or null if nothing moved.
export function dragTabs(bar, onEnd) {
  const origin = () => bar.getBoundingClientRect().left - bar.scrollLeft;

  function update() {
    const d = drag;
    const dx = Math.max(d.min, Math.min(d.max, d.pointerX - origin() - d.startX));
    d.to = dropIndex(d.mids, d.from, d.mids[d.from] + dx, d.half);
    d.items.forEach((el, i) => {
      const shift = i === d.from ? dx : d.from < i && i <= d.to ? -d.step : d.to <= i && i < d.from ? d.step : 0;
      el.style.transform = shift ? `translateX(${shift}px)` : "";
    });
  }

  function scrollAtEdges() {
    const { left, right } = bar.getBoundingClientRect();
    const x = drag.pointerX;
    const speed = x < left + EDGE ? -(left + EDGE - x) : x > right - EDGE ? x - (right - EDGE) : 0;
    if (speed) {
      bar.scrollLeft += Math.max(-12, Math.min(12, speed / 2));
      update();
    }
    drag.frame = requestAnimationFrame(scrollAtEdges);
  }

  function start() {
    const d = drag;
    if (!d.items[d.from].isConnected) return end(false);
    d.live = true;
    bar.setPointerCapture(d.pointer);
    bar.classList.add("dragging");
    d.items[d.from].classList.add("lifted");
    addEventListener("keydown", onKey, true);
    bar.addEventListener("scroll", update);
    d.frame = requestAnimationFrame(scrollAtEdges);
  }

  function onMove(e) {
    if (e.pointerId !== drag.pointer) return;
    drag.pointerX = e.clientX;
    if (!drag.live && Math.abs(e.clientX - origin() - drag.startX) < THRESHOLD) return;
    if (!drag.live) start();
    if (drag) update();
  }

  const onUp = (e) => e.pointerId === drag.pointer && end(true);
  const onCancel = () => end(false);
  const onKey = (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    end(false, true);
  };
  const swallow = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };

  // held: the button is still down, and its release isn't a click either.
  function end(commit, held) {
    const d = drag;
    if (!d) return;
    drag = null;
    removeEventListener("pointermove", onMove);
    removeEventListener("pointerup", onUp);
    removeEventListener("pointercancel", onCancel);
    bar.removeEventListener("lostpointercapture", onCancel);
    removeEventListener("keydown", onKey, true);
    bar.removeEventListener("scroll", update);
    cancelAnimationFrame(d.frame);
    if (bar.hasPointerCapture(d.pointer)) bar.releasePointerCapture(d.pointer);
    bar.classList.remove("dragging");
    for (const el of d.items) {
      el.style.transform = "";
      el.classList.remove("lifted");
    }
    if (!d.live) return;
    // The click that ends a drag isn't a click on a tab.
    addEventListener("click", swallow, true);
    const unswallow = () => setTimeout(() => removeEventListener("click", swallow, true));
    if (held) addEventListener("pointerup", unswallow, { once: true, capture: true });
    else unswallow();
    onEnd(commit && d.to !== d.from ? moved(d.ids, d.from, d.to) : null);
  }

  bar.addEventListener("pointerdown", (e) => {
    end(false);
    if (e.button !== 0 || e.ctrlKey || e.target.closest(".x")) return;
    const tab = e.target.closest(".tabw");
    if (!tab) return;
    const items = [...bar.querySelectorAll(".tabw")];
    const at = origin();
    const rects = items.map((el) => el.getBoundingClientRect());
    const from = items.indexOf(tab);
    const gap = parseFloat(getComputedStyle(bar).columnGap) || 0;
    drag = {
      items,
      ids: items.map((el) => el.dataset.id),
      from,
      to: from,
      pointer: e.pointerId,
      pointerX: e.clientX,
      startX: e.clientX - at,
      mids: rects.map((r) => r.left - at + r.width / 2),
      half: rects[from].width / 2,
      step: rects[from].width + gap,
      min: rects[0].left - rects[from].left,
      max: rects.at(-1).right - rects[from].right,
      live: false,
      frame: 0,
    };
    addEventListener("pointermove", onMove);
    addEventListener("pointerup", onUp);
    addEventListener("pointercancel", onCancel);
    bar.addEventListener("lostpointercapture", onCancel);
  });
}
