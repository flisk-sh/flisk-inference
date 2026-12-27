// The hero's 3D object: a stack of frosted glass slabs with the Inference star set into the front one.
// Needs three.js 0.128 (window.THREE). `REDUCED` is the media query for reduced motion: the tile then stands still.
export function tile(canvas, REDUCED) {
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true }); } catch { return null; }
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.outputEncoding = THREE.sRGBEncoding;
  const world = new THREE.Scene(), cam = new THREE.PerspectiveCamera(26, 1, 0.1, 60), root = new THREE.Group();
  cam.position.set(0, 0, 10.4); world.add(root);

  // soft studio light, baked once into the reflections
  const studio = new THREE.Scene(); studio.background = new THREE.Color(0xb9adb9);
  const panel = (w, h, x, y, z, v) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(v, v, v), side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); studio.add(m); };
  panel(9, 7, -2, 9, 3, 3); panel(4, 9, -9, 1, 5, 2.4); panel(3, 8, 9, 1, 2, 1.3); panel(10, 3, 0, -8, 0, 0.6);
  world.environment = new THREE.PMREMGenerator(renderer).fromScene(studio, 0.05).texture;
  const sun = new THREE.DirectionalLight(0xffffff, 0.55); sun.position.set(-4, 6, 7); world.add(sun);

  const col = (hex) => new THREE.Color(hex).convertSRGBToLinear();
  const mat = (o) => new THREE.MeshPhysicalMaterial({ roughness: 0.24, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.18, envMapIntensity: 0.68, ...o });
  const box = (s, r) => { const p = new THREE.Shape(), a = s / 2, c = a - r; p.moveTo(0, -a); p.absarc(c, -c, r, -Math.PI / 2, 0); p.absarc(c, c, r, 0, Math.PI / 2); p.absarc(-c, c, r, Math.PI / 2, Math.PI); p.absarc(-c, -c, r, Math.PI, Math.PI * 1.5); p.lineTo(0, -a); return p; };
  const star = (P, R, q) => { const s = new P(); s.moveTo(0, R); s.quadraticCurveTo(q, q, R, 0); s.quadraticCurveTo(q, -q, 0, -R); s.quadraticCurveTo(-q, -q, -R, 0); s.quadraticCurveTo(-q, q, 0, R); return s; };
  const solid = (shape, depth, b) => { const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: 5, curveSegments: 28 }); g.translate(0, 0, -depth / 2); return g; };

  const thin = solid(box(3.1, 0.86), 0.05, 0.05);
  const slabs = [...Array(5)].map((_, i) => { const m = new THREE.Mesh(thin, mat({ color: col('#cf80de'), transparent: true, opacity: 0.34, depthWrite: false })); m.renderOrder = i; root.add(m); return m; });
  const face = box(3.1, 0.86); face.holes.push(star(THREE.Path, 1.12, 0.2));
  const front = new THREE.Mesh(solid(face, 0.3, 0.09), mat({ color: col('#e6a9ee'), transparent: true, opacity: 0.9 })); front.renderOrder = 9; root.add(front);
  const g = solid(star(THREE.Shape, 0.94, 0.17), 0.2, 0.06); g.computeBoundingBox();
  const p = g.attributes.position, c = [], A = col('#ff6fb4'), B = col('#7338ff'), { min, max } = g.boundingBox;
  for (let i = 0; i < p.count; i++) { const k = A.clone().lerp(B, ((p.getX(i) - min.x) / (max.x - min.x) + (max.y - p.getY(i)) / (max.y - min.y)) / 2); c.push(k.r, k.g, k.b); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  const gem = new THREE.Mesh(g, mat({ color: 0xffffff, vertexColors: true })); gem.renderOrder = 10; root.add(gem);
  // floor shadow
  const cv = document.createElement('canvas'); cv.width = cv.height = 128; const x = cv.getContext('2d'), gr = x.createRadialGradient(64, 64, 4, 64, 64, 62); gr.addColorStop(0, 'rgba(60,20,70,.34)'); gr.addColorStop(1, 'rgba(60,20,70,0)'); x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
  const shade = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 0.85), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false })); shade.position.set(0.1, -2.02, -0.6); world.add(shade);

  let kick = 0, tx = 0, ty = 0, cx = 0, cy = 0, raf = 0, seen = true; const t0 = performance.now(), glow = col('#ffffff'), hue = col('#ffffff');
  const draw = (now) => {
    const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return;
    const d = renderer.getPixelRatio(); if (canvas.width !== Math.round(w * d) || canvas.height !== Math.round(h * d)) { renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); }
    const t = REDUCED.matches ? 0 : (now - t0) / 1000; kick = REDUCED.matches ? 0 : Math.max(0, kick - 0.017);
    cx += (tx - cx) * 0.06; cy += (ty - cy) * 0.06;
    const open = Math.sin(kick * Math.PI);
    root.rotation.set(0.08 + cy * 0.2 + Math.sin(t * 0.7) * 0.03, 0.42 + cx * 0.34 + Math.sin(t * 0.5) * 0.08, 0);
    root.position.y = Math.sin(t * 0.9) * 0.05;
    slabs.forEach((m, i) => { m.position.z = -0.95 + i * 0.15 - open * (5 - i) * 0.07; });
    front.position.z = 0.02 + open * 0.12; gem.position.z = 0.1 + open * 0.3; gem.rotation.z = kick * kick * Math.PI;
    gem.material.emissive.copy(glow).lerp(hue, open).multiplyScalar(open * 0.22);
    renderer.render(world, cam);
  };
  const loop = (now) => { raf = 0; if (!seen) return; draw(now); if (!REDUCED.matches) raf = requestAnimationFrame(loop); };
  const wake = () => { if (!raf && seen) raf = requestAnimationFrame(loop); };
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; wake(); }).observe(canvas); new ResizeObserver(wake).observe(canvas); REDUCED.addEventListener('change', wake);
  addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { tx = (e.clientX / innerWidth) * 2 - 1; ty = (e.clientY / innerHeight) * 2 - 1; } }, { passive: true });
  return { kick: (hex) => { if (hex) hue.copy(col(hex)); kick = 1; wake(); } };
}
