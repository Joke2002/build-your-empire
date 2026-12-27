import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { MapControls, MeshReflectorMaterial, useGLTF } from "@react-three/drei";
import * as THREE from "three";
import type { MapControls as MapControlsImpl } from "three-stdlib";
import { CHUNK_SIZE, GRID_SIZE, ROAD_IDS, TILE, buildingRect, footprintFor, validatePlacement, type BuildingDefinitionDTO, type CityDTO, type TerritoryDTO } from "@empire/shared";
import { Buildings, GhostModel } from "./Buildings";
import { HALF, anchorFromPointer, fbm, terrainHeight, tileFromWorld } from "./grid";
import { Roads } from "./Roads";
import { Pedestrians, Traffic, TrafficLights, useNetwork } from "./Traffic";
import { Atmosphere } from "./Atmosphere";
import { Life } from "./Life";
import { PostFX } from "./PostFX";
import { weather } from "./weather";
import { soundSources, updateSound } from "../audio/sound";
import type { DayNight, Season } from "../store/catalog";

export type CityMode =
  | { kind: "view" }
  | { kind: "place"; defId: string; rotation: number }
  | { kind: "road" }
  | { kind: "move"; buildingId: string; rotation: number };

export interface CitySceneProps {
  city: CityDTO;
  defs: Map<string, BuildingDefinitionDTO>;
  quality: "low" | "high";
  mode?: CityMode;
  readOnly?: boolean;
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
  onPlace?: (x: number, z: number, rotation: number) => void;
  onMove?: (id: string, x: number, z: number, rotation: number) => void;
  onRoads?: (tiles: { x: number; z: number }[]) => void;
  onTerritory?: (t: TerritoryDTO) => void;
  labels?: { unlockFor: (cost: number) => string };
  /** Filled by the scene: places/moves at the current preview position (used by the ✓ button on phones). */
  confirmRef?: React.MutableRefObject<(() => void) | null>;
  /** Reports whether a preview position exists and is valid (null = no preview yet). */
  onCandidate?: (c: { valid: boolean } | null) => void;
  dayNight?: DayNight;
  season?: Season;
  weather?: "auto" | "clear";
  /** Active city event kind: a storm brings rain, a power outage switches the lights off. */
  cityEvent?: string | null;
  /** The group project model shown north of the city (shared by the whole group). */
  landmark?: string | null;
}

const SIZE = GRID_SIZE * TILE;

function CameraBounds({ controls }: { controls: React.RefObject<MapControlsImpl | null> }) {
  useEffect(() => {
    const c = controls.current;
    if (!c) return;
    const clamp = () => {
      const t = c.target;
      const lim = HALF + 6;
      const cx = THREE.MathUtils.clamp(t.x, -lim, lim), cz = THREE.MathUtils.clamp(t.z, -lim, lim);
      if (cx !== t.x || cz !== t.z) {
        const dx = cx - t.x, dz = cz - t.z;
        t.set(cx, 0, cz);
        c.object.position.x += dx; c.object.position.z += dz;
      }
    };
    c.addEventListener("change", clamp);
    return () => c.removeEventListener("change", clamp);
  }, [controls]);
  return null;
}

/** Ripple texture used to distort the river's reflection. */
const waterRipples = (() => {
  if (typeof document === "undefined") return null;
  const n = 128, c = document.createElement("canvas"); c.width = c.height = n;
  const g = c.getContext("2d")!, img = g.createImageData(n, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const v = 0.5 + 0.25 * Math.sin((x / n) * Math.PI * 8 + Math.sin((y / n) * Math.PI * 4) * 2) + 0.25 * Math.sin((y / n) * Math.PI * 12 + (x / n) * 6);
    const i = (y * n + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = v * 255; img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(40, 1);
  return t;
})();

/** Ground, surrounding landscape and territory chunks (locked ones are greyed with a price tag). */
function Terrain({ territories, onTerritory, readOnly, unlockLabel, high }: { territories: TerritoryDTO[]; onTerritory?: (t: TerritoryDTO) => void; readOnly?: boolean; unlockLabel?: (c: number) => string; high: boolean }) {
  const csize = CHUNK_SIZE * TILE;
  // rolling ground from procedural noise, with grass / dry grass / earth colours
  const groundGeo = useMemo(() => {
    const seg = high ? 200 : 110;
    const g = new THREE.PlaneGeometry(600, 600, seg, seg).rotateX(-Math.PI / 2);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const col = new Float32Array(pos.count * 3), c = new THREE.Color();
    const lush = new THREE.Color("#4f8a3a"), dry = new THREE.Color("#8fa250"), earth = new THREE.Color("#8a6b45"), sand = new THREE.Color("#d9c89a");
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i), y = terrainHeight(x, z);
      pos.setY(i, y);
      const n = fbm(x * 0.05 + 3, z * 0.05 - 9, 4), n2 = fbm(x * 0.4, z * 0.4, 2);
      c.copy(lush).lerp(dry, Math.min(1, Math.max(0, (n - 0.35) * 1.8 + y * 0.04)));
      c.lerp(earth, Math.max(0, (n2 - 0.72) * 2.2) + Math.max(0, y - 6) * 0.06);
      const r = Math.abs(z - (HALF + 18));
      if (r < 10) c.lerp(sand, Math.min(1, (10 - r) / 3));
      c.multiplyScalar(0.92 + n2 * 0.16);
      col.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
  }, [high]);
  const trees = useMemo(() => {
    const pts: [number, number, number][] = [];
    let s = 7;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    while (pts.length < 260) {
      const x = (r() - 0.5) * 260, z = (r() - 0.5) * 260;
      if (Math.abs(x) < HALF + 3 && Math.abs(z) < HALF + 3) continue;
      if (z > HALF + 10 && z < HALF + 26) continue; // river
      if (Math.abs(z - (HALF + 18)) < 9) continue;
      pts.push([x, z, 0.7 + r() * 0.8]);
    }
    return pts;
  }, []);
  const trunkRef = useRef<THREE.InstancedMesh>(null);
  const leafRef = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const m = new THREE.Matrix4();
    trees.forEach(([x, z, s], i) => {
      const y = terrainHeight(x, z);
      m.compose(new THREE.Vector3(x, y + 0.5 * s, z), new THREE.Quaternion(), new THREE.Vector3(s, s, s)); trunkRef.current?.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(x, y + 1.7 * s, z), new THREE.Quaternion(), new THREE.Vector3(s, s * 1.2, s)); leafRef.current?.setMatrixAt(i, m);
    });
    if (trunkRef.current) trunkRef.current.instanceMatrix.needsUpdate = true;
    if (leafRef.current) leafRef.current.instanceMatrix.needsUpdate = true;
  }, [trees]);

  return (
    <group>
      <mesh geometry={groundGeo} position={[0, -0.05, 0]} receiveShadow>
        <meshStandardMaterial name="grass" color="#ffffff" vertexColors roughness={0.95} />
      </mesh>
      {/* river south of the city: a mirror that reflects the banks, trees and sky */}
      <mesh rotation-x={-Math.PI / 2} position={[0, -0.04, HALF + 18]}>
        <planeGeometry args={[600, 14]} />
        {high ? (
          <MeshReflectorMaterial resolution={512} mirror={0.75} mixBlur={2.5} mixStrength={2.2} blur={[300, 80]} depthScale={0.4} minDepthThreshold={0.6} maxDepthThreshold={1.2}
            color="#2a6f9e" metalness={0.35} roughness={0.25} distortion={0.35} distortionMap={waterRipples ?? undefined} />
        ) : <meshStandardMaterial color="#3d8fc6" roughness={0.1} metalness={0.3} />}
      </mesh>
      <instancedMesh ref={trunkRef} args={[undefined, undefined, trees.length]} castShadow>
        <cylinderGeometry args={[0.12, 0.18, 1, 6]} />
        <meshStandardMaterial color="#6b4a32" />
      </instancedMesh>
      <instancedMesh ref={leafRef} args={[undefined, undefined, trees.length]} castShadow>
        <coneGeometry args={[0.9, 2.2, 7]} />
        <meshStandardMaterial name="leaf" color="#3f7a35" flatShading />
      </instancedMesh>
      {territories.map((t) => {
        const cx = t.cx * csize - HALF + csize / 2, cz = t.cz * csize - HALF + csize / 2;
        return (
          <group key={t.id}>
            <mesh rotation-x={-Math.PI / 2} position={[cx, 0.005, cz]} receiveShadow
              onClick={(e) => { if (!t.unlocked && onTerritory && !readOnly) { e.stopPropagation(); onTerritory(t); } }}>
              <planeGeometry args={[csize - 0.15, csize - 0.15]} />
              <meshStandardMaterial name={t.unlocked ? "grass" : "lockedGround"} color={t.unlocked ? "#7fb35a" : "#7d8a72"} roughness={1} />
            </mesh>
            {!t.unlocked && <PriceTag position={[cx, 2.2, cz]} text={`🔒 ${unlockLabel ? unlockLabel(t.cost) : t.cost}`} onClick={() => !readOnly && onTerritory?.(t)} />}
          </group>
        );
      })}
      {/* city border kerb */}
      <mesh position={[0, 0.03, 0]} rotation-x={-Math.PI / 2}>
        <ringGeometry args={[HALF * Math.SQRT2, HALF * Math.SQRT2 + 0.6, 4, 1, Math.PI / 4]} />
        <meshStandardMaterial color="#cfc8b8" />
      </mesh>
    </group>
  );
}

/** Price tag rendered as a canvas-texture sprite (no DOM overlay, scales with the scene). */
function PriceTag({ position, text, onClick }: { position: [number, number, number]; text: string; onClick: () => void }) {
  const tex = useMemo(() => {
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d")!;
    const font = "600 44px Inter, system-ui, sans-serif";
    ctx.font = font;
    const w = Math.ceil(ctx.measureText(text).width) + 64;
    c.width = w; c.height = 88;
    ctx.font = font;
    ctx.fillStyle = "rgba(11,21,48,0.88)";
    ctx.beginPath(); ctx.roundRect(2, 2, w - 4, 84, 42); ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.22)"; ctx.lineWidth = 3; ctx.stroke();
    ctx.fillStyle = "#fde68a"; ctx.textBaseline = "middle"; ctx.fillText(text, 32, 46);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return { t, aspect: w / 88 };
  }, [text]);
  return (
    <sprite position={position} scale={[1.25 * tex.aspect, 1.25, 1]} onClick={(e) => { e.stopPropagation(); onClick(); }}>
      <spriteMaterial map={tex.t} transparent depthWrite={false} />
    </sprite>
  );
}

function GridOverlay({ territories }: { territories: TerritoryDTO[] }) {
  const geo = useMemo(() => {
    const pts: number[] = [];
    for (const t of territories.filter((x) => x.unlocked)) {
      const x0 = t.cx * CHUNK_SIZE * TILE - HALF, z0 = t.cz * CHUNK_SIZE * TILE - HALF, len = CHUNK_SIZE * TILE;
      for (let i = 0; i <= CHUNK_SIZE; i++) {
        pts.push(x0 + i * TILE, 0.07, z0, x0 + i * TILE, 0.07, z0 + len);
        pts.push(x0, 0.07, z0 + i * TILE, x0 + len, 0.07, z0 + i * TILE);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, [territories]);
  return <lineSegments geometry={geo}><lineBasicMaterial color="#ffffff" transparent opacity={0.22} /></lineSegments>;
}

function Interaction(props: CitySceneProps & { controls: React.RefObject<MapControlsImpl | null> }) {
  const { city, defs, mode = { kind: "view" }, onPlace, onMove, onRoads, onSelect, controls, readOnly } = props;
  const [hover, setHover] = useState<THREE.Vector3 | null>(null);
  const [painting, setPainting] = useState<{ x: number; z: number }[] | null>(null);
  const down = useRef<{ x: number; y: number } | null>(null);
  const { gl } = useThree();

  const unlocked = useMemo(() => city.territories.filter((t) => t.unlocked).map((t) => ({ cx: t.cx, cz: t.cz })), [city.territories]);
  const others = useMemo(() => city.buildings.map((b) => {
    const d = defs.get(b.definitionId);
    return { id: b.id, rect: d ? buildingRect(b, d) : { x: b.x, z: b.z, w: 1, d: 1 } };
  }), [city.buildings, defs]);

  const activeDef = mode.kind === "place" ? defs.get(mode.defId) : mode.kind === "move" ? defs.get(city.buildings.find((b) => b.id === mode.buildingId)?.definitionId ?? "") : undefined;
  const rotation = mode.kind === "place" || mode.kind === "move" ? mode.rotation : 0;
  const anchor = hover && activeDef ? (() => { const [w, d] = footprintFor(activeDef.footprintW, activeDef.footprintD, rotation); return anchorFromPointer(hover, w, d); })() : null;
  const valid = anchor && activeDef ? validatePlacement(buildingRect({ ...anchor, rotation }, activeDef), others, unlocked, mode.kind === "move" ? mode.buildingId : undefined) === null : false;

  useEffect(() => { gl.domElement.style.cursor = mode.kind === "view" ? "" : "crosshair"; }, [mode.kind, gl]);

  const roadValid = (t: { x: number; z: number }) => validatePlacement({ x: t.x, z: t.z, w: 1, d: 1 }, others, unlocked) === null;

  const anchorAt = (p: THREE.Vector3) => {
    if (!activeDef) return null;
    const [w, d] = footprintFor(activeDef.footprintW, activeDef.footprintD, rotation);
    return anchorFromPointer(p, w, d);
  };
  const validAt = (a: { x: number; z: number } | null) =>
    !!a && !!activeDef && validatePlacement(buildingRect({ ...a, rotation }, activeDef), others, unlocked, mode.kind === "move" ? mode.buildingId : undefined) === null;
  const commit = (a: { x: number; z: number } | null) => {
    if (!a || !validAt(a)) return false;
    if (mode.kind === "place") onPlace?.(a.x, a.z, rotation);
    else if (mode.kind === "move") onMove?.(mode.buildingId, a.x, a.z, rotation);
    return true;
  };

  // Phones have no hover: expose "place at the preview" for the ✓ button and report the preview state.
  const { confirmRef, onCandidate } = props;
  useEffect(() => {
    if (confirmRef) confirmRef.current = () => { commit(anchor); };
  });
  useEffect(() => { onCandidate?.(anchor ? { valid } : null); }, [anchor?.x, anchor?.z, valid, onCandidate]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setHover(null); }, [mode.kind, (mode as { defId?: string }).defId, (mode as { buildingId?: string }).buildingId]); // eslint-disable-line react-hooks/exhaustive-deps

  const onDown = (e: ThreeEvent<PointerEvent>) => {
    down.current = { x: e.clientX, y: e.clientY };
    if (mode.kind === "road" && !readOnly && (e.pointerType === "touch" || e.button === 0)) {
      if (controls.current) controls.current.enabled = false;
      const t = tileFromWorld(e.point);
      setPainting(roadValid(t) ? [t] : []);
    }
  };
  const onMoveEvt = (e: ThreeEvent<PointerEvent>) => {
    if (e.pointerType !== "touch" || painting) setHover(e.point.clone());
    if (painting) {
      const t = tileFromWorld(e.point);
      if (!painting.some((p) => p.x === t.x && p.z === t.z) && roadValid(t)) setPainting([...painting, t]);
    }
  };
  const onUp = (e: ThreeEvent<PointerEvent>) => {
    const moved = down.current ? Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) : 0;
    down.current = null;
    if (painting) {
      if (controls.current) controls.current.enabled = true;
      if (painting.length) onRoads?.(painting);
      setPainting(null);
      return;
    }
    if (moved > 8) return; // camera drag, not a tap/click
    if (mode.kind === "place" || mode.kind === "move") {
      const here = anchorAt(e.point);
      if (e.pointerType === "touch") {
        // Touch: first tap shows the preview there; tapping the same spot again (or ✓) confirms.
        const prev = hover ? anchorAt(hover) : null;
        if (prev && here && prev.x === here.x && prev.z === here.z) commit(here);
        else setHover(e.point.clone());
      } else {
        setHover(e.point.clone());
        commit(here);
      }
    } else if (mode.kind === "view") onSelect?.(null);
  };

  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.01, 0]} onPointerDown={onDown} onPointerMove={onMoveEvt} onPointerUp={onUp} onPointerLeave={(e) => { if (e.pointerType !== "touch") setHover(null); }}>
        <planeGeometry args={[SIZE + 40, SIZE + 40]} />
        <meshBasicMaterial visible={false} />
      </mesh>
      {mode.kind !== "view" && <GridOverlay territories={city.territories} />}
      {activeDef && anchor && (
        <Suspense fallback={null}>
          <GhostModel def={activeDef} x={anchor.x} z={anchor.z} rotation={rotation} valid={valid} />
        </Suspense>
      )}
      {mode.kind === "road" && hover && !painting && (() => { const t = tileFromWorld(hover); return (
        <mesh position={[(t.x + 0.5) * TILE - HALF, 0.09, (t.z + 0.5) * TILE - HALF]} rotation-x={-Math.PI / 2}>
          <planeGeometry args={[TILE, TILE]} /><meshBasicMaterial color={roadValid(t) ? "#34d399" : "#f43f5e"} transparent opacity={0.5} />
        </mesh>); })()}
      {painting && painting.length > 0 && <Roads tiles={painting} />}
    </group>
  );
}

function SelectedRoad({ city, selectedId }: { city: CityDTO; selectedId?: string | null }) {
  const r = city.buildings.find((b) => b.id === selectedId && b.definitionId === "road");
  if (!r) return null;
  return (
    <mesh position={[(r.x + 0.5) * TILE - HALF, 0.1, (r.z + 0.5) * TILE - HALF]} rotation-x={-Math.PI / 2}>
      <planeGeometry args={[TILE, TILE]} />
      <meshBasicMaterial color="#5b8def" transparent opacity={0.55} depthWrite={false} />
    </mesh>
  );
}

export function CityScene(props: CitySceneProps) {
  const { city, defs, quality, selectedId, onSelect, mode = { kind: "view" } } = props;
  const controls = useRef<MapControlsImpl | null>(null);
  const roadTiles = useMemo(() => city.buildings.filter((b) => ROAD_IDS.includes(b.definitionId)).map((b) => ({ x: b.x, z: b.z })), [city.buildings]);
  const high = quality === "high";
  const hiddenId = mode.kind === "move" ? mode.buildingId : null;
  const net = useNetwork(roadTiles);
  // service vehicles appear when the city has the building they come from
  const specials = useMemo(() => {
    const has = (...ids: string[]) => city.buildings.some((b) => ids.includes(b.definitionId));
    const out: string[] = [];
    if (has("fire_station")) out.push("fire_truck");
    if (has("hospital", "clinic")) out.push("ambulance");
    if (has("police_station")) out.push("police");
    if (has("elementary_school", "high_school")) out.push("school_bus");
    if (roadTiles.length >= 6) out.push("sweeper");
    return out;
  }, [city.buildings, roadTiles.length]);

  return (
    <Canvas
      shadows={high ? "soft" : false}
      flat={high}
      dpr={high ? [1, 2] : [0.75, 1.25]}
      gl={{ antialias: high, powerPreference: "high-performance", preserveDrawingBuffer: false }}
      camera={{ position: [16, 26, 30], fov: 42, near: 0.5, far: 900 }}
      frameloop="always"
      onPointerMissed={() => mode.kind === "view" && onSelect?.(null)}
      // low quality: a cheap colour grade done by the browser compositor instead of post-processing
      style={{ touchAction: "none", filter: high ? undefined : "saturate(1.12) contrast(1.05)" }}
    >
      <Atmosphere high={high} dayNight={props.dayNight ?? "auto"} season={props.season ?? "summer"} weatherMode={props.weather ?? "auto"} storm={props.cityEvent === "STORM"} outage={props.cityEvent === "POWER_OUTAGE"} />
      <Suspense fallback={null}><Life city={city} defs={defs} high={high} landmark={props.landmark} season={props.season ?? "summer"} /></Suspense>
      <MapControls
        ref={controls}
        makeDefault
        target={[0, 0, -1]}
        enableDamping
        dampingFactor={0.12}
        minDistance={10}
        maxDistance={130}
        minPolarAngle={0.3}
        maxPolarAngle={1.25}
        screenSpacePanning={false}
      />
      <CameraBounds controls={controls} />
      <DevCamera controls={controls} />
      <Terrain territories={city.territories} onTerritory={props.onTerritory} readOnly={props.readOnly} unlockLabel={props.labels?.unlockFor} high={high} />
      <Roads tiles={roadTiles} onTileClick={mode.kind === "view" ? (t) => {
        const r = city.buildings.find((b) => b.x === t.x && b.z === t.z && ROAD_IDS.includes(b.definitionId));
        if (r) onSelect?.(r.id);
      } : undefined} />
      <SelectedRoad city={city} selectedId={selectedId} />
      <Buildings buildings={city.buildings} defs={defs} quality={quality} onSelect={mode.kind === "view" ? (id) => onSelect?.(id) : undefined} selectedId={selectedId} hiddenId={hiddenId} />
      <TrafficLights net={net} />
      <Pedestrians net={net} count={high ? 40 : 16} />
      <Suspense fallback={null}>
        <Traffic net={net} count={high ? 26 : 10} lite={!high} specials={specials} />
      </Suspense>
      {props.landmark && <Suspense fallback={null}><Landmark url={props.landmark} /></Suspense>}
      <Interaction {...props} controls={controls} />
      <SoundDriver />
      {high && <PostFX />}
    </Canvas>
  );
}

/** Debug helper: `?cam=x,z,height` points the camera at a spot (used for screenshots). */
function DevCamera({ controls }: { controls: React.MutableRefObject<MapControlsImpl | null> }) {
  const { camera } = useThree();
  useEffect(() => {
    const go = (x: number, z: number, h = 14) => { if (!controls.current) return; controls.current.target.set(x, 0, z); camera.position.set(x + h * 0.4, h, z + h * 0.8); controls.current.update(); };
    const q = new URLSearchParams(location.search).get("cam");
    if (q) { const [x, z, h] = q.split(",").map(Number); go(x, z, h); }
    if (!import.meta.env.DEV) return;
    (window as unknown as { __bye: unknown }).__bye = { sound: soundSources, go };
  }, [camera, controls]);
  return null;
}

/** Feeds the camera position, rain and daylight to the sound engine. */
function SoundDriver() {
  useFrame(({ camera, clock }) => {
    soundSources.listener.copy(camera.position);
    soundSources.rain = weather.precip;
    soundSources.day = 1 - weather.night;
    soundSources.flash = weather.flash;
    updateSound(clock.elapsedTime);
    // moving sources are pushed again by the scene every frame
    soundSources.sirens.length = 0; soundSources.cars.length = 0; soundSources.music = null;
  });
  return null;
}

/** The group's shared monument, north of the city across a small plaza. */
function Landmark({ url }: { url: string }) {
  const { scene } = useGLTF(url);
  const obj = useMemo(() => scene.clone(true), [scene]);
  return <primitive object={obj} position={[0, 0, -HALF - 9]} scale={1.15} />;
}
