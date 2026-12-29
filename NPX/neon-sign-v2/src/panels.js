import { FONT_OPTIONS, findObject, objLabel, loadSystemFonts } from './model.js';
import { layerThumb } from './render.js';

const $ = (id) => document.getElementById(id);

const TOOL_DEFS = [
  { id: 'select', title: 'Select (V)', svg: '<path d="M4 3l8 18 2.5-7.5L22 11z" fill="currentColor" stroke="none"/>' },
  { id: 'text', title: 'Text box (T)', svg: '<path d="M5 6V4h14v2h-6v14h-2V6z" fill="currentColor" stroke="none"/>' },
  { id: 'line', title: 'Line / Bezier (L)', svg: '<path d="M4 20L10 8l4 8 6-12" fill="none"/><circle cx="4" cy="20" r="1.6" fill="currentColor" stroke="none"/><circle cx="20" cy="4" r="1.6" fill="currentColor" stroke="none"/>' },
  { id: 'pencil', title: 'Pencil (P)', svg: '<path d="M4 20l1.5-4.5L16 5l3 3L8.5 18.5z" fill="currentColor" stroke="none"/>' },
];

const svgIcon = (svg) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${svg}</svg>`;

// Pointer-based row reordering (we do not use native HTML5 drag-and-drop).
// Calls onDrop(fromIndex, visualInsertPos) where visualInsertPos is the
// position in the visible list (0 = top, rowCount = bottom).
const initReorder = (listEl, onDrop) => {
  let drag = null;
  listEl.addEventListener('pointerdown', (e) => {
    const row = e.target.closest('[data-idx]');
    if (!row || e.button !== 0) return;
    if (e.target.closest('input, select, button, textarea')) return;
    drag = { from: Number(row.dataset.idx), startY: e.clientY, active: false, ind: null, to: null };
    const move = (ev) => {
      if (!drag) return;
      if (!drag.active) {
        if (Math.abs(ev.clientY - drag.startY) < 6) return;
        drag.active = true;
        drag.ind = document.createElement('div');
        drag.ind.className = 'h-0.5 bg-cyan-400 rounded mx-1';
      }
      const rows = [...listEl.querySelectorAll('[data-idx]')];
      let v = rows.length;
      rows.forEach((r, i) => {
        const rr = r.getBoundingClientRect();
        if (v === rows.length && ev.clientY < rr.top + rr.height / 2) v = i;
      });
      if (v < rows.length) rows[v].before(drag.ind);
      else listEl.appendChild(drag.ind);
      drag.to = v;
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const d = drag;
      drag = null;
      if (d?.active && d.to != null) {
        suppressNextClick();
        onDrop(d.from, d.to);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
};

// A reorder drag ends on the same pointerup that would fire a row "click";
// swallow it so releasing a drag doesn't also select the row.
const suppressNextClick = () => {
  const h = (e) => {
    e.stopPropagation();
    e.preventDefault();
  };
  window.addEventListener('click', h, true);
  setTimeout(() => window.removeEventListener('click', h, true), 250);
};

export const initPanels = (app) => {
  buildToolsBar(app);
  buildResizers();
  $('btnInsertPause').addEventListener('click', () => app.insertPause());
  $('btnNewLayer').addEventListener('click', () => app.newLayer());
  $('btnCopyLayer').addEventListener('click', () => app.copyLayer());

  // Layers list is displayed top = top of stack (reverse of the array).
  initReorder($('layersList'), (from, v) => {
    const len = app.project.layers.length;
    const idx = len - v;
    if (idx === from || idx === from + 1) return;
    app.commit(() => {
      const [m] = app.project.layers.splice(from, 1);
      app.project.layers.splice(idx > from ? idx - 1 : idx, 0, m);
    });
  });
  initReorder($('animList'), (from, to) => {
    if (to === from || to === from + 1) return;
    app.commit(() => {
      const [m] = app.project.animOrder.splice(from, 1);
      app.project.animOrder.splice(to > from ? to - 1 : to, 0, m);
    });
  });
};

const buildToolsBar = (app) => {
  const bar = $('toolsBar');
  bar.innerHTML = '';
  for (const t of TOOL_DEFS) {
    const b = document.createElement('button');
    b.id = `tool-${t.id}`;
    b.title = t.title;
    b.className = 'p-2 rounded-lg transition text-gray-400 hover:text-white hover:bg-gray-700';
    b.innerHTML = svgIcon(t.svg);
    b.addEventListener('click', () => app.setTool(t.id));
    bar.appendChild(b);
  }
};

const buildResizers = () => {
  document.querySelectorAll('.resizer').forEach((bar) => {
    bar.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const panel = $(bar.dataset.target);
      const startY = e.clientY;
      const startH = panel.getBoundingClientRect().height;
      const move = (ev) => {
        const h = Math.min(500, Math.max(80, startH + ev.clientY - startY));
        panel.style.height = `${h}px`;
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  });
};

// ---- Refresh ---------------------------------------------------------------

export const refreshPanels = (app) => {
  for (const t of TOOL_DEFS) {
    $(`tool-${t.id}`).className = `p-2 rounded-lg transition ${
      app.tool === t.id ? 'bg-cyan-700 text-white' : 'text-gray-400 hover:text-white hover:bg-gray-700'
    }`;
  }
  $('btnUndo').disabled = !app.history.undoStack.length;
  $('btnRedo').disabled = !app.history.redoStack.length;
  refreshLayers(app);
  refreshAnimOrder(app);
  refreshInfoPanel(app);
  refreshGlobals(app);
};

const refreshLayers = (app) => {
  $('btnCopyLayer').disabled = !app.selection.layerId;
  const list = $('layersList');
  list.innerHTML = '';
  const layers = app.project.layers;
  // Top of list = top of stack.
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i];
    const row = document.createElement('div');
    row.dataset.idx = i;
    row.className = `flex items-center gap-2 px-2 py-1.5 rounded cursor-pointer select-none ${
      app.selection.layerId === layer.id ? 'bg-gray-700 ring-1 ring-cyan-600' : 'hover:bg-gray-800'
    }`;
    row.addEventListener('click', () => app.selectLayer(layer.id));

    const eye = document.createElement('button');
    eye.className = `text-xs w-5 ${layer.visible ? 'text-cyan-400' : 'text-gray-600'}`;
    eye.textContent = layer.visible ? '●' : '○';
    eye.title = 'Toggle visibility';
    eye.addEventListener('click', (e) => {
      e.stopPropagation();
      app.commit(() => { layer.visible = !layer.visible; });
    });
    row.appendChild(eye);

    const thumb = layerThumb(layer, app.project);
    thumb.className = 'rounded border border-gray-600 shrink-0';
    row.appendChild(thumb);

    const name = document.createElement('span');
    name.className = 'flex-1 text-gray-200 text-xs truncate';
    name.textContent = `${layer.name} (${layer.objects.length})`;
    name.title = 'Double-click to rename';
    name.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      const inp = document.createElement('input');
      inp.value = layer.name;
      inp.className = 'flex-1 px-1 py-0.5 bg-gray-900 text-white text-xs rounded border border-cyan-600 outline-none';
      name.replaceWith(inp);
      inp.focus();
      inp.select();
      const done = () => {
        const v = inp.value.trim() || layer.name;
        app.commit(() => { layer.name = v; });
      };
      inp.addEventListener('blur', done, { once: true });
      inp.addEventListener('keydown', (ev) => {
        ev.stopPropagation();
        if (ev.key === 'Enter') inp.blur();
        if (ev.key === 'Escape') { inp.value = layer.name; inp.blur(); }
      });
    });
    row.appendChild(name);

    const op = document.createElement('input');
    op.type = 'range';
    op.min = 0; op.max = 100;
    op.value = Math.round(layer.opacity * 100);
    op.className = 'w-16 accent-cyan-500';
    op.title = `Opacity ${op.value}%`;
    op.addEventListener('input', () => {
      app.commit(() => { layer.opacity = Number(op.value) / 100; },
        { coalesce: `op${layer.id}`, deferHistory: true });
      op.title = `Opacity ${op.value}%`;
    });
    op.addEventListener('change', () => app.history.endCoalesce());
    op.addEventListener('click', (e) => e.stopPropagation());
    row.appendChild(op);
    list.appendChild(row);
  }
  if (!layers.length) {
    list.innerHTML = '<p class="text-gray-600 text-xs px-2 py-3">No objects yet. Pick a tool above and click the canvas.</p>';
  }
};

const refreshAnimOrder = (app) => {
  const list = $('animList');
  list.innerHTML = '';
  app.project.animOrder.forEach((step, i) => {
    const row = document.createElement('div');
    row.dataset.idx = i;
    row.className = 'flex items-center gap-2 px-2 py-1 rounded hover:bg-gray-800 text-xs select-none';

    const grip = document.createElement('span');
    grip.className = 'text-gray-600 cursor-grab';
    grip.textContent = '≡';
    row.appendChild(grip);

    if (step.type === 'pause') {
      const label = document.createElement('span');
      label.className = 'flex-1 text-amber-400';
      label.textContent = '⏸ Pause';
      row.appendChild(label);
      const frames = document.createElement('input');
      frames.type = 'number';
      frames.min = 1; frames.max = 60;
      frames.value = step.frames;
      frames.className = 'w-14 px-1 py-0.5 bg-gray-900 text-white rounded border border-gray-600';
      frames.addEventListener('change', () => {
        app.commit(() => { step.frames = Math.max(1, Math.min(60, Number(frames.value) || 1)); });
      });
      row.appendChild(frames);
      const del = mkDelete(() => {
        app.commit(() => { app.project.animOrder.splice(i, 1); });
      });
      row.appendChild(del);
    } else {
      const f = findObject(app.project, step.objId);
      if (!f) return;
      const label = document.createElement('span');
      label.className = 'flex-1 text-gray-200 truncate cursor-pointer';
      label.textContent = `${i + 1}. ${f.layer.name}: ${objLabel(f.object)}`;
      label.addEventListener('click', () => app.selectObject(step.objId));
      row.appendChild(label);
      if (i > 0) {
        const wp = document.createElement('label');
        wp.className = 'flex items-center gap-1 text-gray-400 whitespace-nowrap';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = !!step.withPrevious;
        cb.className = 'accent-cyan-500';
        cb.title = 'Light together with the previous step';
        cb.addEventListener('change', () => {
          app.commit(() => { step.withPrevious = cb.checked; });
        });
        wp.appendChild(cb);
        wp.appendChild(document.createTextNode('w/prev'));
        row.appendChild(wp);
      }
    }
    list.appendChild(row);
  });
  if (!app.project.animOrder.length) {
    list.innerHTML = '<p class="text-gray-600 text-xs px-2 py-2">Nothing animates. Check "neon animation" on an object.</p>';
  }
};

const mkDelete = (fn) => {
  const b = document.createElement('button');
  b.className = 'text-gray-500 hover:text-red-400 px-1';
  b.textContent = '×';
  b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
  return b;
};

// ---- Info panel ------------------------------------------------------------

const refreshInfoPanel = (app) => {
  const panel = $('infoPanel');
  const objId = app.selection.objId;
  const f = objId ? findObject(app.project, objId) : null;
  if (!f) { panel.classList.add('hidden'); return; }
  const obj = f.object;
  panel.classList.remove('hidden');
  // Fixed to the top-right of the window until the user drags it elsewhere.
  if (!panel.dataset.moved) {
    panel.style.left = 'auto';
    panel.style.right = '16px';
    panel.style.top = '16px';
  }

  if (panel.dataset.objId !== objId || panel.dataset.anchorEdit !== String(!!app.tools.anchorEdit)) {
    panel.innerHTML = '';
    panel.dataset.objId = objId;
    panel.dataset.anchorEdit = String(!!app.tools.anchorEdit);
    buildInfoContent(panel, app, obj);
  } else {
    syncInfoValues(panel, obj);
  }
};

const syncInfoValues = (panel, obj) => {
  panel.querySelectorAll('[data-field]').forEach((el) => {
    if (document.activeElement === el) return;
    const key = el.dataset.field === 'colorText' ? 'color' : el.dataset.field;
    if (el.type === 'checkbox') el.checked = !!obj[key];
    else if (el.type === 'number') el.value = Math.round(Number(obj[key]) * 10) / 10;
    else el.value = obj[key];
    const lbl = panel.querySelector(`[data-lbl="${key}"]`);
    if (lbl) lbl.textContent = fmt(key, obj[key]);
  });
};

const fmt = (key, v) => {
  if (key === 'scaleX' || key === 'scaleY' || key === 'letterSpacing') return Number(v).toFixed(2);
  return `${Math.round(Number(v) * 100) / 100}`;
};

const row = (label, inputHtml, lblKey, val) =>
  `<div><label class="block text-gray-400 text-xs mb-0.5">${label}${lblKey ? `: <span data-lbl="${lblKey}">${val}</span>` : ''}</label>${inputHtml}</div>`;

const slider = (field, min, max, step, val) =>
  `<input data-field="${field}" type="range" min="${min}" max="${max}" step="${step}" value="${val}" class="w-full accent-cyan-500" />`;

const numInput = (field, val, w = 'w-16') =>
  `<input data-field="${field}" type="number" step="any" value="${val}" class="${w} px-1.5 py-0.5 bg-gray-900 text-white rounded border border-gray-600 text-xs" />`;

const buildInfoContent = (panel, app, obj) => {
  const anchorEditing = !!app.tools.anchorEdit;
  let html = `<div data-drag class="flex justify-between items-center mb-2 -m-3 mb-0 p-3 pb-2 cursor-move select-none">
      <span class="font-bold text-white text-xs uppercase tracking-wide">${obj.type === 'text' ? 'Text' : obj.type === 'path' ? 'Path' : 'Pencil stroke'} <span class="text-gray-600 normal-case font-normal">⠿</span></span>
      <button data-act="delete" class="text-gray-400 hover:text-red-400 text-xs px-1">Delete</button>
    </div>`;

  if (obj.type === 'text') {
    html += `<div class="mb-2">
      <label class="block text-gray-400 text-xs mb-0.5">Text</label>
      <input data-field="text" type="text" value="${escapeAttr(obj.text)}" class="w-full px-1.5 py-0.5 bg-gray-900 text-white rounded border border-gray-600 text-xs" />
    </div>`;
  }

  html += `<div class="grid grid-cols-2 gap-2 mb-2">
    ${row('X', numInput('x', Math.round(obj.x), 'w-full'))}
    ${row('Y', numInput('y', Math.round(obj.y), 'w-full'))}
  </div>`;

  html += row('Rotation', slider('rotation', -180, 180, 1, obj.rotation), 'rotation', fmt('rotation', obj.rotation));
  html += `<div class="grid grid-cols-2 gap-2">
    ${row('Scale X', slider('scaleX', 0.1, 5, 0.05, obj.scaleX), 'scaleX', fmt('scaleX', obj.scaleX))}
    ${row('Scale Y', slider('scaleY', 0.1, 5, 0.05, obj.scaleY), 'scaleY', fmt('scaleY', obj.scaleY))}
  </div>`;
  html += row('Glow width', slider('glowWidth', 0, 80, 1, obj.glowWidth), 'glowWidth', fmt('glowWidth', obj.glowWidth));
  html += row('Stroke width', slider('strokeWidth', 0, 24, 1, obj.strokeWidth), 'strokeWidth', fmt('strokeWidth', obj.strokeWidth));

  html += `<div class="mt-2">
    <label class="block text-gray-400 text-xs mb-0.5">Neon color</label>
    <div class="flex gap-2">
      <input data-field="color" type="color" value="${obj.color}" class="w-10 h-7 rounded cursor-pointer" />
      <input data-field="colorText" type="text" value="${obj.color}" class="flex-1 px-1.5 py-0.5 bg-gray-900 text-white rounded border border-gray-600 text-xs" />
    </div>
  </div>`;

  html += `<label class="flex items-center gap-2 text-gray-300 text-xs mt-3">
    <input data-field="animated" type="checkbox" ${obj.animated ? 'checked' : ''} class="accent-cyan-500" /> Include in neon animation
  </label>`;

  if (obj.type === 'text') {
    html += `<div class="mt-2">
      <label class="block text-gray-400 text-xs mb-0.5">Font</label>
      <select data-field="fontFamily" class="w-full px-1.5 py-1 bg-gray-900 text-white rounded border border-gray-600 text-xs">
        ${FONT_OPTIONS.map((g) => `<optgroup label="${g.group}">${g.fonts.map(([n, c]) => `<option value="${escapeAttr(c)}" ${obj.fontFamily === c ? 'selected' : ''}>${n}</option>`).join('')}</optgroup>`).join('')}
        <optgroup data-allfonts label="All installed fonts"></optgroup>
      </select>
    </div>`;
    html += row('Font weight', slider('fontWeight', 100, 900, 100, obj.fontWeight), 'fontWeight', fmt('fontWeight', obj.fontWeight));
    html += row('Letter spacing', slider('letterSpacing', 0.5, 3, 0.05, obj.letterSpacing), 'letterSpacing', fmt('letterSpacing', obj.letterSpacing));
    html += `<div class="mt-2 flex items-center gap-2">
      <label class="text-gray-400 text-xs">Animate:</label>
      <select data-field="animateBy" class="flex-1 px-1.5 py-1 bg-gray-900 text-white rounded border border-gray-600 text-xs">
        <option value="letter" ${obj.animateBy === 'letter' ? 'selected' : ''}>By letter</option>
        <option value="all" ${obj.animateBy === 'all' ? 'selected' : ''}>All at once</option>
      </select>
    </div>`;
    html += `<button data-act="explode" class="mt-3 w-full px-2 py-1.5 bg-purple-600 hover:bg-purple-700 text-white rounded text-xs transition">Explode into letters</button>`;
  }

  if (obj.type === 'path') {
    html += `<div class="mt-3 flex gap-2">
      <button data-act="editAnchors" class="flex-1 px-2 py-1.5 ${anchorEditing ? 'bg-cyan-700' : 'bg-gray-600 hover:bg-gray-500'} text-white rounded text-xs transition">${anchorEditing ? 'Done editing' : 'Edit anchors'}</button>
      <label class="flex items-center gap-1 text-gray-300 text-xs"><input data-field="closed" type="checkbox" ${obj.closed ? 'checked' : ''} class="accent-cyan-500" />Closed</label>
    </div>`;
    if (anchorEditing) {
      html += `<div class="mt-2 flex gap-2">
        <button data-act="toggleSmooth" class="flex-1 px-2 py-1 bg-gray-600 hover:bg-gray-500 text-white rounded text-xs transition">Smooth / Corner</button>
        <button data-act="delAnchor" class="flex-1 px-2 py-1 bg-gray-600 hover:bg-gray-500 text-white rounded text-xs transition">Delete anchor</button>
      </div>
      <p class="text-gray-500 text-xs mt-1">Drag anchors & handles. Click a segment to add an anchor. Esc to finish.</p>`;
    }
  }

  panel.innerHTML = html;
  wireInfo(panel, app, obj);
  fillFonts(panel, obj);
};

// Fills the font select: removes preset entries not installed on this system
// and appends every installed family under "All installed fonts".
let fontsPromise = null;
const systemFonts = () => (fontsPromise ??= loadSystemFonts());

const fillFonts = async (panel, obj) => {
  const sel = panel.querySelector('[data-field="fontFamily"]');
  if (!sel) return;
  const fams = await systemFonts();
  if (!fams || !sel.isConnected) return;
  const famSet = new Set(fams);
  sel.querySelectorAll('optgroup:not([data-allfonts]) option').forEach((o) => {
    const fam = o.value.split(',')[0].replace(/['"]/g, '').trim();
    if (!famSet.has(fam)) o.remove();
  });
  sel.querySelectorAll('optgroup:not([data-allfonts])').forEach((g) => {
    if (!g.children.length) g.remove();
  });
  const og = sel.querySelector('optgroup[data-allfonts]');
  if (og && !og.children.length) {
    for (const f of fams) {
      const o = document.createElement('option');
      o.value = f;
      o.textContent = f;
      og.appendChild(o);
    }
  }
  if (![...sel.options].some((o) => o.value === obj.fontFamily)) {
    const o = document.createElement('option');
    o.value = obj.fontFamily;
    o.textContent = obj.fontFamily;
    sel.insertBefore(o, sel.firstChild);
  }
  sel.value = obj.fontFamily;
};

const wireInfo = (panel, app, obj) => {
  panel.querySelectorAll('[data-field]').forEach((el) => {
    const key = el.dataset.field;
    if (key === 'colorText') {
      el.addEventListener('input', () => {
        panel.querySelector('[data-field="color"]').value = el.value;
        app.commit(() => { obj.color = el.value; }, { coalesce: 'color' + obj.id });
      });
      return;
    }
    if (key === 'color') {
      el.addEventListener('input', () => {
        panel.querySelector('[data-field="colorText"]').value = el.value;
        app.commit(() => { obj.color = el.value; }, { coalesce: 'color' + obj.id });
      });
      return;
    }
    const ev = el.type === 'range' || el.type === 'checkbox' ? 'input' : 'change';
    el.addEventListener(ev, () => {
      const val = el.type === 'checkbox' ? el.checked
        : (el.type === 'number' || el.type === 'range') ? Number(el.value)
        : el.value;
      if (key === 'animated') {
        app.setAnimated(obj.id, val);
      } else if (key === 'text') {
        app.commit(() => { obj.text = val; }, { coalesce: 'txt' + obj.id });
      } else {
        app.commit(() => { obj[key] = val; }, { coalesce: key + obj.id, deferHistory: el.type === 'range' });
      }
      const lbl = panel.querySelector(`[data-lbl="${key}"]`);
      if (lbl) lbl.textContent = fmt(key, val);
    });
    if (el.type === 'range') el.addEventListener('change', () => app.history.endCoalesce());
    if (el.tagName === 'INPUT' || el.tagName === 'SELECT') {
      el.addEventListener('keydown', (e) => e.stopPropagation());
    }
  });
  const dragBar = panel.querySelector('[data-drag]');
  if (dragBar) {
    dragBar.addEventListener('pointerdown', (e) => {
      if (e.target.closest('[data-act]')) return;
      e.preventDefault();
      const rect = panel.getBoundingClientRect();
      panel.dataset.moved = '1';
      panel.style.left = `${rect.left}px`;
      panel.style.top = `${rect.top}px`;
      panel.style.right = 'auto';
      const dx = e.clientX - rect.left;
      const dy = e.clientY - rect.top;
      const move = (ev) => {
        panel.style.left = `${Math.max(0, Math.min(window.innerWidth - rect.width, ev.clientX - dx))}px`;
        panel.style.top = `${Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - dy))}px`;
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  }
  panel.querySelectorAll('[data-act]').forEach((el) => {
    el.addEventListener('click', () => {
      const act = el.dataset.act;
      if (act === 'delete') app.deleteObject(obj.id);
      else if (act === 'explode') app.explodeText(obj.id);
      else if (act === 'editAnchors') {
        if (app.tools.anchorEdit) app.tools.exitAnchorEdit();
        else app.tools.enterAnchorEdit(obj.id);
      } else if (act === 'toggleSmooth') app.tools.toggleSelectedAnchorSmooth();
      else if (act === 'delAnchor') app.tools.deleteSelectedAnchor();
    });
  });
};

const escapeAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

// ---- Global panel ----------------------------------------------------------

const refreshGlobals = (app) => {
  const p = app.project;
  setIfUnfocused($('ctl-preset'), p.canvas.preset);
  $('customSize').classList.toggle('hidden', p.canvas.preset !== 'custom');
  setIfUnfocused($('ctl-width'), p.canvas.width);
  setIfUnfocused($('ctl-height'), p.canvas.height);
  setIfUnfocused($('ctl-animSpeed'), p.global.animationSpeed);
  $('lbl-animSpeed').textContent = p.global.animationSpeed;
  setIfUnfocused($('ctl-offColor'), p.global.offColor);
  setIfUnfocused($('ctl-offColorText'), p.global.offColor);
  setIfUnfocused($('ctl-blink'), p.global.blinkEnabled, 'checked');
  setIfUnfocused($('ctl-blinkCount'), p.global.blinkCount);
  $('btnAnim').textContent = app.isAnimating ? 'Pause Animation' : 'Play Animation';
};

const setIfUnfocused = (el, v, prop = 'value') => {
  if (document.activeElement !== el) el[prop] = v;
};
