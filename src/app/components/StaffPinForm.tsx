import { useState } from "react";

export const staffButton = "h-12 rounded-[10px] px-4 text-[15px] font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-default focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#171717]";
export const staffPrimary = `${staffButton} bg-[#171717] text-white hover:bg-[#333]`;
export const staffSecondary = `${staffButton} border border-[#d4d4d4] bg-white text-[#171717] hover:bg-[#f5f5f5]`;
export const staffField = "h-12 w-full rounded-[10px] border border-[#d4d4d4] bg-white px-3 text-[16px] text-[#171717] outline-none focus:border-[#171717]";

/** Staff PIN with a keypad, for staff windows on the customer screen. Emptied after every try. `ready`: false while something else must be filled in first. */
export function StaffPinForm({ busy, onSubmit, label = "PIN staf", action = "Buka", ready = true }: { busy: boolean; onSubmit: (pin: string) => void; label?: string; action?: string; ready?: boolean }) {
  const [pin, setPin] = useState("");
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (ready && pin.length >= 4) { onSubmit(pin); setPin(""); } }}>
      <label htmlFor="staff-pin" className="mb-1.5 block text-[14px] font-medium">{label}</label>
      <input id="staff-pin" type="password" inputMode="numeric" autoComplete="off" maxLength={8} value={pin} disabled={busy} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} className={`${staffField} text-center tracking-[0.4em]`} />
      <div className="mt-3 grid grid-cols-3 gap-2">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", "Hapus", "0", action].map((k) => (
          <button key={k} type={k === action ? "submit" : "button"} disabled={busy || (k === action && (!ready || pin.length < 4))} className={k === action ? staffPrimary : staffSecondary}
            onClick={k === action ? undefined : () => setPin((p) => (k === "Hapus" ? p.slice(0, -1) : (p + k).slice(0, 8)))}>{k}</button>
        ))}
      </div>
    </form>
  );
}
