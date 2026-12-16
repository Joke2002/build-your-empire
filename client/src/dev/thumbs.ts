// DEV-ONLY: renders thumbnails of every GLB (used by scripts/render-thumbnails.py).
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

export async function renderThumbnails(items: { name: string; url: string; kind: "building" | "avatar" }[]) {
  const size = 256;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
  renderer.setSize(size, size);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const loader = new GLTFLoader();
  const out: Record<string, string> = {};
  for (const it of items) {
    const gltf = await loader.loadAsync(it.url);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight("#ffffff", "#5a6a8a", 1.4));
    const sun = new THREE.DirectionalLight("#fff4e0", 2.2); sun.position.set(4, 8, 6); scene.add(sun);
    scene.add(gltf.scene);
    const box = new THREE.Box3().setFromObject(gltf.scene);
    const c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
    const cam = new THREE.PerspectiveCamera(it.kind === "avatar" ? 26 : 30, 1, 0.1, 200);
    if (it.kind === "avatar") {
      // head-and-shoulders portrait
      cam.position.set(0.3, 1.36, 2.05); cam.lookAt(0, 1.3, 0);
    } else {
      const r = Math.max(s.x, s.y, s.z);
      cam.position.copy(c).add(new THREE.Vector3(1, 0.85, 1.15).normalize().multiplyScalar(r * 2.05));
      cam.lookAt(c.x, c.y * 0.8, c.z);
    }
    renderer.setClearColor(0x000000, 0);
    renderer.render(scene, cam);
    out[it.name] = renderer.domElement.toDataURL("image/png");
  }
  renderer.dispose();
  return out;
}
