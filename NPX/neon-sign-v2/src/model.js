export const PRESETS = {
  square: { label: 'Square (400x400)', width: 400, height: 400 },
  wide: { label: 'Wide (600x300)', width: 600, height: 300 },
  tall: { label: 'Tall (300x600)', width: 300, height: 600 },
};

export const CANVAS_MIN = 64;
export const CANVAS_MAX = 1200;

export const FONT_OPTIONS = [
  { group: 'Sans-Serif (Recommended)', fonts: [
    ['Arial', 'Arial, sans-serif'],
    ['Arial Black', 'Arial Black, sans-serif'],
    ['Verdana', 'Verdana, sans-serif'],
    ['Tahoma', 'Tahoma, sans-serif'],
    ['Trebuchet MS', 'Trebuchet MS, sans-serif'],
    ['Impact', 'Impact, sans-serif'],
    ['Franklin Gothic', 'Franklin Gothic Medium, sans-serif'],
    ['Lucida Sans', 'Lucida Sans Unicode, sans-serif'],
    ['Century Gothic', 'Century Gothic, sans-serif'],
    ['Segoe UI', 'Segoe UI, sans-serif'],
    ['Calibri', 'Calibri, sans-serif'],
  ]},
  { group: 'Display & Decorative', fonts: [
    ['Comic Sans MS', 'Comic Sans MS, cursive'],
    ['Brush Script', 'Brush Script MT, cursive'],
    ['Copperplate Gothic', 'Copperplate Gothic Light, fantasy'],
    ['MV Boli', 'MV Boli, cursive'],
  ]},
  { group: 'Monospace', fonts: [
    ['Courier New', 'Courier New, monospace'],
    ['Lucida Console', 'Lucida Console, monospace'],
    ['Consolas', 'Consolas, monospace'],
  ]},
  { group: 'Serif', fonts: [
    ['Georgia', 'Georgia, serif'],
    ['Times New Roman', 'Times New Roman, serif'],
    ['Garamond', 'Garamond, serif'],
    ['Palatino', 'Palatino Linotype, serif'],
    ['Book Antiqua', 'Book Antiqua, serif'],
  ]},
];

// Enumerates installed fonts via Chrome's Local Font Access API.
// Returns sorted unique family names, or null if unsupported/denied.
export const loadSystemFonts = async () => {
  if (!window.queryLocalFonts) return null;
  try {
    const fonts = await window.queryLocalFonts();
    return [...new Set(fonts.map((f) => f.family))].sort((a, b) => a.localeCompare(b));
  } catch {
    return null;
  }
};

let idCounter = 0;
export const newId = () => `o${Date.now().toString(36)}_${idCounter++}`;

export const defaultProject = () => ({
  canvas: { preset: 'square', width: 400, height: 400 },
  global: { animationSpeed: 500, offColor: '#666666', blinkEnabled: true, blinkCount: 3 },
  layers: [],
  animOrder: [],
});

export const newTextObject = (x, y, text = '') => ({
  id: newId(), type: 'text',
  x, y, rotation: 0, scaleX: 1, scaleY: 1,
  color: '#00ffff', glowWidth: 5, strokeWidth: 6, animated: true,
  text, fontFamily: 'Verdana, sans-serif', fontWeight: 700,
  letterSpacing: 1.0, animateBy: 'letter', fontSize: 64,
});

export const newPathObject = (anchors, closed = false) => ({
  id: newId(), type: 'path',
  x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1,
  color: '#00ff00', glowWidth: 5, strokeWidth: 6, animated: true,
  anchors, closed,
});

export const newPencilObject = (points) => ({
  id: newId(), type: 'pencil',
  x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1,
  color: '#ff00ff', glowWidth: 5, strokeWidth: 4, animated: true,
  points,
});

export const newLayer = (objects = [], name = '') => ({
  id: newId(), name: name || `Layer ${idCounter}`, visible: true, opacity: 1, objects,
});

export const clone = (p) => JSON.parse(JSON.stringify(p));

export const findObject = (project, objId) => {
  for (const layer of project.layers) {
    const index = layer.objects.findIndex((o) => o.id === objId);
    if (index !== -1) return { layer, object: layer.objects[index], index };
  }
  return null;
};

export const layerOf = (project, layerId) =>
  project.layers.find((l) => l.id === layerId) || null;

export const objLabel = (obj) => {
  if (obj.type === 'text') return obj.text ? `"${obj.text}"` : 'Text';
  if (obj.type === 'path') return 'Path';
  return 'Stroke';
};

// ---- History --------------------------------------------------------------

export class History {
  constructor() {
    this.undoStack = [];
    this.redoStack = [];
    this.coalesceKey = null;
  }
  // Push current serialized state before a mutation.
  push(json, key = null) {
    if (key && key === this.coalesceKey) return;
    this.coalesceKey = key;
    this.undoStack.push(json);
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = [];
  }
  endCoalesce() { this.coalesceKey = null; }
  undo(currentJson) {
    if (!this.undoStack.length) return null;
    this.redoStack.push(currentJson);
    this.coalesceKey = null;
    return this.undoStack.pop();
  }
  redo(currentJson) {
    if (!this.redoStack.length) return null;
    this.undoStack.push(currentJson);
    this.coalesceKey = null;
    return this.redoStack.pop();
  }
}

// ---- Serialization --------------------------------------------------------

const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
const str = (v, d) => (typeof v === 'string' ? v : d);
const bool = (v, d) => (typeof v === 'boolean' ? v : d);

const normObj = (o) => {
  const base = {
    id: str(o.id, newId()),
    type: ['text', 'path', 'pencil'].includes(o.type) ? o.type : 'pencil',
    x: num(o.x, 0), y: num(o.y, 0), rotation: num(o.rotation, 0),
    scaleX: num(o.scaleX, 1), scaleY: num(o.scaleY, 1),
    color: str(o.color, '#00ffff'), glowWidth: num(o.glowWidth, 5),
    strokeWidth: num(o.strokeWidth, 6), animated: bool(o.animated, true),
  };
  if (base.type === 'text') {
    base.text = str(o.text, '');
    base.fontFamily = str(o.fontFamily, 'Verdana, sans-serif');
    base.fontWeight = num(o.fontWeight, 700);
    base.letterSpacing = num(o.letterSpacing, 1);
    base.animateBy = o.animateBy === 'all' ? 'all' : 'letter';
    base.fontSize = num(o.fontSize, 64);
  } else if (base.type === 'path') {
    base.closed = bool(o.closed, false);
    base.anchors = Array.isArray(o.anchors) ? o.anchors.map((a) => ({
      x: num(a.x, 0), y: num(a.y, 0),
      hIn: { x: num(a.hIn?.x, 0), y: num(a.hIn?.y, 0) },
      hOut: { x: num(a.hOut?.x, 0), y: num(a.hOut?.y, 0) },
      smooth: bool(a.smooth, false),
    })) : [];
  } else {
    base.points = Array.isArray(o.points) ? o.points.map((p) => ({
      x: num(p.x, 0), y: num(p.y, 0),
    })) : [];
  }
  return base;
};

export const serialize = (project) => JSON.stringify(project);

export const deserialize = (json) => {
  try {
    const p = JSON.parse(json);
    const project = defaultProject();
    if (p.canvas) {
      project.canvas.preset = str(p.canvas.preset, 'square');
      project.canvas.width = Math.min(CANVAS_MAX, Math.max(CANVAS_MIN, num(p.canvas.width, 400)));
      project.canvas.height = Math.min(CANVAS_MAX, Math.max(CANVAS_MIN, num(p.canvas.height, 400)));
    }
    if (p.global) {
      project.global.animationSpeed = num(p.global.animationSpeed, 500);
      project.global.offColor = str(p.global.offColor, '#666666');
      project.global.blinkEnabled = bool(p.global.blinkEnabled, true);
      project.global.blinkCount = Math.max(0, num(p.global.blinkCount, 3));
    }
    if (Array.isArray(p.layers)) {
      project.layers = p.layers.map((l, i) => ({
        id: str(l.id, newId()),
        name: str(l.name, `Layer ${i + 1}`),
        visible: bool(l.visible, true),
        opacity: Math.min(1, Math.max(0, num(l.opacity, 1))),
        objects: Array.isArray(l.objects) ? l.objects.map(normObj) : [],
      }));
    }
    if (Array.isArray(p.animOrder)) {
      const ids = new Set(project.layers.flatMap((l) => l.objects.map((o) => o.id)));
      project.animOrder = p.animOrder
        .map((s) => (s && s.type === 'pause'
          ? { type: 'pause', frames: Math.max(1, num(s.frames, 1)) }
          : { objId: str(s?.objId, ''), withPrevious: bool(s?.withPrevious, false) }))
        .filter((s) => s.type === 'pause' || (s.objId && ids.has(s.objId)));
    }
    return project;
  } catch {
    return null;
  }
};
