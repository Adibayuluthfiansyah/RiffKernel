// Zero-dependency procedural 3D hardware mesh builders for V2 Studio Stage.

function normalize3(x, y, z) {
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

export function createBeveledBox(w, h, d, r = 0.06, seg = 5) {
  const radius = Math.min(r, w * 0.45, h * 0.45, d * 0.45);
  const hw = w * 0.5 - radius;
  const hh = h * 0.5 - radius;
  const hd = d * 0.5 - radius;
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  const n = seg * 2 + 1;
  const faces = [
    [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
    [[1, 0, 0], [0, 0, 1], [0, -1, 0]],
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
    [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
    [[0, 0, 1], [0, 1, 0], [-1, 0, 0]],
  ];

  const grid = [];
  for (let i = 0; i <= n; i++) {
    const s = (i / n) * 2 - 1;
    grid.push(Math.sign(s) * (1 - Math.pow(1 - Math.abs(s), 1.65)));
  }

  for (let f = 0; f < 6; f++) {
    const [uA, vA, nA] = faces[f];
    const baseIdx = positions.length / 3;
    for (let iy = 0; iy <= n; iy++) {
      const v = grid[iy];
      const uvY = iy / n;
      for (let ix = 0; ix <= n; ix++) {
        const u = grid[ix];
        const uvX = ix / n;
        const cx = uA[0] * u + vA[0] * v + nA[0];
        const cy = uA[1] * u + vA[1] * v + nA[1];
        const cz = uA[2] * u + vA[2] * v + nA[2];
        const px = cx * (hw + radius);
        const py = cy * (hh + radius);
        const pz = cz * (hd + radius);
        const ixC = Math.max(-hw, Math.min(hw, px));
        const iyC = Math.max(-hh, Math.min(hh, py));
        const izC = Math.max(-hd, Math.min(hd, pz));
        let dx = px - ixC, dy = py - iyC, dz = pz - izC;
        if (Math.hypot(dx, dy, dz) < 1e-6) { dx = nA[0]; dy = nA[1]; dz = nA[2]; }
        const [nx, ny, nz] = normalize3(dx, dy, dz);
        positions.push(ixC + nx * radius, iyC + ny * radius, izC + nz * radius);
        normals.push(nx, ny, nz);
        uvs.push(uvX, uvY);
      }
    }
    const stride = n + 1;
    for (let iy = 0; iy < n; iy++) {
      for (let ix = 0; ix < n; ix++) {
        const a = baseIdx + iy * stride + ix;
        const b = a + 1;
        const c = a + stride;
        const dIdx = c + 1;
        indices.push(a, b, dIdx, a, dIdx, c);
      }
    }
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
  };
}

export function createMachinedCylinder(rBot, rTop, height, segs = 40, chamfer = 0.015) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const hh = height * 0.5;
  const ch = Math.min(chamfer, height * 0.25, rTop * 0.25);

  const profile = [
    [0, -hh, 0, -1, 0.0],
    [Math.max(0.001, rBot - ch * 0.5), -hh, 0, -1, 0.05],
    [rBot, -hh + ch * 0.5, 1, -0.25, 0.12],
    [rBot, -hh + ch, 1, 0, 0.18],
    [rTop, hh - ch, 1, 0, 0.78],
    [rTop, hh - ch * 0.4, 0.82, 0.58, 0.85],
    [Math.max(0.001, rTop - ch), hh, 0.25, 0.96, 0.92],
    [Math.max(0.001, rTop - ch), hh, 0, 1, 0.94],
    [0, hh, 0, 1, 1.0],
  ];

  for (let p = 0; p < profile.length; p++) {
    const [rad, y, nr, ny, v] = profile[p];
    const [nnr, nny] = normalize3(nr, ny, 0);
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      positions.push(ca * rad, y, sa * rad);
      normals.push(ca * nnr, nny, sa * nnr);
      uvs.push(s / segs, v);
    }
  }
  const stride = segs + 1;
  for (let p = 0; p < profile.length - 1; p++) {
    for (let s = 0; s < segs; s++) {
      const a = p * stride + s, b = a + 1, c = a + stride, d = c + 1;
      indices.push(a, c, d, a, d, b);
    }
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
  };
}

export function createHexNut(radius, height) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const hh = height * 0.5;
  const sides = 6;
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2;
    const a1 = ((i + 1) / sides) * Math.PI * 2;
    const am = (a0 + a1) * 0.5;
    const nx = Math.cos(am), nz = Math.sin(am);
    const base = positions.length / 3;
    const x0 = Math.cos(a0) * radius, z0 = Math.sin(a0) * radius;
    const x1 = Math.cos(a1) * radius, z1 = Math.sin(a1) * radius;
    positions.push(x0, -hh, z0, x1, -hh, z1, x1, hh, z1, x0, hh, z0);
    for (let k = 0; k < 4; k++) normals.push(nx, 0, nz);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  }
  const topCenter = positions.length / 3;
  positions.push(0, hh, 0);
  normals.push(0, 1, 0);
  uvs.push(0.5, 0.5);
  for (let i = 0; i <= sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    positions.push(Math.cos(a) * radius, hh, Math.sin(a) * radius);
    normals.push(0, 1, 0);
    uvs.push(0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a));
  }
  for (let i = 0; i < sides; i++) indices.push(topCenter, topCenter + 1 + i + 1, topCenter + 1 + i);
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
  };
}

export function createDomedLens(radius, height = radius * 0.9, rings = 10, segs = 24) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  for (let r = 0; r <= rings; r++) {
    const phi = (r / rings) * (Math.PI * 0.5);
    const y = Math.sin(phi) * height;
    const rad = Math.cos(phi) * radius;
    for (let s = 0; s <= segs; s++) {
      const theta = (s / segs) * Math.PI * 2;
      const x = Math.cos(theta) * rad, z = Math.sin(theta) * rad;
      const [nx, ny, nz] = normalize3(x / radius, y / height + 0.001, z / radius);
      positions.push(x, y, z);
      normals.push(nx, ny, nz);
      uvs.push(s / segs, r / rings);
    }
  }
  const stride = segs + 1;
  for (let r = 0; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * stride + s, b = a + 1, c = a + stride, d = c + 1;
      indices.push(a, c, d, a, d, b);
    }
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
  };
}

export function createPlane(w, h) {
  const hw = w * 0.5, hh = h * 0.5;
  return {
    positions: new Float32Array([-hw, 0, hh, hw, 0, hh, hw, 0, -hh, -hw, 0, -hh]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    uvs: new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  };
}

export function createHandleStrap(span = 1.18, archHeight = 0.22, width = 0.17, thick = 0.055, segs = 18) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const profile = [
    [-thick * 0.5, -width * 0.5],
    [thick * 0.5, -width * 0.5],
    [thick * 0.5, width * 0.5],
    [-thick * 0.5, width * 0.5],
  ];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const x = (t - 0.5) * span;
    const y = Math.sin(t * Math.PI) * archHeight;
    const dy = Math.cos(t * Math.PI) * Math.PI * archHeight / span;
    const [nx0, ny0] = normalize3(-dy, 1, 0);
    for (let p = 0; p < 4; p++) {
      const [offN, offZ] = profile[p];
      positions.push(x + nx0 * offN, y + ny0 * offN, offZ);
      const [nnx, nny, nnz] = normalize3(nx0 * Math.sign(offN), ny0 * Math.sign(offN), Math.sign(offZ) * 0.45);
      normals.push(nnx, nny, nnz);
      uvs.push(t, p / 3);
    }
  }
  for (let i = 0; i < segs; i++) {
    for (let p = 0; p < 4; p++) {
      const nextP = (p + 1) % 4;
      const a = i * 4 + p, b = i * 4 + nextP, c = (i + 1) * 4 + p, d = (i + 1) * 4 + nextP;
      indices.push(a, c, d, a, d, b);
    }
  }
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
  };
}
