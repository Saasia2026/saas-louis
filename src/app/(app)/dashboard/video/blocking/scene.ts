import * as THREE from "three";

// Maquette 3D : ce qui est enregistré (formes, attitudes, positions de début
// et de fin, caméra) et sa traduction en objets three.js.

export type Kind = "person" | "box" | "sphere" | "cylinder" | "wall";
export type Pose = "stand" | "walk" | "run" | "armsUp" | "sit";
export type Ratio = "16:9" | "9:16" | "1:1";
export type V3 = [number, number, number];
export type Place = { p: V3; r: V3; s: V3 };
export type Item = { id: string; kind: Kind; color: string; pose: Pose; a: Place; b: Place | null };
export type CamPlace = { pos: V3; target: V3 };
export type Blocking = {
  v: 1;
  items: Item[];
  cam: { a: CamPlace; b: CamPlace | null };
  ratio: Ratio;
  seconds: number;
};

export const KINDS: Kind[] = ["person", "box", "sphere", "cylinder", "wall"];
export const POSES: Pose[] = ["stand", "walk", "run", "armsUp", "sit"];
export const RATIOS: Ratio[] = ["16:9", "9:16", "1:1"];
// Teintes de la maquette : du gris pour le décor, quelques couleurs pour
// désigner une personne ou un objet dans la consigne.
export const COLORS = ["#b9bcc1", "#6f7379", "#d65a5a", "#4f7fd6", "#4fae72", "#e0b341"];
export const FPS = 24;
export const MIN_SECONDS = 3;
export const MAX_SECONDS = 10;

export const SIZES: Record<Ratio, [number, number]> = {
  "16:9": [1280, 720],
  "9:16": [720, 1280],
  "1:1": [960, 960],
};

const STORE = "owarde.blocking.v1";

export function newId() {
  return Math.random().toString(36).slice(2, 10);
}

export function place(p: V3 = [0, 0, 0]): Place {
  return { p, r: [0, 0, 0], s: [1, 1, 1] };
}

export function defaultBlocking(): Blocking {
  return {
    v: 1,
    items: [
      { id: newId(), kind: "person", color: COLORS[3], pose: "stand", a: place([0, 0, 0]), b: null },
      { id: newId(), kind: "box", color: COLORS[0], pose: "stand", a: place([1.6, 0, -1.2]), b: null },
    ],
    cam: { a: { pos: [0, 1.6, 6], target: [0, 1, 0] }, b: null },
    ratio: "16:9",
    seconds: 5,
  };
}

function isV3(v: unknown): v is V3 {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n));
}
function isPlace(v: unknown): v is Place {
  const o = v as Place;
  return Boolean(o) && isV3(o.p) && isV3(o.r) && isV3(o.s);
}
function isCam(v: unknown): v is CamPlace {
  const o = v as CamPlace;
  return Boolean(o) && isV3(o.pos) && isV3(o.target);
}

// Maquette gardée dans le navigateur ; une donnée abîmée repart de zéro.
export function loadBlocking(): Blocking {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) ?? "null") as Blocking | null;
    if (
      raw?.v === 1 &&
      Array.isArray(raw.items) &&
      raw.items.every((i) => KINDS.includes(i.kind) && isPlace(i.a) && (i.b === null || isPlace(i.b))) &&
      isCam(raw.cam?.a) &&
      (raw.cam.b === null || isCam(raw.cam.b)) &&
      RATIOS.includes(raw.ratio)
    ) {
      return {
        ...raw,
        items: raw.items.map((i) => ({ ...i, pose: POSES.includes(i.pose) ? i.pose : "stand" })),
        seconds: Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, Math.round(raw.seconds) || 5)),
      };
    }
  } catch {}
  return defaultBlocking();
}

export function saveBlocking(b: Blocking) {
  try {
    localStorage.setItem(STORE, JSON.stringify(b));
  } catch {}
}

// Mouvement adouci au départ et à l'arrivée.
export function ease(t: number) {
  return 0.5 - Math.cos(Math.PI * Math.min(1, Math.max(0, t))) / 2;
}

const qa = new THREE.Quaternion();
const qb = new THREE.Quaternion();
const ea = new THREE.Euler();

// Place d'une forme à l'instant t (0 = début, 1 = fin).
export function applyPlace(obj: THREE.Object3D, item: Item, t: number) {
  const a = item.a;
  const b = item.b ?? item.a;
  const k = ease(t);
  obj.position.set(
    a.p[0] + (b.p[0] - a.p[0]) * k,
    a.p[1] + (b.p[1] - a.p[1]) * k,
    a.p[2] + (b.p[2] - a.p[2]) * k,
  );
  qa.setFromEuler(ea.set(a.r[0], a.r[1], a.r[2]));
  qb.setFromEuler(ea.set(b.r[0], b.r[1], b.r[2]));
  obj.quaternion.slerpQuaternions(qa, qb, k);
  obj.scale.set(
    a.s[0] + (b.s[0] - a.s[0]) * k,
    a.s[1] + (b.s[1] - a.s[1]) * k,
    a.s[2] + (b.s[2] - a.s[2]) * k,
  );
}

export function readPlace(obj: THREE.Object3D): Place {
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return {
    p: [r(obj.position.x), r(obj.position.y), r(obj.position.z)],
    r: [r(obj.rotation.x), r(obj.rotation.y), r(obj.rotation.z)],
    s: [r(obj.scale.x), r(obj.scale.y), r(obj.scale.z)],
  };
}

export function applyCam(cam: THREE.PerspectiveCamera, shot: Blocking["cam"], t: number, target?: THREE.Vector3) {
  const a = shot.a;
  const b = shot.b ?? shot.a;
  const k = ease(t);
  const lerp = (x: V3, y: V3, i: number) => x[i] + (y[i] - x[i]) * k;
  cam.position.set(lerp(a.pos, b.pos, 0), lerp(a.pos, b.pos, 1), lerp(a.pos, b.pos, 2));
  const look = new THREE.Vector3(lerp(a.target, b.target, 0), lerp(a.target, b.target, 1), lerp(a.target, b.target, 2));
  cam.lookAt(look);
  target?.copy(look);
}

const materials = new Map<string, THREE.MeshStandardMaterial>();
function material(color: string) {
  let m = materials.get(color);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0 });
    materials.set(color, m);
  }
  return m;
}

function mesh(geo: THREE.BufferGeometry, color: string) {
  const m = new THREE.Mesh(geo, material(color));
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

// Mannequin d'1,75 m, membres articulés aux épaules et aux hanches.
function person(color: string) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  body.name = "body";
  root.add(body);
  const torso = mesh(new THREE.CapsuleGeometry(0.17, 0.36, 6, 14), color);
  torso.position.y = 1.2;
  const head = mesh(new THREE.SphereGeometry(0.12, 20, 16), color);
  head.position.y = 1.63;
  // Nez : montre de quel côté le mannequin regarde (vers +z).
  const nose = mesh(new THREE.BoxGeometry(0.1, 0.05, 0.08), color);
  nose.position.set(0, 1.63, 0.12);
  body.add(torso, head, nose);
  const limb = (name: string, x: number, y: number, radius: number, length: number) => {
    const pivot = new THREE.Group();
    pivot.name = name;
    pivot.position.set(x, y, 0);
    const part = mesh(new THREE.CapsuleGeometry(radius, length, 4, 10), color);
    part.position.y = -(length / 2 + radius);
    pivot.add(part);
    body.add(pivot);
  };
  limb("armL", -0.25, 1.45, 0.055, 0.52);
  limb("armR", 0.25, 1.45, 0.055, 0.52);
  limb("legL", -0.1, 0.92, 0.075, 0.74);
  limb("legR", 0.1, 0.92, 0.075, 0.74);
  return root;
}

// Attitude du mannequin ; seconds fait avancer la marche et la course.
export function applyPose(obj: THREE.Object3D, pose: Pose, seconds: number) {
  const body = obj.getObjectByName("body");
  if (!body) return;
  const get = (n: string) => body.getObjectByName(n)!;
  const [armL, armR, legL, legR] = [get("armL"), get("armR"), get("legL"), get("legR")];
  for (const o of [armL, armR, legL, legR]) o.rotation.set(0, 0, 0);
  body.position.set(0, 0, 0);
  body.rotation.set(0, 0, 0);
  armL.rotation.z = -0.08;
  armR.rotation.z = 0.08;
  if (pose === "walk" || pose === "run") {
    const run = pose === "run";
    const swing = Math.sin(seconds * Math.PI * 2 * (run ? 1.5 : 0.95));
    legL.rotation.x = swing * (run ? 0.8 : 0.45);
    legR.rotation.x = -swing * (run ? 0.8 : 0.45);
    armL.rotation.x = -swing * (run ? 0.9 : 0.35);
    armR.rotation.x = swing * (run ? 0.9 : 0.35);
    if (run) body.rotation.x = 0.18;
  } else if (pose === "armsUp") {
    armL.rotation.z = -2.8;
    armR.rotation.z = 2.8;
  } else if (pose === "sit") {
    body.position.y = -0.42;
    legL.rotation.x = -1.5;
    legR.rotation.x = -1.5;
    armL.rotation.x = -0.5;
    armR.rotation.x = -0.5;
  }
}

// Objet d'une forme, posé sur le sol (y = 0 sous ses pieds).
export function buildItem(item: Item): THREE.Object3D {
  const c = item.color;
  let obj: THREE.Object3D;
  if (item.kind === "person") {
    obj = person(c);
    applyPose(obj, item.pose, 0);
  } else {
    const root = new THREE.Group();
    const m =
      item.kind === "box"
        ? mesh(new THREE.BoxGeometry(1, 1, 1), c)
        : item.kind === "sphere"
          ? mesh(new THREE.SphereGeometry(0.5, 32, 20), c)
          : item.kind === "cylinder"
            ? mesh(new THREE.CylinderGeometry(0.35, 0.35, 2, 28), c)
            : mesh(new THREE.BoxGeometry(4, 2.6, 0.15), c);
    const h = item.kind === "cylinder" ? 2 : item.kind === "wall" ? 2.6 : 1;
    m.position.y = h / 2;
    root.add(m);
    obj = root;
  }
  obj.userData = { id: item.id, key: `${item.kind}|${item.color}` };
  return obj;
}

// Sol gris, quadrillage d'aide et lumières de la maquette.
export function buildStage(scene: THREE.Scene) {
  scene.background = new THREE.Color("#c9ccd1");
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(80, 80),
    new THREE.MeshStandardMaterial({ color: "#a4a7ac", roughness: 1 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  floor.name = "floor";
  scene.add(floor);
  const grid = new THREE.GridHelper(40, 40, 0x7d8086, 0x93969b);
  grid.position.y = 0.002;
  grid.name = "grid";
  scene.add(grid);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8c90, 1.7));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(6, 12, 5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const s = sun.shadow.camera;
  s.left = -15;
  s.right = 15;
  s.top = 15;
  s.bottom = -15;
  s.near = 1;
  s.far = 40;
  sun.shadow.bias = -0.0005;
  scene.add(sun);
  return { floor, grid };
}
