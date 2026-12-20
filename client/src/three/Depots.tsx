import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";
import { soundSources } from "../audio/sound";
import { weather } from "./weather";
import type { Emitter } from "./Life";

/** Which vehicle stands at each depot marker, how long it is, and how its crew dresses. */
const DEPOT: Record<string, { model: string; length: number; shirt: string; pants: string; hat: string }> = {
  ambulance: { model: "ambulance", length: 1.4, shirt: "#f1f5f9", pants: "#e2e8f0", hat: "#f1f5f9" },
  police: { model: "police", length: 1.25, shirt: "#1e3a8a", pants: "#0f172a", hat: "#1e3a8a" },
  fire: { model: "fire_truck", length: 1.75, shirt: "#3b2f2a", pants: "#3b2f2a", hat: "#facc15" },
};
const FLASH = new Set(["sirenA", "sirenB", "lightRed", "lightBlue"]);

// one call cycle, seconds
const T_ALARM = 2.6, T_OUT = 2.4, T_AWAY = 16, T_BACK = 3.2;
const DRIVE = 4.2; // how far the vehicle drives out before it is on the street and gone

/**
 * The police car, fire truck and ambulance parked at their stations. Every minute or so a call
 * comes in: the beacons start flashing, the crew runs to the vehicle, it drives out onto the
 * street with its siren on, and a while later it backs into its bay again and the crew steps out.
 */
export function Depots({ emitters }: { emitters: Emitter[] }) {
  const depots = emitters.filter((e) => e.kind === "depot" && e.sub && DEPOT[e.sub]);
  if (!depots.length) return null;
  return <>{depots.map((d) => <Depot key={d.seed} at={d.pos} yaw={d.yaw ?? 0} sub={d.sub!} seed={d.seed} />)}</>;
}

function Depot({ at, yaw, sub, seed }: { at: THREE.Vector3; yaw: number; sub: string; seed: number }) {
  const cfg = DEPOT[sub];
  const gltf = useGLTF(`/assets/vehicles/${cfg.model}.glb`);
  const { obj, flash, scale } = useMemo(() => {
    const obj = gltf.scene.clone(true);
    const flash: THREE.MeshStandardMaterial[] = [];
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mat = m.material as THREE.MeshStandardMaterial;
      if (mat?.name === "glass") mat.userData.noGlow = true;
      if (FLASH.has(mat?.name)) { const c = mat.clone(); c.userData.half = /A|Red/.test(mat.name) ? 0 : 1; m.material = c; flash.push(c); }
    });
    const box = new THREE.Box3().setFromObject(obj);
    const scale = cfg.length / Math.max(0.1, box.max.z - box.min.z);
    return { obj, flash, scale };
  }, [gltf, cfg.length]);
  useEffect(() => () => flash.forEach((m) => m.dispose()), [flash]);

  const car = useRef<THREE.Group>(null);
  const crew = useRef<(THREE.Group | null)[]>([]);
  const period = useMemo(() => 55 + ((seed * 37) % 40), [seed]);
  const offset = useMemo(() => (seed * 13.7) % period, [seed, period]);
  const sirenPos = useMemo(() => new THREE.Vector3(), []);
  const fwd = useMemo(() => new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)), [yaw]);
  const side = useMemo(() => new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)), [yaw]);
  // where the two crew members stand while waiting (beside the vehicle) and where they get in
  const spots = useMemo(() => [
    { idle: at.clone().addScaledVector(side, 0.75).addScaledVector(fwd, 0.1), door: at.clone().addScaledVector(side, 0.35).addScaledVector(fwd, 0.25) },
    { idle: at.clone().addScaledVector(side, 0.95).addScaledVector(fwd, -0.35), door: at.clone().addScaledVector(side, -0.35).addScaledVector(fwd, 0.25) },
  ], [at, side, fwd]);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime, c = (t + offset) % period;
    const callAt = period - (T_ALARM + T_OUT + T_AWAY + T_BACK);
    const k = c - callAt; // time since the call came in (negative = waiting)
    let drive = 0, visible = true, sirens = false, crewIn = 0; // crewIn 0 = standing by, 1 = inside
    if (k >= 0) {
      sirens = k < T_ALARM + T_OUT + T_AWAY;
      if (k < T_ALARM) crewIn = k / T_ALARM;
      else if (k < T_ALARM + T_OUT) { crewIn = 1; const u = (k - T_ALARM) / T_OUT; drive = u * u * DRIVE; }
      else if (k < T_ALARM + T_OUT + T_AWAY) { crewIn = 1; visible = false; }
      else { const u = (k - T_ALARM - T_OUT - T_AWAY) / T_BACK; drive = (1 - (1 - (1 - u) * (1 - u))) * DRIVE; crewIn = u > 0.95 ? 1 - (u - 0.95) / 0.05 : 1; }
    }
    if (car.current) {
      car.current.visible = visible && drive < DRIVE - 0.05;
      car.current.position.copy(at).addScaledVector(fwd, drive);
      // fade out at the street edge by shrinking slightly
      const fade = drive > DRIVE - 0.8 ? Math.max(0.05, (DRIVE - drive) / 0.8) : 1;
      car.current.scale.setScalar(scale * fade);
    }
    const on = Math.floor(t * 5) % 2;
    for (const m of flash) m.emissiveIntensity = sirens ? (m.userData.half === on ? 3.4 : 0.1) : 0.12;
    if (sirens && visible) soundSources.sirens.push(sirenPos.copy(at).addScaledVector(fwd, drive));
    crew.current.forEach((g, i) => {
      if (!g) return;
      const s = spots[i];
      const u = Math.min(1, crewIn * 1.25);
      g.visible = u < 0.98;
      g.position.lerpVectors(s.idle, s.door, u);
      const running = crewIn > 0 && crewIn < 1;
      g.rotation.y = running ? Math.atan2(s.door.x - s.idle.x, s.door.z - s.idle.z) : yaw + Math.PI / 2 * (i ? 1 : -1) + Math.sin(t * 0.4 + i) * 0.3;
      g.position.y = 0.06 + (running ? Math.abs(Math.sin(t * 16)) * 0.05 : 0);
      const legL = g.getObjectByName("legL"), legR = g.getObjectByName("legR"), arm = g.getObjectByName("arm");
      const sw = running ? Math.sin(t * 16) * 0.8 : 0;
      if (legL) legL.rotation.x = sw; if (legR) legR.rotation.x = -sw;
      if (arm) arm.rotation.x = running ? -sw : -0.2 + Math.sin(t * 1.3 + i * 2) * 0.25; // chatting
    });
    void weather;
  });

  return (
    <>
      <group ref={car} rotation={[0, yaw, 0]}><primitive object={obj} /></group>
      {[0, 1].map((i) => (
        <group key={i} ref={(o) => { crew.current[i] = o; }} scale={0.6}>
          <group name="legL" position={[-0.05, 0.42, 0]}><mesh position={[0, -0.2, 0]}><boxGeometry args={[0.08, 0.42, 0.1]} /><meshStandardMaterial color={cfg.pants} /></mesh></group>
          <group name="legR" position={[0.05, 0.42, 0]}><mesh position={[0, -0.2, 0]}><boxGeometry args={[0.08, 0.42, 0.1]} /><meshStandardMaterial color={cfg.pants} /></mesh></group>
          <mesh position={[0, 0.65, 0]}><boxGeometry args={[0.26, 0.38, 0.15]} /><meshStandardMaterial color={cfg.shirt} /></mesh>
          {sub === "fire" && <mesh position={[0, 0.6, 0]}><boxGeometry args={[0.27, 0.04, 0.16]} /><meshStandardMaterial color="#fde047" emissive="#fde047" emissiveIntensity={0.3} /></mesh>}
          {sub === "ambulance" && <mesh position={[0, 0.72, 0.08]}><boxGeometry args={[0.08, 0.08, 0.01]} /><meshStandardMaterial color="#dc2626" /></mesh>}
          <mesh position={[0, 0.95, 0]}><boxGeometry args={[0.16, 0.18, 0.16]} /><meshStandardMaterial color="#e0ac69" /></mesh>
          <mesh position={[0, 1.07, 0]}><boxGeometry args={[0.19, sub === "fire" ? 0.1 : 0.06, 0.19]} /><meshStandardMaterial color={cfg.hat} /></mesh>
          <group name="arm" position={[0.17, 0.8, 0]}><mesh position={[0, -0.15, 0]}><boxGeometry args={[0.07, 0.3, 0.07]} /><meshStandardMaterial color={cfg.shirt} /></mesh></group>
          <group position={[-0.17, 0.8, 0]}><mesh position={[0, -0.15, 0]}><boxGeometry args={[0.07, 0.3, 0.07]} /><meshStandardMaterial color={cfg.shirt} /></mesh></group>
        </group>
      ))}
    </>
  );
}
