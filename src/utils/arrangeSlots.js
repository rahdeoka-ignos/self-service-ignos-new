// Slot bookkeeping for the "Susun Foto" screen (PhotoArrangement.tsx), kept free of React so
// tests/arrange-slots.test.js can check it. Slots are numbered from 1: { [slotNumber]: value }.

/** How many photo slots a template has. */
export function slotCountOf(tpl) {
  if (!tpl) return 0;
  switch (tpl.layout) {
    case "1":
    case "newspaper":
    case "wannabeyours":
    case "300days":
      return 1;
    case "2":
    case "aboutu-v2":
      return 2;
    case "4":
      return 4;
    case "8":
      return 8;
    case "custom":
      return tpl.customSlots?.length ?? 0;
    default:
      return 6;
  }
}

/**
 * Swap what slots `a` and `b` hold (a photo, or its zoom/position). Either may be empty: the
 * other one's content then simply moves over.
 */
export function swapSlots(slots, a, b) {
  const next = { ...(slots || {}) };
  if (a === b) return next;
  const va = next[a];
  const vb = next[b];
  delete next[a];
  delete next[b];
  if (vb !== undefined) next[a] = vb;
  if (va !== undefined) next[b] = va;
  return next;
}

/**
 * The photos of a print after its template is changed to one with `count` slots: they keep their
 * order and fill slots 1..count; photos that no longer fit are returned in `dropped`.
 */
export function refitSlots(slots, count) {
  const photos = Object.keys(slots || {})
    .map(Number)
    .sort((x, y) => x - y)
    .map((n) => slots[n]);
  const kept = {};
  photos.slice(0, Math.max(0, count)).forEach((photo, i) => {
    kept[i + 1] = photo;
  });
  return { slots: kept, dropped: photos.slice(Math.max(0, count)) };
}

/** A template from /api/templates, in the shape the Susun Foto screen and print use. */
export function toArrangeTemplate(entry) {
  return {
    background: `/templates/${entry.name}/background.png`,
    overlay: entry.overlay || undefined,
    layout: entry.layout,
    customSlots: entry.slots,
  };
}
