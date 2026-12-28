import { useState } from "react";
import { WosetArtwork, type WosetScene } from "./WosetArtwork";

/** The add-on's own video/photo, filling the card. The illustration only stands in when there is none. */
export function WosetProductMedia({ source, title, scene }: { source: string; title: string; scene: WosetScene }) {
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const video = /\.(mp4|webm)(?:[?#]|$)/i.test(source);
  const mediaClass = `absolute inset-0 h-full w-full object-cover transition-opacity duration-300 motion-reduce:transition-none ${ready ? "opacity-100" : "opacity-0"}`;
  return (
    <div className="relative h-full w-full">
      {failed && <WosetArtwork scene={scene} className="absolute inset-0 h-full w-full p-4" />}
      {!failed && (video
        ? <video src={source} aria-label={title} className={mediaClass} autoPlay loop muted playsInline onLoadedData={() => setReady(true)} onError={() => { setReady(false); setFailed(true); }} />
        : <img src={source} alt={title} className={mediaClass} onLoad={() => setReady(true)} onError={() => { setReady(false); setFailed(true); }} />)}
    </div>
  );
}
