// "Susun Foto" tour: instead of a pop-up to read, the customer does each step on the real screen.
// A step with `until` moves on by itself once the customer has done it; a step with `button` waits
// for that button. `target` is the data-tour attribute of the element to spotlight
// (PhotoArrangement.tsx). A `hidden` step shows nothing: the customer has the screen to themselves
// until its `until` holds. `title` and `body` may be functions of the page's labels
// (ArrangeTour's `labels`). A step with `lockScroll` keeps the gallery still, so the customer taps
// a photo instead of browsing. When the tour ends with its last button, the practice picks are
// cleared (PhotoArrangement.tsx). tests/arrange-tour.test.js checks the flow.

export const ARRANGE_TOUR_STEPS = [
  {
    id: "pick",
    target: "arrange-gallery",
    title: "Ketuk foto yang kamu suka",
    body: "Fotonya langsung masuk ke slot kosong di sebelah kanan.",
    until: (s) => s.filledCount > 0,
    // Customers kept scrolling the gallery here instead of tapping a photo.
    lockScroll: true,
  },
  {
    id: "preview",
    target: "arrange-preview-button",
    title: "Lihat fotonya lebih jelas",
    body: "Tekan tombol Preview yang disorot untuk melihat versi HD-nya sebelum memilih.",
    until: (s) => s.previewed,
    button: "Lanjut",
  },
  {
    id: "adjust",
    target: "arrange-filled-slot",
    title: "Atur posisi fotonya",
    body: "Scroll di atas foto untuk zoom, lalu tahan dan geser untuk mengatur posisi.",
    until: (s) => s.adjusted,
    button: "Sudah pas",
  },
  {
    // Customers want to browse and pick on their own here: the tour steps aside and comes back
    // once every slot of the print on screen is filled.
    id: "fill",
    target: "arrange-template",
    hidden: true,
    until: (s) => s.slotCount > 0 && s.filledCount >= s.slotCount,
  },
  {
    id: "check",
    target: "arrange-print-preview",
    title: "Semua slot sudah terisi!",
    body: (l) => `Tekan “${l.previewButton}” untuk melihat hasil cetaknya. Mau ganti foto? Tekan ✕ di pojok foto, atau ⇄ untuk tukar posisi.`,
    until: (s) => s.printPreviewed,
  },
  {
    id: "next",
    target: "arrange-next",
    title: (l) => (l.morePrints ? "Lanjut ke cetak berikutnya" : "Siap dicetak"),
    body: (l) =>
      (l.morePrints
        ? `Kalau sudah oke, tekan “${l.nextButton}” untuk menyusun cetakan berikutnya.`
        : `Kalau sudah oke, tekan “${l.nextButton}” untuk lanjut ke pencetakan.`)
      + " Tadi itu latihan: slot dikosongkan lagi, silakan pilih foto pilihanmu.",
    button: "Mengerti, mulai pilih foto",
  },
];

/** The steps the customer sees (for "Langkah 2 dari 5" and the step dots). */
export const VISIBLE_TOUR_STEPS = ARRANGE_TOUR_STEPS.filter((s) => !s.hidden);

/** A step's title or body: plain text, or text made from the page's labels. */
export const tourText = (text, labels) => (typeof text === "function" ? text(labels) : text ?? "");

/**
 * The step to show for page state `s` ({ filledCount, slotCount, adjusted, previewed,
 * printPreviewed }), starting at `step`: steps the customer has already done are passed.
 * Returns ARRANGE_TOUR_STEPS.length when the tour is over.
 */
export function tourStepFor(step, s) {
  let i = step;
  while (i < ARRANGE_TOUR_STEPS.length && ARRANGE_TOUR_STEPS[i].until?.(s)) i++;
  return i;
}

/** Whether the gallery may scroll: not during the intro pop-up or a `lockScroll` step. */
export function galleryLocked(step, intro) {
  const current = ARRANGE_TOUR_STEPS[step];
  if (!current) return false;
  return Boolean(intro || current.lockScroll);
}

export const ARRANGE_TOUR_DONE_KEY = "ignos_arrange_tour_done";
