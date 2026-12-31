import { useEffect, useRef, useState } from "react";
import { memberCodeFrom } from "../../utils/memberCode.js";
import { staffField as field, staffPrimary as primary, staffSecondary as secondary } from "./StaffPinForm";

type JsQr = (data: Uint8ClampedArray, width: number, height: number, options: { inversionAttempts: "dontInvert" }) => { data: string } | null;
type Detector = { detect: (from: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
type DetectorClass = { new (options: { formats: string[] }): Detector; getSupportedFormats: () => Promise<string[]> };
const page = window as unknown as { jsQR?: JsQr; BarcodeDetector?: DetectorClass };

/** Reads one QR from the picture. macOS has its own reader; elsewhere public/vendor/jsqr.js is loaded when it is needed. */
async function qrReader(video: HTMLVideoElement): Promise<() => Promise<string | null>> {
  if (page.BarcodeDetector && (await page.BarcodeDetector.getSupportedFormats()).includes("qr_code")) {
    const detector = new page.BarcodeDetector({ formats: ["qr_code"] });
    return async () => (await detector.detect(video))[0]?.rawValue ?? null;
  }
  if (!page.jsQR) {
    await new Promise<void>((done, failed) => {
      const script = document.createElement("script");
      script.src = "/vendor/jsqr.js";
      script.onload = () => done();
      script.onerror = () => { script.remove(); failed(new Error("jsQR")); };
      document.head.append(script);
    });
  }
  const canvas = document.createElement("canvas");
  const paint = canvas.getContext("2d", { willReadFrequently: true })!;
  // Middle of the picture and reading size, in turn: a QR that is near, far or blurred reads at a different size.
  const looks = [[1, 480], [0.7, 480], [1, 640], [0.55, 480]];
  let next = 0;
  return async () => {
    const [part, most] = looks[next++ % looks.length];
    const side = Math.min(video.videoWidth, video.videoHeight) * part;
    const size = Math.round(Math.min(side, most));
    if (!size) return null;
    canvas.width = canvas.height = size;
    paint.imageSmoothingQuality = "high";
    paint.drawImage(video, (video.videoWidth - side) / 2, (video.videoHeight - side) / 2, side, side, 0, 0, size, size);
    return page.jsQR!(paint.getImageData(0, 0, size, size).data, size, size, { inversionAttempts: "dontInvert" })?.data ?? null;
  };
}
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

interface Props {
  busy: boolean;
  /** Throws with words for staff when the card is refused. */
  onCode: (code: string) => Promise<void>;
  onClose: () => void;
}

/** Member card at the payment: camera, USB scanner (it types into the field), or the code by hand. */
export function MemberCardScan({ busy, onCode, onClose }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState("Membuka kamera…");
  const [live, setLive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const send = useRef(onCode);
  send.current = onCode;

  const take = async (text: string, scanned: boolean) => {
    const found = memberCodeFrom(text);
    if (!found) { setError(scanned ? "Itu bukan QR kartu member." : "Kodenya 8 huruf dan angka."); return; }
    setError(null);
    try { await send.current(found); } catch (err) { setError(err instanceof Error ? err.message : "Belum bisa dicek. Coba lagi."); }
  };
  const taking = useRef(take);
  taking.current = take;

  useEffect(() => {
    let on = true;
    let stream: MediaStream | null = null;
    const off = () => stream?.getTracks().forEach((t) => t.stop());
    input.current?.focus();
    void (async () => {
      const view = video.current!;
      const read = await qrReader(view).catch(() => null);
      if (!on) return;
      if (!read || !navigator.mediaDevices?.getUserMedia) return setStatus("Kamera belum bisa dipakai di komputer ini. Ketik kodenya.");
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
        if (!on) return off();
        view.srcObject = stream;
        await view.play();
      } catch (err) {
        off();
        const name = err instanceof Error ? err.name : "";
        if (on) setStatus(name === "NotFoundError" ? "Kamera tidak ditemukan. Ketik kodenya." : name === "NotAllowedError" ? "Kamera belum diizinkan. Ketik kodenya." : "Kamera sedang tidak bisa dibuka. Ketik kodenya.");
        return;
      }
      if (!on) return;
      setLive(true);
      setStatus("Arahkan QR di kartu ke kamera.");
      while (on) {
        const text = await read().catch(() => null);
        if (!on) return;
        if (text) {
          await taking.current(text, true);
          await pause(1500); // the same QR is not asked over and over
        }
        await pause(90);
      }
    })();
    return () => { on = false; off(); };
  }, []);

  return (
    <form onSubmit={(e) => { e.preventDefault(); void take(code, false).then(() => input.current?.select()); }} className="mb-3 rounded-[10px] border border-[#e5e5e5] p-3">
      <video ref={video} muted playsInline aria-hidden="true" className={`mb-2 aspect-video w-full -scale-x-100 rounded-[8px] bg-[#171717] object-cover ${live ? "" : "hidden"}`} />
      <p role="status" className="mb-2 text-[14px] text-[#525252]">{status}</p>
      <input ref={input} aria-label="Kode member" autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="Atau ketik kode kartunya" value={code} onChange={(e) => { setCode(e.target.value); setError(null); }} className={field} />
      {error && <p role="alert" className="mt-2 text-[14px] text-[#991b1b]">{error}</p>}
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button type="button" onClick={onClose} className={secondary}>Batal</button>
        <button type="submit" disabled={busy || !code.trim()} className={primary}>Pakai kode</button>
      </div>
    </form>
  );
}
