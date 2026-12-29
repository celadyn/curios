# neon-sign-v2 Spec

Goal: easy creation of neon-sign style animated images (APNG / animated WebP / PNG frame) using a freeform, object-based canvas editor. Keep scope tight.

Stack: unchanged from neon-sign-pure (vanilla JS + Vite + Tailwind, canvas rendering, upng-js, ffmpeg.wasm for WebP).

## 1. Layout

- Left column (1/3 width, scrolls vertically), top to bottom:
  1. Tools: small horizontal icon bar.
  2. Layers panel.
  3. Animation Order panel.
  4. Global settings and project/export buttons (canvas size, animation speed, off color, final blink, pause, save/load, exports, reset).
- Right area: main editable canvas (full size) with the 128/64/32px emoji previews beneath, as now.
- Layers and Animation Order panels each have their own vertical resize bar (drag a horizontal bar at the panel bottom to set its height). The two heights are independent.
- Floating object info panel: appears in the canvas area (anchored beside/near the selected object, kept within the canvas area bounds) when an object is selected. Hidden when nothing is selected.
- No menus. Same dark visual style as now.

## 2. Data model

```
Project {
  canvas: { preset: 'square'|'wide'|'tall'|'custom', width, height }
  global: { animationSpeed, offColor, blinkEnabled, blinkCount }
  layers: Layer[]            // bottom -> top draw order
  animOrder: AnimStep[]      // independent of layer order
}
Layer  { id, name, visible, opacity(0-1), objects: Obj[] }   // 1+ objects
Obj (common) {
  id, type: 'text'|'path'|'pencil',
  x, y, rotation(deg), scaleX, scaleY,    // transform about object center
  color, glowWidth, strokeWidth,
  animated: boolean                       // included in neon animation; false = always lit
}
Text   { text, fontFamily, fontWeight, letterSpacing, animateBy: 'letter'|'all' }
Path   { anchors: [{x,y, hIn:{x,y}, hOut:{x,y}, smooth:boolean}], closed:boolean }
Pencil { points: [{x,y}] }                // fixed, not editable after drawing
AnimStep { objId, withPrevious:boolean }  // only objects with animated=true appear
       | { type:'pause', frames:int>=1 }  // inserted via Insert Pause
```

Object coordinates are in canvas pixels. Path/pencil geometry is stored in local space around the object origin so the common transform applies uniformly.

## 3. Tools (top bar)

- Select (pointer only; no marquee/lasso)
- Text box
- Line (anchor-based: straight segments and bezier)
- Pencil (freehand)

Tool behavior:
- Select: click an object to select it (and its layer). Click empty canvas to deselect. Drag a selected object to move it. Handles for transform (see section 5). Double-click a text object to enter inline edit. Double-click a path to enter anchor edit mode.
- Text box: click to place a text object at that point and enter inline typing immediately (single-line). Enter, Esc or clicking elsewhere commits; an empty text object is discarded.
- Line: each click places an anchor; click+drag places an anchor with bezier handles; segments are drawn between consecutive anchors with a live preview to the cursor. Esc or right-click finishes the path (needs at least 2 anchors). Clicking the first anchor closes the path and finishes it.
- Pencil: press-drag-release draws a freehand stroke. Light point thinning while drawing. Result is a fixed `pencil` object (move/scale/rotate/color/delete only; no anchors).
- Placement: each new object creates a new layer. Holding Shift while placing adds the new object to the currently selected layer instead.
- After finishing a placement, the tool reverts to Select with the new object selected.

## 4. Path anchor editing (path objects only)

- Entered via double-click (or the info panel's Edit Anchors button); Esc exits.
- Drag anchors and bezier handles. Per-anchor smooth/corner toggle (smooth mirrors handle direction; corner moves handles independently).
- Click on a segment to insert an anchor; select an anchor and press Delete to remove it (a path keeps at least 2 anchors).
- Open/closed toggle in the info panel.

## 5. Transforms and info panel

Selection handles: bounding box with corner handles (scale X and Y together), side handles (scale one axis), a rotation handle, drag-body to move. Non-uniform scale applies to glyphs/geometry as a stretch.

Info panel (every object): X, Y, Rotation, Scale X, Scale Y, Color, Glow Width, Stroke Width, "Include in neon animation" checkbox. Sliders with numeric entry as in v1. Delete button.

Text objects add: text, font family (existing list), font weight, letter spacing, "Animate: by letter / all at once", and an **Explode** button.
Path objects add: Edit Anchors, Closed toggle.

Delete/Backspace removes the selected object (not while typing in a field). A layer with no objects is removed.

## 6. Explode

- Replaces the text object with one new text object per non-space character, in a new layer in the same position in the layer stack (the original layer is replaced if it only contained that text; otherwise the new layer is inserted above it).
- Each letter keeps the exact position, rotation, scale, font, weight, color, glow and stroke it had in the combined text; spaces are skipped but their gap is preserved (letters are not repositioned to close it).
- Each letter is its own object and gets its own Animation Order step, in left-to-right order, replacing the original text's slot in the order; they inherit `animated` from the source. Each is editable as a normal text box.

## 7. Layers panel

- Top of the list = top of the stack. Drag rows to reorder.
- Row: eye (visibility) toggle, thumbnail of the layer's contents (small canvas render), name (double-click to rename), opacity slider (0-100%, no blend modes).
- Clicking a row selects the layer; its objects can be clicked on the canvas. Opacity applies to the whole layer as a group.
- Thumbnails re-render when the layer changes (debounced).
- Hidden layers are hidden in both the editor and exports.

## 8. Animation Order panel

- Ordered list of every object with `animated = true`; unchecking "Include in neon animation" removes it from the list and checking it appends it.
- Row: drag handle, object label (layer name plus a short object name or text content), "With previous" checkbox (disabled on the first row). Clicking a row selects that object.
- Order is independent of layer order.
- **Insert Pause** button above the list: inserts a pause marker row after the selected row (or at the end if none selected). A pause is an AnimStep `{ type:'pause', frames }` with an adjustable length (number of step-intervals, default 1) shown inline on the row. Pauses are draggable and deletable like other rows, have no object and no "With previous" flag, and cannot be selected on the canvas. During a pause nothing new lights, so it holds the current state for `frames` x animation speed. Consecutive pauses add up. A pause at the very start delays the first light-up; a pause at the end delays the final blink / loop restart.
- Text objects with animate-by-letter expand into one step per letter at runtime, in order, using the text object's single slot; a `withPrevious` flag on the object applies to its first letter only.

## 9. Animation / rendering

Per frame the renderer draws layers bottom to top, each at its opacity, into an offscreen buffer then composites.

- Lit state: neon glow with the object's color, glow width and stroke width, using the existing multi-pass glow technique from v1 `render.js`. Off state: global off color, no glow.
- Non-animated objects are always lit.
- Animated objects start off. Steps run in order; a step with `withPrevious` lights on the same frame as the preceding step; others light one frame later. Lighting is instant (no draw-on).
- Text animating all at once counts as one step; by letter is one step per non-space character (spaces never take a step or a frame, and the same applies to the by-letter expansion in the Animation Order panel).
- After everything is lit: optional global final blink (all animated objects off/on, repeated `blinkCount` times as v1), then the loop restarts. Speed is global (ms per step).
- Frame count is computed from the number of step groups plus blink frames. The same `getFrames` logic drives the live preview, current-frame PNG, APNG and WebP export.

## 10. Global panel and persistence

- Canvas size: preset dropdown (Square 400x400, Wide 600x300, Tall 300x600, Custom) plus width/height fields for Custom (clamped, e.g. 64 to 1200).
- Animation Speed (ms), Off Color, Final Blink on/off and count, Pause/Play, Reset (clears project after confirm).
- Autosave to localStorage on change; restored on load.
- Save / Load Project: downloads/uploads the project as a `.json` file (replaces the v1 config textarea).
- Undo / Redo (Ctrl+Z, Ctrl+Y / Ctrl+Shift+Z) over object, layer, order and canvas edits, with buttons in the tools bar. Slider drags coalesce into one history entry.

## 11. Export

Unchanged from neon-sign-pure: Download Current Frame (PNG), Export APNG (128px), Export Animated WebP (sticker). Exports render the whole canvas (scaled to 128px for APNG/WebP) with no selection handles or editor overlays.

## 12. Code organization (suggested)

- `src/model.js`: project schema, defaults, history, serialization
- `src/render.js`: object and layer drawing, animation frame computation
- `src/tools.js`: select/text/line/pencil interaction and hit-testing
- `src/panels.js`: layers, animation order, info panel, global panel
- `src/export.js`, `src/main.js`: carried over and rewired

## 13. Out of scope

Blend modes, multi-select/marquee/lasso, duplicate, layer lock, groups, draw-on line animation, shapes beyond path/pencil, bezier conversion of pencil strokes, moving objects between layers by drag (v1), menus.
