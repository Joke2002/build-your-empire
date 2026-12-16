import { Component, Suspense, useLayoutEffect, useMemo, useRef, type ReactNode } from "react";
import { useGLTF } from "@react-three/drei";
import type { ThreeEvent } from "@react-three/fiber";
import * as THREE from "three";
import type { BuildingDefinitionDTO, PlacedBuilding } from "@empire/shared";
import { footprintFor, TILE } from "@empire/shared";
import { buildingMatrix, footprintCenter } from "./grid";

interface MeshPart { geometry: THREE.BufferGeometry; material: THREE.Material; local: THREE.Matrix4 }

/** Extracts the meshes of a loaded GLB once (geometry + material + local transform). */
function useParts(url: string): MeshPart[] {
  const gltf = useGLTF(url);
  return useMemo(() => {
    const parts: MeshPart[] = [];
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) parts.push({ geometry: m.geometry, material: m.material as THREE.Material, local: m.matrixWorld.clone() });
    });
    return parts;
  }, [gltf]);
}

/**
 * Renders every building of one definition with instanced meshes (one draw call per
 * material of the model, regardless of how many copies the city has).
 */
function InstancedDefinition({ def, items, quality, onSelect, selectedId }: { def: BuildingDefinitionDTO; items: PlacedBuilding[]; quality: "low" | "high"; onSelect?: (id: string) => void; selectedId?: string | null }) {
  const parts = useParts(def.assetPath);
  const refs = useRef<(THREE.InstancedMesh | null)[]>([]);
  useLayoutEffect(() => {
    const tmp = new THREE.Matrix4();
    parts.forEach((p, pi) => {
      const mesh = refs.current[pi];
      if (!mesh) return;
      items.forEach((b, i) => {
        tmp.multiplyMatrices(buildingMatrix(b.x, b.z, b.rotation, def.footprintW, def.footprintD, b.level), p.local);
        mesh.setMatrixAt(i, tmp);
      });
      mesh.count = items.length;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    });
  }, [items, parts, def]);

  const click = (e: ThreeEvent<MouseEvent>) => {
    if (!onSelect || e.instanceId === undefined) return;
    e.stopPropagation();
    onSelect(items[e.instanceId].id);
  };
  return (
    <group>
      {parts.map((p, i) => (
        <instancedMesh
          key={`${i}-${items.length}`}
          ref={(r) => { refs.current[i] = r; }}
          args={[p.geometry, p.material, Math.max(1, items.length)]}
          castShadow={quality === "high"}
          receiveShadow
          onClick={click}
          frustumCulled
        />
      ))}
      {items.some((b) => b.id === selectedId) && <SelectionRing def={def} b={items.find((b) => b.id === selectedId)!} />}
    </group>
  );
}

function SelectionRing({ def, b }: { def: BuildingDefinitionDTO; b: PlacedBuilding }) {
  const [w, d] = footprintFor(def.footprintW, def.footprintD, b.rotation);
  const c = footprintCenter(b.x, b.z, w, d);
  return (
    <mesh position={[c.x, 0.09, c.z]} rotation-x={-Math.PI / 2}>
      <planeGeometry args={[w * TILE + 0.2, d * TILE + 0.2]} />
      <meshBasicMaterial color="#5b8def" transparent opacity={0.35} depthWrite={false} />
    </mesh>
  );
}

/** Shown while a model downloads, and (red, labelled) when an asset fails to load — never passed off as a finished model. */
function FootprintBox({ def, items, failed }: { def: BuildingDefinitionDTO; items: PlacedBuilding[]; failed?: boolean }) {
  return (
    <group>
      {items.map((b) => {
        const [w, d] = footprintFor(def.footprintW, def.footprintD, b.rotation);
        const c = footprintCenter(b.x, b.z, w, d);
        return (
          <mesh key={b.id} position={[c.x, 0.6, c.z]}>
            <boxGeometry args={[w * TILE - 0.4, 1.2, d * TILE - 0.4]} />
            <meshStandardMaterial color={failed ? "#e05a5a" : "#8aa0c8"} transparent opacity={failed ? 0.55 : 0.25} wireframe={!failed} />
          </mesh>
        );
      })}
    </group>
  );
}

class AssetBoundary extends Component<{ fallback: ReactNode; children: ReactNode; url: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.warn(`[assets] failed to load ${this.props.url}`, e); }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

export function Buildings({ buildings, defs, quality, onSelect, selectedId, hiddenId }: {
  buildings: PlacedBuilding[]; defs: Map<string, BuildingDefinitionDTO>; quality: "low" | "high";
  onSelect?: (id: string) => void; selectedId?: string | null; hiddenId?: string | null;
}) {
  const groups = useMemo(() => {
    const g = new Map<string, PlacedBuilding[]>();
    for (const b of buildings) {
      if (b.definitionId === "road" || b.id === hiddenId) continue;
      if (!g.has(b.definitionId)) g.set(b.definitionId, []);
      g.get(b.definitionId)!.push(b);
    }
    return g;
  }, [buildings, hiddenId]);
  return (
    <group>
      {[...groups.entries()].map(([defId, items]) => {
        const def = defs.get(defId);
        if (!def) return null;
        return (
          <AssetBoundary key={defId} url={def.assetPath} fallback={<FootprintBox def={def} items={items} failed />}>
            <Suspense fallback={<FootprintBox def={def} items={items} />}>
              <InstancedDefinition def={def} items={items} quality={quality} onSelect={onSelect} selectedId={selectedId} />
            </Suspense>
          </AssetBoundary>
        );
      })}
    </group>
  );
}

/** Semi-transparent preview of a model at a candidate position. */
export function GhostModel({ def, x, z, rotation, valid }: { def: BuildingDefinitionDTO; x: number; z: number; rotation: number; valid: boolean }) {
  const parts = useParts(def.assetPath);
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color: valid ? "#7dd3a8" : "#f08080", transparent: true, opacity: 0.55, depthWrite: false }), [valid]);
  const m = buildingMatrix(x, z, rotation, def.footprintW, def.footprintD);
  const [w, d] = footprintFor(def.footprintW, def.footprintD, rotation);
  const c = footprintCenter(x, z, w, d);
  return (
    <group>
      <group matrixAutoUpdate={false} matrix={m}>
        {parts.map((p, i) => <mesh key={i} geometry={p.geometry} material={mat} matrixAutoUpdate={false} matrix={p.local} />)}
      </group>
      <mesh position={[c.x, 0.08, c.z]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[w * TILE, d * TILE]} />
        <meshBasicMaterial color={valid ? "#34d399" : "#f43f5e"} transparent opacity={0.45} depthWrite={false} />
      </mesh>
    </group>
  );
}

export function preloadDefinitions(defs: BuildingDefinitionDTO[]) {
  for (const d of defs) useGLTF.preload(d.assetPath);
}
