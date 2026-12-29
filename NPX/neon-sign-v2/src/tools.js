import {
  newTextObject, newPathObject, newPencilObject, findObject,
} from './model.js';
import {
  objectLocalBBox, toLocal, toFrame, hitObject, bezierPtsSafe, pathDist,
} from './render.js';

const HANDLE = 8;
const HIT_TOL = 7;

const canvasPos = (canvas, e) => {
  const r = canvas.getBoundingClientRect();
  return {
    x: (e.clientX - r.left) * (canvas.width / r.width),
    y: (e.clientY - r.top) * (canvas.height / r.height),
  };
};

export const localToCanvas = (obj, lx, ly) => {
  const rad = (obj.rotation * Math.PI) / 180;
  const sx = lx * obj.scaleX, sy = ly * obj.scaleY;
  return {
    x: obj.x + sx * Math.cos(rad) - sy * Math.sin(rad),
    y: obj.y + sx * Math.sin(rad) + sy * Math.cos(rad),
  };
};

// Handle positions for selected object (canvas space).
export const getHandles = (obj) => {
  const bb = objectLocalBBox(obj);
  const { x, y, w, h } = bb;
  const pts = {
    tl: localToCanvas(obj, x, y), tr: localToCanvas(obj, x + w, y),
    br: localToCanvas(obj, x + w, y + h), bl: localToCanvas(obj, x, y + h),
    mt: localToCanvas(obj, x + w / 2, y), mr: localToCanvas(obj, x + w, y + h / 2),
    mb: localToCanvas(obj, x + w / 2, y + h), ml: localToCanvas(obj, x, y + h / 2),
  };
  // Rotation handle: above top-mid, pushed out in the object's up direction.
  const rad = ((obj.rotation - 90) * Math.PI) / 180;
  pts.rot = { x: pts.mt.x + Math.cos(rad) * 24, y: pts.mt.y + Math.sin(rad) * 24 };
  return pts;
};

const HANDLE_KEYS = ['tl', 'tr', 'br', 'bl', 'mt', 'mr', 'mb', 'ml', 'rot'];
const near = (a, b, tol) => Math.hypot(a.x - b.x, a.y - b.y) <= tol;

// Pick the resize cursor matching the handle's direction from object center.
const resizeCursor = (obj, handlePos) => {
  let deg = (Math.atan2(handlePos.y - obj.y, handlePos.x - obj.x) * 180) / Math.PI;
  deg = ((deg % 180) + 180) % 180;
  if (deg < 22.5 || deg >= 157.5) return 'ew-resize';
  if (deg < 67.5) return 'nwse-resize';
  if (deg < 112.5) return 'ns-resize';
  return 'nesw-resize';
};

export class Tools {
  constructor(app) {
    this.app = app;
    this.drag = null;          // {mode, handle, start, startObj, moved}
    this.draft = null;         // line tool anchors [{x,y,hIn,hOut,smooth}]
    this.pencilPts = null;
    this.cursor = null;        // last pointer pos, for previews
    this.anchorEdit = null;    // objId being anchor-edited
    this.selAnchor = -1;
    this.inlineInput = null;
    canvasListeners(this);
  }

  get canvas() { return this.app.canvas; }

  selected() {
    if (!this.app.selection.objId) return null;
    const f = findObject(this.app.project, this.app.selection.objId);
    return f ? f.object : null;
  }

  hitTest(px, py) {
    const p = this.app.project;
    for (let i = p.layers.length - 1; i >= 0; i--) {
      const layer = p.layers[i];
      if (!layer.visible) continue;
      for (let j = layer.objects.length - 1; j >= 0; j--) {
        const obj = layer.objects[j];
        if (hitObject(obj, px, py)) return obj;
      }
    }
    return null;
  }

  onDown(e) {
    const p = canvasPos(this.canvas, e);
    this.cursor = p;
    const tool = this.app.tool;
    this.canvas.setPointerCapture(e.pointerId);

    if (this.anchorEdit) return this.anchorDown(p);
    if (tool === 'text') return this.textDown(p, e);
    if (tool === 'line') return this.lineDown(p);
    if (tool === 'pencil') {
      this.pencilPts = [{ x: p.x, y: p.y }];
      return;
    }
    // select tool
    const sel = this.selected();
    if (sel) {
      const hs = getHandles(sel);
      for (const k of HANDLE_KEYS) {
        if (near(hs[k], p, HANDLE)) {
          const kind = k === 'rot' ? 'rotate'
            : (k === 'ml' || k === 'mr') ? 'scale-x'
            : (k === 'mt' || k === 'mb') ? 'scale-y' : 'scale-xy';
          this.drag = { mode: kind, handle: k, start: p, startObj: JSON.parse(JSON.stringify(sel)), moved: false };
          return;
        }
      }
    }
    const hit = this.hitTest(p.x, p.y);
    if (hit) {
      this.app.selectObject(hit.id);
      this.drag = { mode: 'move', start: p, startObj: JSON.parse(JSON.stringify(hit)), moved: false };
    } else {
      this.app.selectObject(null);
      this.drag = { mode: 'nothing' };
    }
  }

  onMove(e) {
    const p = canvasPos(this.canvas, e);
    this.cursor = p;
    if (this.pencilPts) {
      const last = this.pencilPts[this.pencilPts.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) >= 2) this.pencilPts.push({ x: p.x, y: p.y });
      this.app.draw();
      return;
    }
    if (this.anchorEdit) return this.anchorMove(p);
    if (this.draft) { this.app.draw(); return; }
    if (!this.drag) {
      this.updateCursor(p);
      return;
    }
    const d = this.drag;
    const app = this.app;
    const f = findObject(app.project, d.startObj.id);
    if (!f) return;
    const obj = f.object;
    const s = d.startObj;
    if (d.mode === 'move') {
      d.moved = true;
      app.commit(() => { obj.x = s.x + p.x - d.start.x; obj.y = s.y + p.y - d.start.y; },
        { coalesce: 'move' + obj.id, deferHistory: true });
    } else if (d.mode === 'rotate') {
      d.moved = true;
      const a0 = Math.atan2(d.start.y - s.y, d.start.x - s.x);
      const a1 = Math.atan2(p.y - s.y, p.x - s.x);
      let deg = s.rotation + ((a1 - a0) * 180) / Math.PI;
      if (e.shiftKey) deg = Math.round(deg / 15) * 15;
      app.commit(() => { obj.rotation = Math.max(-180, Math.min(180, deg)); },
        { coalesce: 'rot' + obj.id, deferHistory: true });
    } else if (d.mode.startsWith('scale')) {
      d.moved = true;
      const f0 = toFrame(s, d.start.x, d.start.y);
      const f1 = toFrame(s, p.x, p.y);
      app.commit(() => {
        if (d.mode === 'scale-xy') {
          const l0 = Math.hypot(f0.x, f0.y) || 1;
          const k = Math.hypot(f1.x, f1.y) / l0;
          obj.scaleX = clampScale(s.scaleX * k);
          obj.scaleY = clampScale(s.scaleY * k);
        } else if (d.mode === 'scale-x') {
          const k = Math.abs(f0.x) < 1 ? 1 : f1.x / f0.x;
          obj.scaleX = clampScale(s.scaleX * k);
        } else {
          const k = Math.abs(f0.y) < 1 ? 1 : f1.y / f0.y;
          obj.scaleY = clampScale(s.scaleY * k);
        }
      }, { coalesce: 'scale' + obj.id, deferHistory: true });
    }
  }

  onUp(e) {
    const p = canvasPos(this.canvas, e);
    if (this.pencilPts) {
      const pts = this.pencilPts;
      this.pencilPts = null;
      if (pts.length >= 2) {
        const cx = pts.reduce((a, q) => a + q.x, 0) / pts.length;
        const cy = pts.reduce((a, q) => a + q.y, 0) / pts.length;
        const obj = newPencilObject(pts.map((q) => ({ x: q.x - cx, y: q.y - cy })));
        obj.x = cx; obj.y = cy;
        this.app.addObject(obj, e.shiftKey);
      }
      this.app.setTool('select');
      return;
    }
    if (this.anchorEdit) { this.anchorDrag = null; this.app.history.endCoalesce(); return; }
    if (this.draft) {
      // If pointer moved enough during down, treat as handle drag on new anchor.
      const a = this.draft[this.draft.length - 1];
      if (a && this.lineDownAt) {
        const dx = p.x - this.lineDownAt.x, dy = p.y - this.lineDownAt.y;
        if (Math.hypot(dx, dy) > 4) {
          a.hOut = { x: dx, y: dy };
          a.hIn = { x: -dx, y: -dy };
          a.smooth = true;
        }
      }
      this.lineDownAt = null;
      this.app.draw();
      return;
    }
    if (this.drag) { this.app.history.endCoalesce(); this.drag = null; }
  }

  onDblClick(e) {
    const p = canvasPos(this.canvas, e);
    const hit = this.hitTest(p.x, p.y);
    if (!hit) return;
    this.app.selectObject(hit.id);
    if (hit.type === 'text') this.openInlineEditor(hit);
    else if (hit.type === 'path') this.enterAnchorEdit(hit.id);
  }

  onContextMenu(e) {
    if (this.draft) {
      e.preventDefault();
      this.finishDraft();
    }
  }

  updateCursor(p) {
    const sel = this.selected();
    let c = 'default';
    if (this.app.tool === 'select') {
      if (sel) {
        const hs = getHandles(sel);
        const key = HANDLE_KEYS.find((k) => near(hs[k], p, HANDLE));
        if (key === 'rot') c = 'grab';
        else if (key) c = resizeCursor(sel, hs[key]);
        else if (this.hitTest(p.x, p.y)) c = 'move';
      } else if (this.hitTest(p.x, p.y)) c = 'move';
    } else {
      c = 'crosshair';
    }
    this.canvas.style.cursor = c;
  }

  // ---- Text tool ----
  textDown(p, e) {
    const obj = newTextObject(p.x, p.y, '');
    this.app.addObject(obj, e.shiftKey);
    this.app.selectObject(obj.id);
    this.app.setTool('select');
    this.openInlineEditor(findObject(this.app.project, obj.id).object, true);
  }

  openInlineEditor(obj, isNew = false) {
    this.closeInlineEditor(false);
    const wrap = this.canvas.parentElement;
    const input = document.createElement('input');
    input.type = 'text';
    input.value = obj.text;
    const rect = this.canvas.getBoundingClientRect();
    const k = rect.width / this.canvas.width;
    input.className = 'absolute z-30 bg-gray-800 border border-cyan-400 text-white px-2 py-1 rounded text-center outline-none';
    input.style.left = `${obj.x * k}px`;
    input.style.top = `${(obj.y - (obj.fontSize * obj.scaleY) / 2 - 6) * k}px`;
    input.style.transform = 'translateX(-50%)';
    input.style.minWidth = '80px';
    input.style.font = `${obj.fontWeight} ${Math.max(12, obj.fontSize * obj.scaleY * k)}px ${obj.fontFamily}`;
    wrap.appendChild(input);
    this.inlineInput = input;
    this.inlineObjId = obj.id;
    this.inlineIsNew = isNew;
    input.focus();
    input.select();
    let done = false;
    const commit = () => {
      if (done) return;
      done = true;
      const val = input.value;
      this.inlineInput = null;
      this.inlineObjId = null;
      this.inlineCommit = null;
      input.remove();
      const f = findObject(this.app.project, obj.id);
      if (!f) return;
      if (val.trim() === '') {
        this.app.deleteObject(obj.id);
      } else {
        this.app.commit(() => { f.object.text = val; });
      }
    };
    this.inlineCommit = commit;
    input.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter' || ev.key === 'Escape') { ev.preventDefault(); commit(); }
    });
    input.addEventListener('blur', commit, { once: true });
  }

  // Clicking elsewhere / changing selection commits whatever was typed.
  closeInlineEditor() {
    if (this.inlineCommit) this.inlineCommit();
    this.inlineCommit = null;
  }

  // ---- Line tool ----
  lineDown(p) {
    if (!this.draft) this.draft = [];
    if (this.draft.length >= 3) {
      const first = this.draft[0];
      if (near(first, p, 10)) { this.finishDraft(true); return; }
    }
    this.draft.push({ x: p.x, y: p.y, hIn: { x: 0, y: 0 }, hOut: { x: 0, y: 0 }, smooth: false });
    this.lineDownAt = p;
    this.app.draw();
  }

  finishDraft(close = false) {
    if (this.draft && this.draft.length >= 2) {
      const cx = this.draft.reduce((a, q) => a + q.x, 0) / this.draft.length;
      const cy = this.draft.reduce((a, q) => a + q.y, 0) / this.draft.length;
      const anchors = this.draft.map((a) => ({
        x: a.x - cx, y: a.y - cy, hIn: a.hIn, hOut: a.hOut, smooth: a.smooth,
      }));
      const obj = newPathObject(anchors, close);
      obj.x = cx; obj.y = cy;
      this.app.addObject(obj, false);
      this.app.selectObject(obj.id);
    }
    this.draft = null;
    this.app.setTool('select');
    this.app.draw();
  }

  cancelDraft() {
    this.draft = null;
    this.app.setTool('select');
    this.app.draw();
  }

  // ---- Anchor edit mode ----
  enterAnchorEdit(objId) {
    this.anchorEdit = objId;
    this.selAnchor = -1;
    this.app.refreshPanels();
    this.app.draw();
  }

  exitAnchorEdit() {
    this.anchorEdit = null;
    this.selAnchor = -1;
    this.app.refreshPanels();
    this.app.draw();
  }

  anchorDown(p) {
    const f = findObject(this.app.project, this.anchorEdit);
    if (!f) { this.exitAnchorEdit(); return; }
    const obj = f.object;
    // Check handles of selected anchor first.
    if (this.selAnchor >= 0 && obj.anchors[this.selAnchor]) {
      const a = obj.anchors[this.selAnchor];
      for (const which of ['hIn', 'hOut']) {
        const hp = localToCanvas(obj, a.x + a[which].x, a.y + a[which].y);
        if (near(hp, p, HIT_TOL)) {
          this.anchorDrag = { which };
          return;
        }
      }
    }
    for (let i = 0; i < obj.anchors.length; i++) {
      const ap = localToCanvas(obj, obj.anchors[i].x, obj.anchors[i].y);
      if (near(ap, p, HIT_TOL)) {
        this.selAnchor = i;
        this.anchorDrag = { which: 'anchor' };
        this.app.refreshPanels();
        return;
      }
    }
    // Insert on segment.
    const l = toLocal(obj, p.x, p.y);
    if (pathDist(obj, l.x, l.y) <= HIT_TOL) {
      this.app.commit(() => {
        const idx = this.bestSegment(obj, l.x, l.y);
        obj.anchors.splice(idx + 1, 0, { x: l.x, y: l.y, hIn: { x: 0, y: 0 }, hOut: { x: 0, y: 0 }, smooth: false });
        this.selAnchor = idx + 1;
      });
      this.app.refreshPanels();
      return;
    }
    this.selAnchor = -1;
    this.app.refreshPanels();
  }

  bestSegment(obj, px, py) {
    let best = Infinity, idx = 0;
    const a = obj.anchors;
    for (let i = 0; i < a.length - 1; i++) {
      const pts = bezierPtsSafe(a[i], a[i + 1]);
      for (let j = 0; j < pts.length - 1; j++) {
        const d = dist2seg(px, py, pts[j], pts[j + 1]);
        if (d < best) { best = d; idx = i; }
      }
    }
    if (obj.closed && a.length > 2) {
      const pts = bezierPtsSafe(a[a.length - 1], a[0]);
      for (let j = 0; j < pts.length - 1; j++) {
        const d = dist2seg(px, py, pts[j], pts[j + 1]);
        if (d < best) { best = d; idx = a.length - 1; }
      }
    }
    return idx;
  }

  anchorMove(p) {
    if (!this.anchorDrag) return;
    const f = findObject(this.app.project, this.anchorEdit);
    if (!f || !f.object.anchors[this.selAnchor]) return;
    const obj = f.object;
    const a = obj.anchors[this.selAnchor];
    const l = toLocal(obj, p.x, p.y);
    if (this.anchorDrag.which === 'anchor') {
      this.app.commit(() => { a.x = l.x; a.y = l.y; },
        { coalesce: 'amove', deferHistory: true });
    } else {
      const w = this.anchorDrag.which;
      this.app.commit(() => {
        a[w] = { x: l.x - a.x, y: l.y - a.y };
        if (a.smooth) {
          const other = w === 'hIn' ? 'hOut' : 'hIn';
          a[other] = { x: -a[w].x, y: -a[w].y };
        }
      }, { coalesce: 'ahandle', deferHistory: true });
    }
    this.app.draw();
  }

  deleteSelectedAnchor() {
    const f = findObject(this.app.project, this.anchorEdit);
    if (!f || this.selAnchor < 0) return;
    const obj = f.object;
    if (obj.anchors.length <= 2) return;
    this.app.commit(() => { obj.anchors.splice(this.selAnchor, 1); });
    this.selAnchor = -1;
    this.app.refreshPanels();
  }

  toggleSelectedAnchorSmooth() {
    const f = findObject(this.app.project, this.anchorEdit);
    if (!f || this.selAnchor < 0) return;
    const a = f.object.anchors[this.selAnchor];
    this.app.commit(() => {
      a.smooth = !a.smooth;
      if (a.smooth) a.hIn = { x: -a.hOut.x, y: -a.hOut.y };
    });
    this.app.refreshPanels();
  }

  // Esc routing: returns true if handled.
  onEscape() {
    if (this.inlineInput) { this.closeInlineEditor(); return true; }
    if (this.anchorEdit) { this.exitAnchorEdit(); return true; }
    if (this.draft) { this.finishDraft(); return true; }
    if (this.app.selection.objId) { this.app.selectObject(null); return true; }
    return false;
  }

  // ---- Overlay drawing ----
  drawOverlay(ctx) {
    const sel = this.selected();
    if (sel && !this.inlineInput) this.drawSelection(ctx, sel);
    if (this.draft) this.drawDraft(ctx);
    if (this.anchorEdit) this.drawAnchors(ctx);
  }

  drawSelection(ctx, obj) {
    const hs = getHandles(obj);
    ctx.save();
    ctx.strokeStyle = '#22d3ee';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(hs.tl.x, hs.tl.y);
    ctx.lineTo(hs.tr.x, hs.tr.y);
    ctx.lineTo(hs.br.x, hs.br.y);
    ctx.lineTo(hs.bl.x, hs.bl.y);
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);
    // rotation tether
    ctx.beginPath();
    ctx.moveTo(hs.mt.x, hs.mt.y);
    ctx.lineTo(hs.rot.x, hs.rot.y);
    ctx.stroke();
    for (const k of HANDLE_KEYS) {
      ctx.fillStyle = k === 'rot' ? '#f472b6' : '#22d3ee';
      ctx.beginPath();
      ctx.arc(hs[k].x, hs[k].y, HANDLE / 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.stroke();
    }
    ctx.restore();
  }

  drawDraft(ctx) {
    const a = this.draft;
    ctx.save();
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 2;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(a[0].x, a[0].y);
    for (let i = 0; i < a.length - 1; i++) {
      const p0 = a[i], p1 = a[i + 1];
      ctx.bezierCurveTo(p0.x + p0.hOut.x, p0.y + p0.hOut.y,
        p1.x + p1.hIn.x, p1.y + p1.hIn.y, p1.x, p1.y);
    }
    if (this.cursor && a.length) {
      const last = a[a.length - 1];
      ctx.bezierCurveTo(last.x + last.hOut.x, last.y + last.hOut.y,
        this.cursor.x, this.cursor.y, this.cursor.x, this.cursor.y);
    }
    ctx.stroke();
    ctx.fillStyle = '#22d3ee';
    for (const p of a) {
      ctx.beginPath();
      ctx.rect(p.x - 3, p.y - 3, 6, 6);
      ctx.fill();
    }
    ctx.restore();
  }

  drawAnchors(ctx) {
    const f = findObject(this.app.project, this.anchorEdit);
    if (!f) return;
    const obj = f.object;
    ctx.save();
    obj.anchors.forEach((a, i) => {
      const ap = localToCanvas(obj, a.x, a.y);
      const hi = localToCanvas(obj, a.x + a.hIn.x, a.y + a.hIn.y);
      const ho = localToCanvas(obj, a.x + a.hOut.x, a.y + a.hOut.y);
      if (i === this.selAnchor) {
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1;
        for (const [hp] of [[hi], [ho]]) {
          ctx.beginPath();
          ctx.moveTo(ap.x, ap.y);
          ctx.lineTo(hp.x, hp.y);
          ctx.stroke();
          ctx.fillStyle = '#f472b6';
          ctx.beginPath();
          ctx.arc(hp.x, hp.y, 4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.fillStyle = i === this.selAnchor ? '#22d3ee' : '#e2e8f0';
      ctx.strokeStyle = '#0f172a';
      ctx.beginPath();
      ctx.rect(ap.x - 4, ap.y - 4, 8, 8);
      ctx.fill();
      ctx.stroke();
    });
    ctx.restore();
  }
}

const clampScale = (v) => {
  const s = Math.sign(v) || 1;
  return s * Math.min(10, Math.max(0.05, Math.abs(v)));
};

const dist2seg = (px, py, p0, p1) => {
  const dx = p1.x - p0.x, dy = p1.y - p0.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - p0.x) * dx + (py - p0.y) * dy) / len2)) : 0;
  return Math.hypot(px - (p0.x + t * dx), py - (p0.y + t * dy));
};

const canvasListeners = (tools) => {
  const c = tools.app.canvas;
  c.addEventListener('pointerdown', (e) => {
    if (e.button === 2) return;
    // The text tool opens a focused inline input; the browser's default
    // pointerdown focus shift would blur it instantly and delete the object.
    if (tools.app.tool === 'text') e.preventDefault();
    tools.onDown(e);
  });
  c.addEventListener('pointermove', (e) => tools.onMove(e));
  c.addEventListener('pointerup', (e) => tools.onUp(e));
  c.addEventListener('dblclick', (e) => tools.onDblClick(e));
  c.addEventListener('contextmenu', (e) => tools.onContextMenu(e));
};
