import { BufferTarget, canEncodeVideo, CanvasSource, Mp4OutputFormat, Output } from "mediabunny";
import * as THREE from "three";
import { FPS, SIZES, type Ratio } from "./scene";

// Filme la maquette image par image (24 i/s, sans dépendre de la vitesse de
// l'ordinateur) et rend un MP4 H.264, le seul format que le fournisseur
// accepte.

export async function canFilm(ratio: Ratio) {
  if (typeof VideoEncoder === "undefined") return false;
  const [width, height] = SIZES[ratio];
  return canEncodeVideo("avc", { width, height }).catch(() => false);
}

export async function film({
  scene,
  camera,
  ratio,
  seconds,
  frame,
  onProgress,
}: {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  ratio: Ratio;
  seconds: number;
  // Met la scène et la caméra à l'instant t (0 à 1).
  frame: (t: number) => void;
  onProgress: (share: number) => void;
}): Promise<File> {
  const [width, height] = SIZES[ratio];
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const cam = camera.clone();
  cam.aspect = width / height;
  cam.layers.set(0);
  cam.updateProjectionMatrix();

  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
  const source = new CanvasSource(canvas, { codec: "avc", bitrate: 6_000_000, keyFrameInterval: 2 });
  output.addVideoTrack(source, { frameRate: FPS });
  try {
    await output.start();
    const count = Math.round(seconds * FPS);
    for (let i = 0; i < count; i++) {
      frame(count > 1 ? i / (count - 1) : 0);
      cam.position.copy(camera.position);
      cam.quaternion.copy(camera.quaternion);
      renderer.render(scene, cam);
      await source.add(i / FPS, 1 / FPS);
      onProgress((i + 1) / count);
    }
    await output.finalize();
    const buffer = output.target.buffer;
    if (!buffer) throw new Error("empty");
    return new File([buffer], "maquette.mp4", { type: "video/mp4" });
  } catch (e) {
    if (output.state === "started") await output.cancel().catch(() => {});
    throw e;
  } finally {
    renderer.dispose();
  }
}
