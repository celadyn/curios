const measureCanvas = document.createElement('canvas');
const mctx = measureCanvas.getContext('2d');

export const fontOf = (obj) =>
  `${obj.fontWeight} ${obj.fontSize}px ${obj.fontFamily}`;

// Per-character layout in local space (object origin = text center).
export const textLayout = (obj) => {
  mctx.font = fontOf(obj);
  const chars = [...obj.text];
  const widths = chars.map((c) => mctx.measureText(c).width);
  const gap = (obj.letterSpacing - 1) * obj.fontSize;
  const total = widths.reduce((a, b) => a + b, 0) + gap * Math.max(0, chars.length - 1);
  const centers = [];
  let cx = -total / 2;
  chars.forEach((c, i) => {
    centers.push(cx + widths[i] / 2);
    cx += widths[i] + gap;
  });
  const half = obj.fontSize * 0.7;
  return { chars, widths, centers, total, bbox: { x: -total / 2, y: -half, w: total, h: half * 2 } };
};

export const pathBuild = (ctx, obj) => {
  const a = obj.anchors;
  ctx.beginPath();
  if (!a.length) return;
  ctx.moveTo(a[0].x, a[0].y);
  for (let i = 0; i < a.length - 1; i++) {
    const p0 = a[i], p1 = a[i + 1];
    ctx.bezierCurveTo(p0.x + p0.hOut.x, p0.y + p0.hOut.y,
      p1.x + p1.hIn.x, p1.y + p1.hIn.y, p1.x, p1.y);
  }
  if (obj.closed && a.length > 2) {
    const p0 = a[a.length - 1], p1 = a[0];
    ctx.bezierCurveTo(p0.x + p0.hOut.x, p0.y + p0.hOut.y,
      p1.x + p1.hIn.x, p1.y + p1.hIn.y, p1.x, p1.y);
    ctx.closePath();
  }
};

export const objectLocalBBox = (obj) => {
  if (obj.type === 'text') return textLayout(obj).bbox;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x, y) => {
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  };
  if (obj.type === 'path') {
    for (const a of obj.anchors) {
      add(a.x, a.y); add(a.x + a.hIn.x, a.y + a.hIn.y); add(a.x + a.hOut.x, a.y + a.hOut.y);
    }
  } else {
    for (const p of obj.points) add(p.x, p.y);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 0, h: 0 };
  const pad = obj.strokeWidth / 2 + obj.glowWidth + 4;
  return { x: minX - pad, y: minY - pad, w: maxX - minX + pad * 2, h: maxY - minY + pad * 2 };
};

export const applyTransform = (ctx, obj) => {
  ctx.translate(obj.x, obj.y);
  ctx.rotate((obj.rotation * Math.PI) / 180);
  ctx.scale(obj.scaleX, obj.scaleY);
};

// Pointer (canvas space) -> object local space.
export const toLocal = (obj, px, py) => {
  const rad = (-obj.rotation * Math.PI) / 180;
  const dx = px - obj.x, dy = py - obj.y;
  const rx = dx * Math.cos(rad) - dy * Math.sin(rad);
  const ry = dx * Math.sin(rad) + dy * Math.cos(rad);
  return { x: rx / (obj.scaleX || 1e-6), y: ry / (obj.scaleY || 1e-6) };
};

// Pointer -> unscaled rotated frame (for transform drags).
export const toFrame = (obj, px, py) => {
  const rad = (-obj.rotation * Math.PI) / 180;
  const dx = px - obj.x, dy = py - obj.y;
  return {
    x: dx * Math.cos(rad) - dy * Math.sin(rad),
    y: dx * Math.sin(rad) + dy * Math.cos(rad),
  };
};

// Distance from point to each segment of a path/pencil in local space.
const distToSeg = (px, py, x0, y0, x1, y1) => {
  const dx = x1 - x0, dy = y1 - y0;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / len2)) : 0;
  return Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
};

// Sample a bezier segment into sub-segments for distance checks.
export const bezierPtsSafe = (p0, p1, n = 12) => {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    const c1x = p0.x + p0.hOut.x, c1y = p0.y + p0.hOut.y;
    const c2x = p1.x + p1.hIn.x, c2y = p1.y + p1.hIn.y;
    pts.push({
      x: u * u * u * p0.x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * p1.x,
      y: u * u * u * p0.y + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * p1.y,
    });
  }
  return pts;
};

export const pathDist = (obj, px, py) => {
  let best = Infinity;
  const walk = (pts) => {
    for (let i = 0; i < pts.length - 1; i++) {
      best = Math.min(best, distToSeg(px, py, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y));
    }
  };
  if (obj.type === 'pencil') {
    walk(obj.points);
  } else {
    const a = obj.anchors;
    for (let i = 0; i < a.length - 1; i++) walk(bezierPtsSafe(a[i], a[i + 1]));
    if (obj.closed && a.length > 2) walk(bezierPtsSafe(a[a.length - 1], a[0]));
  }
  return best;
};

export const hitObject = (obj, px, py) => {
  const l = toLocal(obj, px, py);
  const bb = objectLocalBBox(obj);
  if (obj.type === 'text') {
    const pad = obj.strokeWidth + obj.glowWidth + 6;
    return l.x >= bb.x - pad && l.x <= bb.x + bb.w + pad &&
      l.y >= bb.y - pad && l.y <= bb.y + bb.h + pad;
  }
  const tol = Math.max(obj.strokeWidth / 2 + obj.glowWidth / 2, 8);
  if (pathDist(obj, l.x, l.y) <= tol) return true;
  // Closed paths also hit inside the bounding box near fill area? Keep stroke-only.
  return false;
};

// ---- Animation ------------------------------------------------------------

// Expand animOrder into flat steps; pauses remain markers.
export const expandSteps = (project) => {
  const byId = new Map();
  for (const layer of project.layers) for (const o of layer.objects) byId.set(o.id, o);
  const steps = [];
  for (const s of project.animOrder) {
    if (s.type === 'pause') { steps.push({ pause: Math.max(1, s.frames) }); continue; }
    const obj = byId.get(s.objId);
    if (!obj || !obj.animated) continue;
    if (obj.type === 'text' && obj.animateBy === 'letter') {
      const idxs = [...obj.text].map((c, i) => (c === ' ' ? -1 : i)).filter((i) => i >= 0);
      idxs.forEach((ci, k) => steps.push({ objId: obj.id, letter: ci, withPrev: s.withPrevious && k === 0 }));
    } else {
      steps.push({ objId: obj.id, letter: null, withPrev: s.withPrevious });
    }
  }
  return steps;
};

// Timeline: array per frame { litGroups, blink } where blink is null | true | false.
// Frame 0 is the base state (animated objects off, non-animated lit). Each new
// group of steps occupies one frame; `withPrevious` steps join the current group.
// A pause freezes the state for N frames, and the next step always starts a new
// group afterwards (you can't "join previous" across a pause).
export const computeTimeline = (project) => {
  const steps = expandSteps(project);
  const tl = [{ litGroups: 0, blink: null }];
  let curGroup = -1;
  let lastWasPause = false;
  for (const s of steps) {
    if (s.pause) {
      lastWasPause = true;
      for (let i = 0; i < s.pause; i++) tl.push({ litGroups: curGroup + 1, blink: null });
      continue;
    }
    const joinsPrev = s.withPrev && !lastWasPause && curGroup >= 0;
    lastWasPause = false;
    if (!joinsPrev) {
      curGroup++;
      tl.push({ litGroups: curGroup + 1, blink: null });
    }
    s.groupId = curGroup;
  }
  const blinkFrames = project.global.blinkEnabled ? project.global.blinkCount * 2 : 0;
  for (let i = 1; i <= blinkFrames; i++) tl.push({ litGroups: 0, blink: i % 2 === 1 });
  return { steps, timeline: tl, totalFrames: tl.length };
};

// lit map for a frame: objId -> 'lit' | 'off' | Set(charIdx)
export const litMapFor = (project, timelineData, frameNum) => {
  const fr = timelineData.timeline[frameNum % timelineData.totalFrames];
  const map = new Map();
  const blinking = fr.blink !== null;
  const litAll = fr.blink === true;
  for (const s of timelineData.steps) {
    if (s.pause) continue;
    const lit = blinking ? litAll : s.groupId < fr.litGroups;
    const cur = map.get(s.objId);
    if (s.letter === null) {
      if (lit || cur === undefined) map.set(s.objId, lit ? 'lit' : 'off');
    } else {
      let set = cur instanceof Set ? cur : new Set();
      if (lit) set.add(s.letter);
      map.set(s.objId, set);
    }
  }
  return map;
};

// ---- Drawing ---------------------------------------------------------------

const strokeGlow = (ctx, obj, color, glow) => {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let j = 3; j > 0; j--) {
    const w = obj.strokeWidth - j;
    if (w <= 0) continue;
    ctx.shadowBlur = j * (glow / 3);
    ctx.shadowColor = color;
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.stroke();
  }
  ctx.shadowBlur = glow;
  ctx.shadowColor = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = obj.strokeWidth;
  ctx.stroke();
};

export const drawObject = (ctx, obj, litState, offColor) => {
  ctx.save();
  applyTransform(ctx, obj);
  if (obj.type === 'text') {
    const lay = textLayout(obj);
    ctx.font = fontOf(obj);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    lay.chars.forEach((c, i) => {
      const lit = litState === 'lit' || (litState instanceof Set && litState.has(i));
      ctx.save();
      if (lit) {
        for (let j = 3; j > 0; j--) {
          const w = (obj.strokeWidth - 2) - j;
          if (w <= 0) continue;
          ctx.shadowBlur = j * (obj.glowWidth / 3);
          ctx.shadowColor = obj.color;
          ctx.strokeStyle = obj.color;
          ctx.lineWidth = w;
          ctx.strokeText(c, lay.centers[i], 0);
        }
        ctx.shadowBlur = obj.glowWidth;
        ctx.shadowColor = obj.color;
        ctx.fillStyle = obj.color;
        ctx.fillText(c, lay.centers[i], 0);
      } else {
        ctx.shadowBlur = 0;
        ctx.fillStyle = offColor;
        if (obj.strokeWidth > 0) {
          ctx.strokeStyle = offColor;
          ctx.lineWidth = obj.strokeWidth;
          ctx.strokeText(c, lay.centers[i], 0);
        }
        ctx.fillText(c, lay.centers[i], 0);
      }
      ctx.restore();
    });
  } else {
    if (obj.type === 'path') pathBuild(ctx, obj);
    else {
      ctx.beginPath();
      obj.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    }
    if (litState === 'lit') {
      strokeGlow(ctx, obj, obj.color, obj.glowWidth);
    } else {
      ctx.shadowBlur = 0;
      ctx.strokeStyle = offColor;
      ctx.lineWidth = obj.strokeWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
  }
  ctx.restore();
};

export const drawLayer = (ctx, layer, project, litMap) => {
  const off = document.createElement('canvas');
  off.width = ctx.canvas.width;
  off.height = ctx.canvas.height;
  const octx = off.getContext('2d');
  for (const obj of layer.objects) {
    let state = 'lit';
    if (litMap) {
      const s = litMap.get(obj.id);
      state = obj.animated ? (s === undefined ? 'off' : s) : 'lit';
    }
    drawObject(octx, obj, state, project.global.offColor);
  }
  ctx.save();
  ctx.globalAlpha = layer.opacity;
  ctx.drawImage(off, 0, 0);
  ctx.restore();
};

export const drawFrame = (ctx, project, frameNum, timelineData, opts = {}) => {
  const { width, height } = project.canvas;
  ctx.clearRect(0, 0, width, height);
  const litMap = opts.allLit ? null : litMapFor(project, timelineData, frameNum);
  for (const layer of project.layers) {
    if (!layer.visible) continue;
    drawLayer(ctx, layer, project, litMap);
  }
};

// Layer thumbnail: objects drawn lit, fit into w x h.
export const layerThumb = (layer, project, w = 48, h = 36) => {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  const scale = Math.min(w / project.canvas.width, h / project.canvas.height);
  ctx.save();
  ctx.translate((w - project.canvas.width * scale) / 2, (h - project.canvas.height * scale) / 2);
  ctx.scale(scale, scale);
  const off = document.createElement('canvas');
  off.width = project.canvas.width;
  off.height = project.canvas.height;
  const octx = off.getContext('2d');
  for (const obj of layer.objects) drawObject(octx, obj, 'lit', project.global.offColor);
  ctx.globalAlpha = layer.opacity;
  ctx.drawImage(off, 0, 0);
  ctx.restore();
  return c;
};
