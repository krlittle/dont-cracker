import * as THREE from 'three';

const PIECE_H     = 0.14;
const INIT_SIZE   = 3.2;
const SPEED_BASE  = 0.048;
const SPEED_MAX   = 0.20;
const SPEED_STEP  = 0.0018;
const BOUND       = 7.5;
const PERFECT_TOL = 0.11;

const PALETTE = [
  0xf5e8c2, 0xede0b0, 0xf8edd0, 0xe8d898,
  0xf2e6bc, 0xe6d8a8, 0xfaefda, 0xdccf90,
  0xf0e4b4, 0xe4d8a0,
];

const crackerTex = (() => {
  const size = 64;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#b8b0a0';
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 5, 0, Math.PI * 2);
  ctx.fill();
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  return t;
})();

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87ceeb);
scene.fog = new THREE.FogExp2(0x87ceeb, 0.028);

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 200);
const CAM_X = 8, CAM_Z = 8;
const CAM_BASE_Y = 12;
camera.position.set(CAM_X, CAM_BASE_Y, CAM_Z);
camera.lookAt(0, 0, 0);

scene.add(new THREE.AmbientLight(0xfff8f0, 0.65));
const sun = new THREE.DirectionalLight(0xfff5e0, 1.0);
sun.position.set(12, 24, 8);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 0.5;
sun.shadow.camera.far = 80;
sun.shadow.camera.left = -20;
sun.shadow.camera.right = 20;
sun.shadow.camera.top = 20;
sun.shadow.camera.bottom = -20;
scene.add(sun);

const groundGeo = new THREE.PlaneGeometry(60, 60);
const groundMat = new THREE.MeshLambertMaterial({ color: 0xa8d8a8 });
const ground = new THREE.Mesh(groundGeo, groundMat);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -2;
ground.receiveShadow = true;
scene.add(ground);

let stack        = [];
let moving       = null;
let falling      = [];
let state        = 'idle';
let score        = 0;
let speed        = SPEED_BASE;
let dir          = 1;
let axis         = 'x';
let camY         = CAM_BASE_Y;
let hadOverlap   = false;
let autoEndTimer = null;

const scoreEl = document.getElementById('score');
const msgEl   = document.getElementById('message');

function pieceColor(i) {
  return new THREE.Color(PALETTE[i % PALETTE.length]);
}

function makeMesh(x, y, z, w, d, col) {
  const side = new THREE.MeshLambertMaterial({ color: col.clone().multiplyScalar(0.88) });
  const topTex = crackerTex.clone();
  topTex.needsUpdate = true;
  topTex.repeat.set(w * 1.45, d * 1.45);
  const top = new THREE.MeshLambertMaterial({ color: col, map: topTex });
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(w, PIECE_H, d),
    [side, side, top, side, side, side]
  );
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.baseColor = col.clone();
  scene.add(mesh);
  return mesh;
}

function topSurface() {
  return stack.length * PIECE_H;
}

function reset() {
  stack.forEach(p => scene.remove(p.mesh));
  falling.forEach(p => scene.remove(p.mesh));
  if (moving) scene.remove(moving.mesh);

  stack = []; falling = []; moving = null;
  score = 0; speed = SPEED_BASE; dir = 1; axis = 'x';
  hadOverlap = false;
  if (autoEndTimer) { clearTimeout(autoEndTimer); autoEndTimer = null; }

  const base = makeMesh(0, PIECE_H / 2, 0, INIT_SIZE, INIT_SIZE, pieceColor(0));
  stack.push({ mesh: base, x: 0, z: 0, w: INIT_SIZE, d: INIT_SIZE });

  scoreEl.textContent = '0';
  spawnMoving();
  state = 'playing';
}

function spawnMoving() {
  const top = stack[stack.length - 1];
  const y = topSurface() + PIECE_H / 2;
  const col = pieceColor(stack.length);

  const mx = axis === 'x' ? -BOUND : top.x;
  const mz = axis === 'z' ? -BOUND : top.z;

  moving = {
    mesh: makeMesh(mx, y, mz, top.w, top.d, col),
    x: mx, z: mz, w: top.w, d: top.d, axis,
  };
  dir = 1;
  hadOverlap = false;
  if (autoEndTimer) { clearTimeout(autoEndTimer); autoEndTimer = null; }
}

function drop() {
  if (state !== 'playing' || !moving) return;

  const top = stack[stack.length - 1];
  let sx, sz, sw, sd;
  let ohX, ohZ, ohW = 0, ohD = 0;

  if (moving.axis === 'x') {
    const left  = Math.max(moving.x - moving.w / 2, top.x - top.w / 2);
    const right = Math.min(moving.x + moving.w / 2, top.x + top.w / 2);
    const ow = right - left;
    if (ow <= 0) { gameOver(); return; }

    if (Math.abs(moving.x - top.x) < PERFECT_TOL) {
      sw = top.w; sx = top.x;
    } else {
      sw = ow; sx = (left + right) / 2;
      ohW = moving.w - ow;
      ohD = moving.d;
      ohX = moving.x > top.x ? right + ohW / 2 : left - ohW / 2;
      ohZ = moving.z;
    }
    sz = moving.z; sd = moving.d;

  } else {
    const front = Math.max(moving.z - moving.d / 2, top.z - top.d / 2);
    const back  = Math.min(moving.z + moving.d / 2, top.z + top.d / 2);
    const od = back - front;
    if (od <= 0) { gameOver(); return; }

    if (Math.abs(moving.z - top.z) < PERFECT_TOL) {
      sd = top.d; sz = top.z;
    } else {
      sd = od; sz = (front + back) / 2;
      ohD = moving.d - od;
      ohW = moving.w;
      ohZ = moving.z > top.z ? back + ohD / 2 : front - ohD / 2;
      ohX = moving.x;
    }
    sx = moving.x; sw = moving.w;
  }

  const col = moving.mesh.userData.baseColor.clone();
  scene.remove(moving.mesh);
  moving = null;

  const newY = topSurface() + PIECE_H / 2;
  const newMesh = makeMesh(sx, newY, sz, sw, sd, col);
  stack.push({ mesh: newMesh, x: sx, z: sz, w: sw, d: sd });

  if (ohW > 0.01 && ohD > 0.01) {
    const fMesh = makeMesh(ohX, newY, ohZ, ohW, ohD, col);
    falling.push({
      mesh: fMesh, vy: 0,
      rx: (Math.random() - 0.5) * 0.12,
      rz: (Math.random() - 0.5) * 0.12,
    });
  }

  score++;
  speed = Math.min(SPEED_BASE + score * SPEED_STEP, SPEED_MAX);
  scoreEl.textContent = score;

  axis = axis === 'x' ? 'z' : 'x';
  spawnMoving();
}

function gameOver() {
  state = 'over';
  scene.remove(moving.mesh);
  moving = null;
  msgEl.textContent = `${score} cracker${score !== 1 ? 's' : ''} — tap to retry`;
  msgEl.style.display = 'block';
}

function onTap() {
  if (state === 'idle' || state === 'over') {
    msgEl.style.display = 'none';
    reset();
  } else {
    drop();
  }
}

document.addEventListener('pointerdown', onTap);
document.addEventListener('keydown', e => {
  if (e.code === 'Space' || e.code === 'ArrowDown') {
    e.preventDefault();
    onTap();
  }
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

function tick() {
  requestAnimationFrame(tick);

  if (state === 'playing' && moving) {
    if (moving.axis === 'x') {
      moving.x += speed * dir;
      moving.mesh.position.x = moving.x;
      if (moving.x >= BOUND || moving.x <= -BOUND) dir *= -1;
    } else {
      moving.z += speed * dir;
      moving.mesh.position.z = moving.z;
      if (moving.z >= BOUND || moving.z <= -BOUND) dir *= -1;
    }

    if (!autoEndTimer) {
      const top = stack[stack.length - 1];
      const overlap = moving.axis === 'x'
        ? Math.min(moving.x + moving.w / 2, top.x + top.w / 2) - Math.max(moving.x - moving.w / 2, top.x - top.w / 2)
        : Math.min(moving.z + moving.d / 2, top.z + top.d / 2) - Math.max(moving.z - moving.d / 2, top.z - top.d / 2);

      if (overlap > 0) {
        hadOverlap = true;
      } else if (hadOverlap) {
        autoEndTimer = setTimeout(() => { if (state === 'playing') gameOver(); autoEndTimer = null; }, 600);
      }
    }
  }

  for (let i = falling.length - 1; i >= 0; i--) {
    const f = falling[i];
    f.vy -= 0.018;
    f.mesh.position.y += f.vy;
    f.mesh.rotation.x += f.rx;
    f.mesh.rotation.z += f.rz;
    if (f.mesh.position.y < -30) {
      scene.remove(f.mesh);
      falling.splice(i, 1);
    }
  }

  const targetY = CAM_BASE_Y + topSurface();
  camY += (targetY - camY) * 0.07;
  camera.position.set(CAM_X, camY, CAM_Z);
  camera.lookAt(0, topSurface(), 0);

  renderer.render(scene, camera);
}

tick();
