import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { renderThumbnails } from "./thumbs";

/** DEV-ONLY page used by scripts/render-thumbnails.py to pre-render PNG thumbnails from the GLB assets. */
export default function DevThumbs() {
  const [status, setStatus] = useState("rendering…");
  useEffect(() => {
    (async () => {
      const cat = await api<{ buildings: { id: string; assetPath: string }[] }>("/catalog");
      const items = [
        ...cat.buildings.map((b) => ({ name: b.id, url: b.assetPath, kind: "building" as const })),
        ...["explorer", "scientist", "engineer", "architect", "programmer", "inventor"].map((a) => ({ name: `avatar_${a}`, url: `/assets/avatars/${a}.glb`, kind: "avatar" as const })),
        // ?vehicles=1 also renders the traffic models (for checking them, not used as thumbnails).
        ...(location.search.includes("project=1") ? [0, 1, 2, 3, 4, 5].map((n) => ({ name: `project_${n}`, url: `/assets/project/ala_too_${n}.glb`, kind: "building" as const })) : []),
        ...(location.search.includes("vehicles=1") ? ["sedan_red", "hatch_green", "suv_grey", "taxi", "police", "van_white", "pickup_blue", "bus", "truck"].map((v) => ({ name: `vehicle_${v}`, url: `/assets/vehicles/${v}.glb`, kind: "building" as const })) : []),
      ];
      const out = await renderThumbnails(items);
      (window as unknown as { __thumbs: unknown }).__thumbs = out;
      setStatus(`done: ${Object.keys(out).length}`);
    })().catch((e) => setStatus("error: " + e));
  }, []);
  return <div id="thumb-status" className="p-8 text-white">{status}</div>;
}
