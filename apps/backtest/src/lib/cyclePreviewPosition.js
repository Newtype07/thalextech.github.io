// Prefer above the bars. If it cannot fit, use a side panel that leaves the
// hovered bar exposed so the user can continue scrubbing without obstruction.
export function cyclePreviewPosition(anchor, viewport) {
  const gap = 16;
  let width = Math.min(1020, viewport.width - gap * 2);
  const height = Math.min(470, viewport.height - gap * 2, Math.max(340, width * 470 / 1020));
  let left = Math.max(gap, Math.min(viewport.width - width - gap, anchor.x - width / 2));
  let top = anchor.y - height - gap;
  if (top < gap) {
    if (anchor.y + height + gap * 2 <= viewport.height) {
      top = anchor.y + gap;
    } else {
      const rightSpace = viewport.width - anchor.x;
      const sideWidth = Math.min(width, Math.max(anchor.x, rightSpace) - gap * 2);
      if (sideWidth >= 280) {
        width = sideWidth;
        left = rightSpace >= anchor.x ? anchor.x + gap : anchor.x - width - gap;
      }
      top = Math.max(gap, Math.min(viewport.height - height - gap, anchor.y - height / 2));
    }
  }
  top = Math.min(viewport.height - height - gap, top + 12);
  return { left, top, width, height };
}
