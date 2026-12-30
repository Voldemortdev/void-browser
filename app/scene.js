'use strict';
// A padlock made of particles that collapses into a black hole when the browser is unlocked.
// window.scene.set({ open, alarm, visible }) controls it.
(() => {
  const canvas = document.getElementById('scene');
  const ctx = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const COUNT = 7200, OPEN_MS = 2800, LEVELS = 10;
  const INNER = 1.78, RANGE = 3.2, SHADOW = 1.7; // black hole sizes, in units
  const FOCAL = 6;
  let W = 0, H = 0, cx = 0, cy = 0, unit = 1, lockSize = 1;
  let open = false, alarm = false, visible = true;
  let shift = 0, shiftFrom = 0, shiftStart = 0, heat = 0;
  let hotColor = '#ff5a14', hotRgb = '255,90,20', calm = false;
  let mouseX = 0, mouseY = 0, mx = 0, my = 0, last = 0, frame = 0, grain = null;

  const pick = () => Math.random();

  // A point on the padlock: a box with a keyhole, and a U-shaped shackle.
  function lockPoint() {
    if (pick() < 0.3) {
      const big = 0.66, thin = 0.15, a = pick() * Math.PI * 2;
      const along = pick() * (Math.PI * big + 1);
      if (along < Math.PI * big) {
        const b = along / big, rr = big + Math.cos(a) * thin;
        return [-Math.cos(b) * rr, -0.72 - Math.sin(b) * rr, Math.sin(a) * thin, false];
      }
      const leg = along - Math.PI * big, side = leg < 0.5 ? -1 : 1;
      return [side * big + Math.cos(a) * thin, -0.72 + (leg % 0.5), Math.sin(a) * thin, false];
    }
    const w = 1.05, h = 0.82, d = 0.4, top = 0.6; // half sizes and centre of the body
    for (;;) {
      const f = pick();
      let x = (pick() * 2 - 1) * w, y = (pick() * 2 - 1) * h, z = (pick() * 2 - 1) * d;
      if (f < 0.62) z = pick() < 0.65 ? -d : d;
      else if (f < 0.82) x = Math.sign(x) * w;
      else y = Math.sign(y) * h;
      const hole = Math.hypot(x, y + 0.14), slot = Math.abs(x) < 0.085 && y > -0.1 && y < 0.42;
      if (Math.abs(z) === d && (hole < 0.21 || slot)) {
        if (z > 0 || pick() > 0.6) continue;
        const a = pick() * Math.PI * 2; // glowing rim of the keyhole
        return [Math.cos(a) * 0.215, top - 0.14 + Math.sin(a) * 0.215, -d, true];
      }
      return [x, y + top, z, false];
    }
  }

  const P = Array.from({ length: COUNT }, () => {
    const [lx, ly, lz, hot] = lockPoint();
    return {
      lx, ly, lz, hot, u: pick(), angle: pick() * Math.PI * 2, lift: (pick() - 0.5) * 0.07,
      luck: pick(), wait: pick(), dir: pick() * Math.PI * 2, size: 0.8 + pick() ** 3 * 1.1,
    };
  });
  const dust = Array.from({ length: 150 }, () => ({ x: pick(), y: pick(), z: 0.2 + pick() * 0.8, offset: pick() * 7 }));

  function build() {
    const scale = Math.min(devicePixelRatio || 1, 1.5);
    W = innerWidth; H = innerHeight;
    if (!W || !H) return;
    canvas.width = Math.round(W * scale); canvas.height = Math.round(H * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const wide = W >= 900;
    cx = W * (wide ? 0.68 : 0.5); cy = H * (wide ? 0.44 : 0.36);
    unit = Math.min(H * 0.108, W * 0.064);
    lockSize = Math.min(H * 0.21, W * 0.15);

    const tile = document.createElement('canvas');
    tile.width = tile.height = 220;
    const g = tile.getContext('2d'), image = g.createImageData(220, 220);
    for (let i = 0; i < image.data.length; i += 4) {
      image.data[i] = image.data[i + 1] = image.data[i + 2] = 255;
      image.data[i + 3] = pick() * 17;
    }
    g.putImageData(image, 0, 0);
    grain = ctx.createPattern(tile, 'repeat');
  }

  // Points are grouped by brightness so the canvas changes colour only a few times per picture.
  const cool = Array.from({ length: LEVELS }, () => []);
  const warm = Array.from({ length: LEVELS }, () => []);
  function dot(x, y, size, light, isHot) {
    if (light < 0.03 || x < 0 || y < 0 || x > W || y > H) return;
    (isHot ? warm : cool)[Math.min(LEVELS - 1, Math.floor(light * LEVELS))].push(x, y, size);
  }
  function flush(groups, color) {
    ctx.fillStyle = color;
    groups.forEach((list, level) => {
      ctx.globalAlpha = (level + 0.6) / LEVELS;
      for (let i = 0; i < list.length; i += 3) ctx.fillRect(list[i], list[i + 1], list[i + 2], list[i + 2]);
      list.length = 0;
    });
    ctx.globalAlpha = 1;
  }

  function drawShadow() {
    if (shift <= 0.55) return;
    const grown = Math.min(1, (shift - 0.55) / 0.4);
    ctx.fillStyle = '#000';
    ctx.beginPath(); ctx.arc(cx, cy, unit * SHADOW * grown, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = heat > 0.5 ? hotColor : '#ffffff';
    for (const [width, alpha] of [[unit * 0.16, 0.07], [unit * 0.05, 0.2], [1.1, 0.8]]) {
      ctx.globalAlpha = alpha * grown; ctx.lineWidth = width;
      ctx.beginPath(); ctx.arc(cx, cy, unit * SHADOW * grown, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function draw(t, dt) {
    if (!grain) return;
    ctx.fillStyle = '#050505'; ctx.fillRect(0, 0, W, H);

    for (const d of dust) {
      const x = ((d.x + t / 260000 * d.z - mx * 0.012 * d.z) % 1 + 1) % 1 * W;
      dot(x, (d.y - my * 0.012 * d.z) * H, 0.7 + d.z * 0.7, 0.08 + 0.3 * d.z * Math.sin(t / 2600 + d.offset) ** 2, false);
    }

    const reach = unit * 6.2, tone = heat > 0.5 ? hotRgb : '205,210,215';
    const glow = ctx.createRadialGradient(cx, cy, unit, cx, cy, reach);
    glow.addColorStop(0, `rgba(${tone},${0.05 + shift * 0.075})`); glow.addColorStop(1, `rgba(${tone},0)`);
    ctx.fillStyle = glow; ctx.fillRect(cx - reach, cy - reach, reach * 2, reach * 2);
    drawShadow();

    const turn = Math.sin(t / 3800) * 0.55 + mx * 0.35, tc = Math.cos(turn), ts = Math.sin(turn);
    const nod = 0.12 + my * 0.12, nc = Math.cos(nod), ns = Math.sin(nod);
    const elev = 0.21 + my * 0.09, ec = Math.cos(elev), es = Math.sin(elev);
    const roll = -0.24 + mx * 0.06, rc = Math.cos(roll), rs = Math.sin(roll);

    for (const p of P) {
      // Matter spirals inwards and disappears, then new matter arrives at the outer edge.
      p.u -= dt * 0.011 * (1 - heat * 0.8);
      if (p.u < 0) { p.u += 1; p.angle = pick() * Math.PI * 2; }
      const r = INNER + RANGE * p.u ** 1.6;
      p.angle += dt * 1.9 * r ** -1.5 * (1 - heat * 0.75);

      const raw = Math.min(1, Math.max(0, shift * 1.7 - p.wait * 0.7)), e = raw * raw * (3 - 2 * raw);
      let hx = 0, hy = 0, holeLight = 0, holeHot = false, x2 = 0, y2 = 0, second = 0;
      if (e > 0) {
        const far = r + heat * (p.luck - 0.5) * 1.3;
        const X = Math.cos(p.angle) * far, D = Math.sin(p.angle) * far;
        const Y = p.lift * r - D * es, Z = D * ec;
        let sx = X, sy = Y;
        holeLight = Math.min(1, (2.05 / r) ** 1.5 * (0.62 - 0.5 * X / r)) * Math.min(1, (1 - p.u) * 6);
        if (Z > 0) { // light from behind bends around the hole
          const b = Math.hypot(X, Y) || 0.001, root = Math.sqrt(b * b + 8 * Z);
          const outer = (b + root) / 2, inner = (root - b) / 2;
          sx = X / b * outer; sy = Y / b * outer;
          if (outer < SHADOW) holeLight = 0;
          if (inner > SHADOW && p.luck < 0.4) { second = holeLight * 0.5; x2 = -X / b * inner; y2 = -Y / b * inner; }
        }
        hx = (sx * rc - sy * rs) * unit; hy = (sx * rs + sy * rc) * unit;
        holeHot = r < 2.12 && p.luck < 0.4;
      }

      let x = hx, y = hy, light = holeLight, size = p.size;
      if (e < 1) {
        const x1 = p.lx * tc + p.lz * ts, z1 = p.lz * tc - p.lx * ts;
        const y1 = p.ly * nc - z1 * ns, z2 = z1 * nc + p.ly * ns;
        const s = FOCAL / (FOCAL + z2);
        const lockLight = Math.min(1, Math.max(0.07, 0.4 - z2 * 0.62) * (0.65 + p.luck * 0.6));
        const burst = Math.sin(Math.PI * e) * unit * (0.5 + p.luck * 2.6);
        x = x1 * s * lockSize * (1 - e) + hx * e + Math.cos(p.dir) * burst;
        y = y1 * s * lockSize * (1 - e) + hy * e + Math.sin(p.dir) * burst;
        light = lockLight * (1 - e) + holeLight * e;
        size *= s;
        if (p.hot && e < 0.5) light = Math.max(light, 0.75);
      }
      const isHot = p.luck < heat || (e < 0.5 ? p.hot : holeHot);
      dot(cx + x, cy + y, size, light, isHot);
      if (second && e >= 1) dot(cx + (x2 * rc - y2 * rs) * unit, cy + (x2 * rs + y2 * rc) * unit, size, second, isHot);
    }
    flush(cool, '#ececec');
    flush(warm, hotColor);

    // Film grain, jumping about twelve times a second.
    const jump = Math.floor(t / 80);
    ctx.save();
    ctx.translate(-(jump * 71 % 220), -(jump * 131 % 220));
    ctx.fillStyle = grain; ctx.fillRect(0, 0, W + 220, H + 220);
    ctx.restore();
  }

  function tick(t) {
    frame = 0;
    if (!visible || document.hidden || calm) return;
    if (t - last >= 30) { // about 30 pictures a second is plenty and saves battery
      const dt = Math.min(0.05, (t - last) / 1000);
      last = t;
      mx += (mouseX - mx) * 0.06; my += (mouseY - my) * 0.06;
      heat += ((alarm ? 1 : 0) - heat) * 0.06;
      if (heat < 0.002) heat = 0;
      const goal = open ? 1 : 0;
      if (shift !== goal) {
        const p = Math.min(1, Math.max(0, (t - shiftStart) / OPEN_MS));
        shift = p >= 1 ? goal : shiftFrom + (goal - shiftFrom) * (p < 0.5 ? 2 * p * p : 1 - (2 - 2 * p) ** 2 / 2);
      }
      draw(t, dt);
    }
    frame = requestAnimationFrame(tick);
  }
  function wake() {
    if (still.matches || calm) { shift = open ? 1 : 0; heat = alarm ? 1 : 0; draw(0, 0); return; }
    if (!frame) frame = requestAnimationFrame(tick);
  }

  window.scene = {
    look(color, noMotion) {
      hotColor = color;
      hotRgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)).join(',');
      calm = noMotion;
      if (visible) wake();
    },
    set(next) {
      if (next.open !== open) { open = next.open; shiftFrom = shift; shiftStart = performance.now(); }
      alarm = next.alarm;
      visible = next.visible;
      if (visible) wake();
    },
  };

  let resizing = 0;
  addEventListener('resize', () => { clearTimeout(resizing); resizing = setTimeout(() => { build(); wake(); }, 60); });
  addEventListener('mousemove', (e) => { mouseX = e.clientX / W * 2 - 1; mouseY = e.clientY / H * 2 - 1; });
  document.addEventListener('visibilitychange', wake);
  build();
  wake();
})();
