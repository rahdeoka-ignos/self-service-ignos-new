// "Susun Foto" tour: instead of a pop-up to read, the customer does each step on the real screen.
// A step with `until` moves on by itself once the customer has done it; a step with `button` waits
// for that button. `target` is the data-tour attribute of the element to spotlight
// (PhotoArrangement.tsx). tests/arrange-tour.test.js checks the flow.

export const ARRANGE_TOUR_STEPS = [
  {
    id: "pick",
    target: "arrange-gallery",
    title: "Ketuk foto yang kamu suka",
    body: "Fotonya langsung masuk ke slot kosong di sebelah kanan.",
    until: (s) => s.filledCount > 0,
  },
  {
    id: "preview",
    target: "arrange-gallery-photo",
    title: "Lihat fotonya lebih jelas",
    body: "Arahkan kursor ke foto lalu tekan Preview untuk melihat versi HD-nya sebelum memilih.",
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
    id: "fill",
    target: "arrange-template",
    title: "Isi semua slotnya",
    body: "Ketuk foto lain sampai semua slot terisi. Salah pilih? Tekan ✕ di pojok foto. Mau tukar posisi? Tekan ⇄.",
    until: (s) => s.slotCount > 0 && s.filledCount >= s.slotCount,
  },
  {
    id: "finish",
    target: "arrange-actions",
    title: "Cek, lalu lanjutkan",
    body: "Tekan Preview untuk melihat hasil cetaknya. Kalau sudah oke, tekan tombol di sebelahnya.",
    button: "Mengerti",
  },
];

/**
 * The step to show for page state `s` ({ filledCount, slotCount, adjusted, previewed }), starting at `step`:
 * steps the customer has already done are passed. Returns ARRANGE_TOUR_STEPS.length when the
 * tour is over.
 */
export function tourStepFor(step, s) {
  let i = step;
  while (i < ARRANGE_TOUR_STEPS.length && ARRANGE_TOUR_STEPS[i].until?.(s)) i++;
  return i;
}

export const ARRANGE_TOUR_DONE_KEY = "ignos_arrange_tour_done";
