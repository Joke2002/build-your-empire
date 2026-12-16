import { Suspense, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { ContactShadows, useGLTF } from "@react-three/drei";
import * as THREE from "three";

function Spinning({ url, speed = 0.6, scale = 1, y = 0 }: { url: string; speed?: number; scale?: number; y?: number }) {
  const { scene } = useGLTF(url);
  const ref = useRef<THREE.Group>(null);
  useFrame((_, dt) => { if (ref.current) ref.current.rotation.y += dt * speed; });
  return <group ref={ref} position-y={y} scale={scale}><primitive object={scene.clone()} /></group>;
}

/** Interactive 3D preview of a GLB (avatars and starter houses during onboarding). */
export function ModelViewer({ url, camera = [0, 1.2, 3.2], target = 0.9, scale = 1, className }: { url: string; camera?: [number, number, number]; target?: number; scale?: number; className?: string }) {
  return (
    <div className={className}>
      <Canvas dpr={[1, 2]} camera={{ position: camera, fov: 35 }} onCreated={({ camera: c }) => c.lookAt(0, target, 0)}>
        <hemisphereLight args={["#ffffff", "#4a5a7a", 1.1]} />
          <directionalLight position={[3, 5, 4]} intensity={1.8} />
          <Suspense fallback={null}>
            <Spinning url={url} scale={scale} />
          </Suspense>
          <ContactShadows position={[0, 0, 0]} opacity={0.45} scale={6} blur={2.2} far={2} />
        </Canvas>
    </div>
  );
}
