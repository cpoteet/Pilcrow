// Pinching on the trackpad makes the page larger or smaller, text, margins and
// pictures alike, so lines break about where they did.
const MIN = 0.5;
const MAX = 3;
export const clampZoom = (zoom) => Math.max(MIN, Math.min(MAX, +zoom || 1));

// apply(zoom) sets it. onStart() and onChange(zoom) are for what depends on it.
export function createZoom({ desk, sheet, apply, onStart, onChange }) {
  let zoom = 1;
  let pinch = null;

  const top = () => desk.getBoundingClientRect().top;
  const blocks = () => sheet.querySelector(".doc").children;

  // The block at a height in the window, and how far down it that is. Null at the
  // very top of the page, unless a height is given.
  function place(y = desk.scrollTop ? top() : null) {
    if (y === null) return null;
    const all = blocks();
    let low = 0;
    let high = all.length - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (all[mid].getBoundingClientRect().bottom > y) high = mid;
      else low = mid + 1;
    }
    const r = all[low].getBoundingClientRect();
    return { block: low, part: r.height ? (y - r.top) / r.height : 0 };
  }

  function scrollTo(at, y = top()) {
    const r = at && blocks()[at.block]?.getBoundingClientRect();
    desk.scrollTop = r ? desk.scrollTop + r.top + at.part * r.height - y : 0;
  }

  // Keep what is at x, y in the window where it is.
  function set(next, x = desk.getBoundingClientRect().left + desk.clientWidth / 2, y = top()) {
    const before = sheet.getBoundingClientRect().left;
    const at = place(y);
    const by = next / zoom;
    zoom = next;
    apply(zoom);
    desk.scrollLeft += sheet.getBoundingClientRect().left + (x - before) * by - x;
    scrollTo(at, y);
  }

  desk.addEventListener("gesturestart", (e) => {
    e.preventDefault();
    const r = sheet.getBoundingClientRect();
    pinch = { x: e.clientX, y: e.clientY, to: zoom };
    sheet.style.transformOrigin = `${e.clientX - r.left}px ${e.clientY - r.top}px`;
    onStart();
  });
  desk.addEventListener("gesturechange", (e) => {
    e.preventDefault();
    if (!pinch) return;
    pinch.to = clampZoom(zoom * e.scale);
    if (Math.abs(pinch.to - 1) < 0.03) pinch.to = 1;
    // Only a picture of it until the fingers lift: laying out a long page is slow.
    sheet.style.transform = `scale(${pinch.to / zoom})`;
    onChange(pinch.to);
  });
  desk.addEventListener("gestureend", (e) => {
    e.preventDefault();
    if (!pinch) return;
    const { to, x, y } = pinch;
    pinch = null;
    sheet.style.transform = sheet.style.transformOrigin = "";
    set(to, x, y);
    onChange(to);
  });

  return {
    place,
    scrollTo,
    set: (next) => {
      set(clampZoom(next));
      onChange(zoom);
    },
  };
}
