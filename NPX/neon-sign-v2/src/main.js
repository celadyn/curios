import './index.css';
import {
  defaultProject, clone, serialize, deserialize, findObject, newLayer, newId,
  History, PRESETS, CANVAS_MIN, CANVAS_MAX,
} from './model.js';
import { computeTimeline, drawFrame, textLayout } from './render.js';
import { Tools, localToCanvas } from './tools.js';
import { initPanels, refreshPanels } from './panels.js';
import { downloadPng, exportAnimatedApng, exportAnimatedWebP, exportFramesZip } from './export.js';

const $ = (id) => document.getElementById(id);
const SAVE_KEY = 'neonSignV2Project';

const app = {
  project: defaultProject(),
  selection: { objId: null, layerId: null },
  tool: 'select',
  frame: 0,
  isAnimating: true,
  history: new History(),
  canvas: $('mainCanvas'),
  tools: null,
  timelineData: null,
  isExporting: false,
  statusMessage: '',
};

// ---- Core mutation ---------------------------------------------------------

let saveTimer = null;
const autosave = () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    localStorage.setItem(SAVE_KEY, serialize(app.project));
  }, 300);
};

app.commit = (mutator, opts = {}) => {
  app.history.push(serialize(app.project), opts.coalesce || null);
  mutator();
  app.timelineData = null;
  autosave();
  app.draw();
  app.refreshPanels();
};

app.selectObject = (objId) => {
  app.selection.objId = objId;
  const f = objId ? findObject(app.project, objId) : null;
  if (f) app.selection.layerId = f.layer.id;
  else if (app.selection.layerId && !app.project.layers.some((l) => l.id === app.selection.layerId)) {
    app.selection.layerId = null;
  }
  app.tools.closeInlineEditor();
  app.refreshPanels();
  app.draw();
};

app.selectLayer = (layerId) => {
  app.selection.layerId = layerId;
  const l = app.project.layers.find((x) => x.id === layerId);
  app.selection.objId = l && l.objects.length === 1 ? l.objects[0].id : null;
  app.refreshPanels();
  app.draw();
};

app.setTool = (t) => {
  if (app.tools.draft && t !== 'line') app.tools.finishDraft();
  if (app.tools.anchorEdit) app.tools.exitAnchorEdit();
  app.tool = t;
  app.refreshPanels();
};

app.addObject = (obj, toSelectedLayer = false) => {
  app.commit(() => {
    const selLayer = app.project.layers.find((l) => l.id === app.selection.layerId);
    if (toSelectedLayer && selLayer) {
      selLayer.objects.push(obj);
    } else {
      const layer = newLayer([obj], `Layer ${app.project.layers.length + 1}`);
      app.project.layers.push(layer);
      app.selection.layerId = layer.id;
    }
    if (obj.animated) app.project.animOrder.push({ objId: obj.id, withPrevious: false });
  });
};

app.newLayer = () => {
  app.commit(() => {
    const layer = newLayer([], `Layer ${app.project.layers.length + 1}`);
    app.project.layers.push(layer);
    app.selection.layerId = layer.id;
    app.selection.objId = null;
  });
};

app.copyLayer = () => {
  const src = app.project.layers.find((l) => l.id === app.selection.layerId);
  if (!src) return;
  app.commit(() => {
    const copies = src.objects.map((o) => {
      const cp = clone(o);
      cp.id = newId();
      cp.x += 12;
      cp.y += 12;
      return cp;
    });
    const nl = newLayer(copies, `${src.name} copy`);
    app.project.layers.splice(app.project.layers.indexOf(src) + 1, 0, nl);
    app.selection.layerId = nl.id;
    app.selection.objId = null;
    for (const cp of copies) {
      if (cp.animated) app.project.animOrder.push({ objId: cp.id, withPrevious: false });
    }
  });
};

app.deleteObject = (objId) => {
  app.commit(() => {
    const f = findObject(app.project, objId);
    if (!f) return;
    f.layer.objects.splice(f.index, 1);
    if (!f.layer.objects.length) {
      app.project.layers.splice(app.project.layers.indexOf(f.layer), 1);
    }
    app.project.animOrder = app.project.animOrder.filter(
      (s) => s.type === 'pause' || s.objId !== objId,
    );
  });
  if (app.selection.objId === objId) {
    app.selection.objId = null;
    app.refreshPanels();
  }
};

app.setAnimated = (objId, val) => {
  app.commit(() => {
    const f = findObject(app.project, objId);
    if (!f) return;
    f.object.animated = val;
    app.project.animOrder = app.project.animOrder.filter(
      (s) => s.type === 'pause' || s.objId !== objId,
    );
    if (val) app.project.animOrder.push({ objId, withPrevious: false });
  });
};

app.insertPause = () => {
  app.commit(() => {
    let idx = app.project.animOrder.length;
    if (app.selection.objId) {
      const i = app.project.animOrder.findIndex((s) => s.objId === app.selection.objId);
      if (i >= 0) idx = i + 1;
    }
    app.project.animOrder.splice(idx, 0, { type: 'pause', frames: 2 });
  });
};

app.explodeText = (objId) => {
  const f = findObject(app.project, objId);
  if (!f || f.object.type !== 'text') return;
  const src = f.object;
  const lay = textLayout(src);
  const letters = [];
  lay.chars.forEach((c, i) => {
    if (c === ' ') return;
    const pos = localToCanvas(src, lay.centers[i], 0);
    letters.push({
      id: null, type: 'text',
      x: pos.x, y: pos.y, rotation: src.rotation,
      scaleX: src.scaleX, scaleY: src.scaleY,
      color: src.color, glowWidth: src.glowWidth, strokeWidth: src.strokeWidth,
      animated: src.animated, text: c, fontFamily: src.fontFamily,
      fontWeight: src.fontWeight, letterSpacing: 1, animateBy: 'all',
      fontSize: src.fontSize,
    });
  });
  if (!letters.length) return;
  app.commit(() => {
    const layerIdx = app.project.layers.indexOf(f.layer);
    f.layer.objects.splice(f.index, 1);
    const newIds = [];
    for (const l of letters) {
      l.id = `o${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      newIds.push(l.id);
    }
    if (f.layer.objects.length) {
      const nl = newLayer(letters, `${src.text || 'Text'} letters`);
      app.project.layers.splice(layerIdx + 1, 0, nl);
    } else {
      f.layer.objects = letters;
      f.layer.name = `${src.text || 'Text'} letters`;
    }
    // Replace the source's anim steps with one step per letter, in order.
    const steps = app.project.animOrder;
    const at = steps.findIndex((s) => s.objId === objId);
    const replacement = src.animated
      ? newIds.map((id, k) => ({ objId: id, withPrevious: k > 0 ? false : (at >= 0 ? !!steps[at].withPrevious : false) }))
      : [];
    if (at >= 0) steps.splice(at, 1, ...replacement);
    else steps.push(...replacement);
    if (!src.animated) {
      // Letters are non-animated: nothing added to animOrder.
    }
    app.selection.objId = null;
    app.selection.layerId = f.layer.id;
  });
};

// ---- Undo / redo -----------------------------------------------------------

app.undo = () => {
  const json = app.history.undo(serialize(app.project));
  if (json) app.loadProject(deserialize(json) || app.project, { keepSelection: false });
};
app.redo = () => {
  const json = app.history.redo(serialize(app.project));
  if (json) app.loadProject(deserialize(json) || app.project, { keepSelection: false });
};

// ---- Project load / save ---------------------------------------------------

const ensureAnimOrder = () => {
  const ids = new Set(app.project.animOrder.filter((s) => s.type !== 'pause').map((s) => s.objId));
  for (const layer of app.project.layers) {
    for (const o of layer.objects) {
      if (o.animated && !ids.has(o.id)) {
        app.project.animOrder.push({ objId: o.id, withPrevious: false });
      }
    }
  }
};

app.loadProject = (project, { keepSelection = false } = {}) => {
  app.project = project;
  ensureAnimOrder();
  if (!keepSelection) {
    app.selection.objId = null;
    app.selection.layerId = app.project.layers[app.project.layers.length - 1]?.id || null;
  }
  app.timelineData = null;
  app.frame = 0;
  if (app.tools) { app.tools.draft = null; app.tools.exitAnchorEdit(); app.tools.closeInlineEditor(); }
  autosave();
  app.restartTimer();
  app.refreshPanels();
  app.draw();
};

const saveProjectFile = () => {
  const blob = new Blob([JSON.stringify(app.project, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'neon-sign-project.json';
  a.click();
  URL.revokeObjectURL(a.href);
};

// ---- Rendering -------------------------------------------------------------

app.draw = () => {
  const canvas = app.canvas;
  const { width, height } = app.project.canvas;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!app.timelineData) app.timelineData = computeTimeline(app.project);
  drawFrame(ctx, app.project, app.frame, app.timelineData);
  if (app.tools) app.tools.drawOverlay(ctx);
  for (const pc of [$('preview128'), $('preview64'), $('preview32')]) {
    const size = pc.width;
    const pctx = pc.getContext('2d');
    pctx.clearRect(0, 0, size, size);
    pctx.imageSmoothingEnabled = true;
    pctx.imageSmoothingQuality = 'high';
    pctx.drawImage(canvas, 0, 0, size, size);
  }
};

app.refreshPanels = () => refreshPanels(app);

let timerId = null;
app.restartTimer = () => {
  if (timerId !== null) { clearInterval(timerId); timerId = null; }
  if (app.isAnimating) {
    timerId = setInterval(() => {
      const total = app.timelineData ? app.timelineData.totalFrames : computeTimeline(app.project).totalFrames;
      app.frame = (app.frame + 1) % Math.max(1, total);
      app.draw();
    }, app.project.global.animationSpeed);
  }
};

// ---- Global controls -------------------------------------------------------

const g = (key, val) => app.commit(() => { app.project.global[key] = val; });
const c = (key, val) => app.commit(() => { app.project.canvas[key] = val; });

$('ctl-preset').addEventListener('change', (e) => {
  const v = e.target.value;
  app.commit(() => {
    app.project.canvas.preset = v;
    if (PRESETS[v]) {
      app.project.canvas.width = PRESETS[v].width;
      app.project.canvas.height = PRESETS[v].height;
    }
  });
});
$('ctl-width').addEventListener('change', (e) => c('width', Math.min(CANVAS_MAX, Math.max(CANVAS_MIN, Number(e.target.value) || 400))));
$('ctl-height').addEventListener('change', (e) => c('height', Math.min(CANVAS_MAX, Math.max(CANVAS_MIN, Number(e.target.value) || 400))));
$('ctl-animSpeed').addEventListener('input', (e) => {
  $('lbl-animSpeed').textContent = e.target.value;
  g('animationSpeed', Number(e.target.value));
  app.restartTimer();
});
$('ctl-offColor').addEventListener('input', (e) => { $('ctl-offColorText').value = e.target.value; g('offColor', e.target.value); });
$('ctl-offColorText').addEventListener('input', (e) => { $('ctl-offColor').value = e.target.value; g('offColor', e.target.value); });
$('ctl-blink').addEventListener('change', (e) => g('blinkEnabled', e.target.checked));
$('ctl-blinkCount').addEventListener('change', (e) => g('blinkCount', Math.max(1, Math.min(10, Number(e.target.value) || 3))));

$('btnAnim').addEventListener('click', () => {
  app.isAnimating = !app.isAnimating;
  app.restartTimer();
  app.refreshPanels();
});
$('btnUndo').addEventListener('click', () => app.undo());
$('btnRedo').addEventListener('click', () => app.redo());
$('btnReset').addEventListener('click', () => {
  if (window.confirm('Clear the canvas and reset all settings?')) {
    app.loadProject(defaultProject());
    app.history.push(serialize(app.project));
  }
});
$('btnSave').addEventListener('click', saveProjectFile);
$('btnLoad').addEventListener('click', () => $('fileInput').click());
$('fileInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const text = await file.text();
  const p = deserialize(text);
  if (p) {
    app.history.push(serialize(app.project));
    app.loadProject(p);
  } else {
    alert('Could not load that file.');
  }
  e.target.value = '';
});

const refreshExportButtons = () => {
  $('btnExport').disabled = app.isExporting;
  $('lbl-btnExport').textContent = app.isExporting ? app.statusMessage || 'Exporting...' : 'Export';
};

$('btnDownload').addEventListener('click', () => downloadPng(app.canvas));
$('btnExport').addEventListener('click', async () => {
  app.isExporting = true;
  app.statusMessage = '';
  refreshExportButtons();
  const onStatus = (m) => { app.statusMessage = m; refreshExportButtons(); };
  const format = $('ctl-format').value;
  const sizeRaw = $('ctl-size').value;
  const size = sizeRaw === 'native' ? 'native' : Number(sizeRaw);
  try {
    const project = clone(app.project);
    if (format === 'apng') await exportAnimatedApng(project, size);
    else if (format === 'webp') await exportAnimatedWebP(project, size, onStatus);
    else await exportFramesZip(project, size, onStatus);
  } catch (err) {
    console.error(err);
    alert('Export failed. Check console.');
  } finally {
    app.isExporting = false;
    app.statusMessage = '';
    refreshExportButtons();
  }
});

// ---- Keyboard --------------------------------------------------------------

// We own all dragging: suppress every native drag start and any text/image
// selection outside form fields.
document.addEventListener('dragstart', (e) => e.preventDefault());
document.addEventListener('selectstart', (e) => {
  if (!e.target.closest('input, textarea, [contenteditable]')) e.preventDefault();
});

window.addEventListener('keydown', (e) => {
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) app.redo(); else app.undo();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
    e.preventDefault();
    app.redo();
    return;
  }
  if (e.key === 'Escape') { app.tools.onEscape(); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (app.tools.anchorEdit) app.tools.deleteSelectedAnchor();
    else if (app.selection.objId) app.deleteObject(app.selection.objId);
    return;
  }
  const k = e.key.toLowerCase();
  if (k === 'v') app.setTool('select');
  else if (k === 't') app.setTool('text');
  else if (k === 'l') app.setTool('line');
  else if (k === 'p') app.setTool('pencil');
});

// ---- Init ------------------------------------------------------------------

const saved = (() => {
  try { return deserialize(localStorage.getItem(SAVE_KEY) || 'null'); } catch { return null; }
})();

initPanels(app);
app.tools = new Tools(app);
app.loadProject(saved || defaultProject());
