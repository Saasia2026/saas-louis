import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { film } from "./record";
import {
  applyCam,
  applyPlace,
  applyPose,
  buildItem,
  buildStage,
  readPlace,
  type Blocking,
  type CamPlace,
  type Item,
  type Place,
  type Ratio,
} from "./scene";

// Le viewport de la maquette : rendu three.js, sélection au clic, poignées de
// déplacement, caméra du plan et aperçu. L'interface React lui passe la
// maquette ; il lui renvoie ce que l'utilisateur a bougé.

export type Phase = "a" | "b";
export type View = "free" | "shot";
export type Mode = "translate" | "rotate" | "scale";

type Callbacks = {
  onSelect: (id: string | null) => void;
  onMoved: (id: string, place: Place) => void;
  onCamera: (place: CamPlace) => void;
};

const RATIO_ASPECT: Record<Ratio, number> = { "16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1 };
// Marche ou course figée en pleine foulée, pour qu'on la voie à l'arrêt.
const STRIDE = 0.26;

export class BlockingEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private freeCam = new THREE.PerspectiveCamera(50, 1, 0.05, 300);
  private shotCam = new THREE.PerspectiveCamera(45, 16 / 9, 0.05, 300);
  private freeOrbit: OrbitControls;
  private shotOrbit: OrbitControls;
  private transform: TransformControls;
  // Petite copie de la caméra du plan, pour dessiner son cadre sans lignes
  // qui partent à l’infini.
  private camProxy = new THREE.PerspectiveCamera(45, 16 / 9, 0.05, 0.9);
  private camHelper: THREE.CameraHelper;
  private grid: THREE.Object3D;
  private paths = new THREE.Group();
  private pathMaterial = new THREE.LineBasicMaterial({ color: 0xf43f5e });
  private objects = new Map<string, THREE.Object3D>();
  private observer: ResizeObserver;
  private blocking: Blocking | null = null;
  private phase: Phase = "a";
  private view: View = "free";
  private selected: string | null = null;
  private playing: { start: number; onEnd: () => void } | null = null;
  private busy = false;
  private down: { x: number; y: number; onGizmo: boolean } | null = null;

  constructor(
    private mount: HTMLElement,
    private callbacks: Callbacks,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const canvas = this.renderer.domElement;
    canvas.style.display = "block";
    canvas.style.touchAction = "none";
    mount.appendChild(canvas);

    const { grid } = buildStage(this.scene);
    this.grid = grid;
    this.scene.add(this.paths);

    this.freeCam.position.set(7, 5, 9);
    this.freeOrbit = new OrbitControls(this.freeCam, canvas);
    this.freeOrbit.target.set(0, 1, 0);
    this.freeOrbit.enableDamping = true;
    this.freeOrbit.maxPolarAngle = Math.PI / 2 - 0.02;
    this.freeOrbit.update();

    // Sans inertie : le cadre enregistré est exactement celui qu’on voit.
    this.shotOrbit = new OrbitControls(this.shotCam, canvas);
    this.shotOrbit.enabled = false;
    this.shotOrbit.addEventListener("end", () => {
      this.callbacks.onCamera({
        pos: round(this.shotCam.position),
        target: round(this.shotOrbit.target),
      });
    });

    this.camHelper = new THREE.CameraHelper(this.camProxy);
    this.scene.add(this.camHelper);

    this.transform = new TransformControls(this.freeCam, canvas);
    this.transform.setSize(0.9);
    this.transform.addEventListener("dragging-changed", (e) => {
      this.activeOrbit().enabled = !e.value;
    });
    this.transform.addEventListener("mouseUp", () => {
      const obj = this.transform.object;
      const id = obj?.userData.id as string | undefined;
      if (obj && id) this.callbacks.onMoved(id, readPlace(obj));
    });
    this.scene.add(this.transform.getHelper());

    canvas.addEventListener("pointerdown", this.onDown);
    canvas.addEventListener("pointerup", this.onUp);

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(mount);
    this.resize();
    this.renderer.setAnimationLoop(this.tick);
  }

  dispose() {
    this.renderer.setAnimationLoop(null);
    this.observer.disconnect();
    const canvas = this.renderer.domElement;
    canvas.removeEventListener("pointerdown", this.onDown);
    canvas.removeEventListener("pointerup", this.onUp);
    this.transform.detach();
    this.transform.dispose();
    this.freeOrbit.dispose();
    this.shotOrbit.dispose();
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.renderer.dispose();
    canvas.remove();
  }

  private activeOrbit() {
    return this.view === "shot" ? this.shotOrbit : this.freeOrbit;
  }

  private resize() {
    const w = Math.max(1, this.mount.clientWidth);
    const h = Math.max(1, this.mount.clientHeight);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.freeCam.aspect = w / h;
    this.freeCam.updateProjectionMatrix();
  }

  // Maquette à jour : formes créées, retirées ou refaites, puis posées à
  // leur place du début ou de la fin.
  set(blocking: Blocking, phase: Phase) {
    this.blocking = blocking;
    this.phase = phase;
    this.shotCam.aspect = RATIO_ASPECT[blocking.ratio];
    this.shotCam.updateProjectionMatrix();
    const ids = new Set(blocking.items.map((i) => i.id));
    for (const [id, obj] of this.objects) {
      if (!ids.has(id)) {
        if (this.transform.object === obj) this.transform.detach();
        this.scene.remove(obj);
        this.objects.delete(id);
      }
    }
    for (const item of blocking.items) {
      let obj = this.objects.get(item.id);
      if (obj && obj.userData.key !== `${item.kind}|${item.color}`) {
        if (this.transform.object === obj) this.transform.detach();
        this.scene.remove(obj);
        obj = undefined;
      }
      if (!obj) {
        obj = buildItem(item);
        this.scene.add(obj);
        this.objects.set(item.id, obj);
      }
      if (!this.playing) this.placeStill(obj, item);
    }
    if (!this.playing) this.placeCamera();
    this.drawPaths();
    this.attach();
  }

  private placeStill(obj: THREE.Object3D, item: Item) {
    applyPlace(obj, item, this.phase === "b" ? 1 : 0);
    if (item.kind === "person") applyPose(obj, item.pose, item.pose === "walk" || item.pose === "run" ? STRIDE : 0);
  }

  private placeCamera() {
    if (!this.blocking) return;
    applyCam(this.shotCam, this.blocking.cam, this.phase === "b" ? 1 : 0, this.shotOrbit.target);
    this.shotCam.updateMatrixWorld();
  }

  // Trajets des formes (et de la caméra) qui bougent entre début et fin.
  private drawPaths() {
    for (const child of [...this.paths.children]) {
      this.paths.remove(child);
      if (child instanceof THREE.Line) child.geometry.dispose();
    }
    if (!this.blocking) return;
    const add = (from: THREE.Vector3, to: THREE.Vector3) => {
      if (from.distanceTo(to) < 0.01) return;
      this.paths.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([from, to]), this.pathMaterial));
    };
    for (const item of this.blocking.items) {
      if (!item.b) continue;
      add(new THREE.Vector3(...item.a.p).setY(item.a.p[1] + 0.03), new THREE.Vector3(...item.b.p).setY(item.b.p[1] + 0.03));
    }
    const cam = this.blocking.cam;
    if (cam.b) add(new THREE.Vector3(...cam.a.pos), new THREE.Vector3(...cam.b.pos));
  }

  select(id: string | null) {
    this.selected = id;
    this.attach();
  }

  private attach() {
    const obj = this.selected ? this.objects.get(this.selected) : undefined;
    if (obj && !this.playing) {
      if (this.transform.object !== obj) this.transform.attach(obj);
    } else if (this.transform.object) {
      this.transform.detach();
    }
  }

  setMode(mode: Mode) {
    this.transform.setMode(mode);
    // Les formes restent posées : on ne fait tourner que sur l'axe vertical.
    this.transform.showX = mode !== "rotate";
    this.transform.showZ = mode !== "rotate";
  }

  setView(view: View) {
    this.view = view;
    this.freeOrbit.enabled = view === "free";
    this.shotOrbit.enabled = view === "shot";
    this.transform.camera = view === "shot" ? this.shotCam : this.freeCam;
    this.camHelper.visible = view === "free";
    this.placeCamera();
  }

  play(onEnd: () => void) {
    if (!this.blocking || this.busy) return;
    this.playing = { start: performance.now(), onEnd };
    this.attach();
  }

  stop() {
    if (!this.playing) return;
    const done = this.playing.onEnd;
    this.playing = null;
    if (this.blocking) this.set(this.blocking, this.phase);
    done();
  }

  // Toutes les formes et la caméra à l'instant t (0 à 1).
  private frame = (t: number) => {
    if (!this.blocking) return;
    const seconds = this.blocking.seconds;
    for (const item of this.blocking.items) {
      const obj = this.objects.get(item.id);
      if (!obj) continue;
      applyPlace(obj, item, t);
      if (item.kind === "person") applyPose(obj, item.pose, t * seconds);
    }
    applyCam(this.shotCam, this.blocking.cam, t);
    this.shotCam.updateMatrixWorld();
  };

  async film(onProgress: (share: number) => void) {
    const blocking = this.blocking;
    if (!blocking || this.busy) throw new Error("busy");
    this.stop();
    this.busy = true;
    const helpers = [this.grid, this.camHelper, this.paths, this.transform.getHelper()];
    const shown = helpers.map((h) => h.visible);
    helpers.forEach((h) => (h.visible = false));
    try {
      return await film({
        scene: this.scene,
        camera: this.shotCam,
        ratio: blocking.ratio,
        seconds: blocking.seconds,
        frame: this.frame,
        onProgress,
      });
    } finally {
      helpers.forEach((h, i) => (h.visible = shown[i]));
      this.busy = false;
      this.set(blocking, this.phase);
    }
  }

  private tick = () => {
    if (this.busy) return;
    if (this.playing && this.blocking) {
      const t = (performance.now() - this.playing.start) / 1000 / this.blocking.seconds;
      this.frame(Math.min(1, t));
      if (t >= 1) this.stop();
    } else {
      this.activeOrbit().update();
    }
    this.camProxy.position.copy(this.shotCam.position);
    this.camProxy.quaternion.copy(this.shotCam.quaternion);
    if (this.camProxy.aspect !== this.shotCam.aspect) {
      this.camProxy.aspect = this.shotCam.aspect;
      this.camProxy.updateProjectionMatrix();
    }
    this.camProxy.updateMatrixWorld();
    this.camHelper.update();
    this.renderer.render(this.scene, this.view === "shot" || this.playing ? this.shotCam : this.freeCam);
  };

  // Un clic (sans glisser) choisit la forme touchée, ou rien.
  private onDown = (e: PointerEvent) => {
    this.down = { x: e.clientX, y: e.clientY, onGizmo: this.transform.axis !== null };
  };

  private onUp = (e: PointerEvent) => {
    const down = this.down;
    this.down = null;
    if (!down || down.onGizmo || this.playing) return;
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const pointer = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(pointer, this.view === "shot" ? this.shotCam : this.freeCam);
    const hit = ray.intersectObjects([...this.objects.values()], true)[0];
    let o: THREE.Object3D | null = hit?.object ?? null;
    while (o && !o.userData.id) o = o.parent;
    this.callbacks.onSelect((o?.userData.id as string | undefined) ?? null);
  };
}

function round(v: THREE.Vector3): [number, number, number] {
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return [r(v.x), r(v.y), r(v.z)];
}
