// Admin → Riwayat Cetak → "Tunjukkan di folder": opens the computer's file manager at the print
// file, with the file selected. It opens on the computer that runs this kiosk server.
import { spawn } from "child_process";
import path from "path";

/** The command that shows `filePath` selected in the file manager of `platform`. */
export function revealCommand(platform, filePath) {
  if (platform === "win32") {
    // explorer.exe needs `/select,"<path>"` as one argument, quoted exactly like that.
    return { cmd: "explorer.exe", args: [`/select,"${path.win32.normalize(filePath)}"`], options: { windowsVerbatimArguments: true } };
  }
  if (platform === "darwin") return { cmd: "open", args: ["-R", filePath], options: {} };
  return { cmd: "xdg-open", args: [path.dirname(filePath)], options: {} }; // Linux: the folder, no selection
}

/** Starts the file manager and returns at once (explorer.exe reports exit code 1 even when it worked). */
export function revealFile(filePath, { platform = process.platform, spawnImpl = spawn } = {}) {
  const { cmd, args, options } = revealCommand(platform, filePath);
  const child = spawnImpl(cmd, args, { ...options, detached: true, stdio: "ignore" });
  child.on?.("error", (err) => console.warn(`[RiwayatCetak] File manager tidak bisa dibuka: ${err.message}`));
  child.unref?.();
}
