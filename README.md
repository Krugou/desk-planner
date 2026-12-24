# Desk Planner

Plan your desk and room in 3D before you move a single cable. Drop in glTF scans of your own furniture and gear, drag things around, and see whether the layout fits you.

**[Open Desk Planner](https://krugou.github.io/desk-planner/)**

![Desk Planner showing a triple monitor desk with its checks](docs/screenshot.jpg)

## What it does

- **Your own models.** Drop `.glb` files, or a `.gltf` with its `.bin` and textures, anywhere on the page. Draco, Meshopt and KTX2 compression work. Type one real measurement and the model scales to match.
- **Built-in items.** Sit-stand desks, single to triple monitors, chairs, PC towers, shelves, doors and more, all resizable.
- **Things stay together.** Gear on a desk moves with it and rises with it.
- **Checks.** Desk and seat height, leg room, monitor height, distance and angle, head turn, space behind you, and overlaps. Many have a one-click fix.
- **Standing desk clearance.** Finds how far the desk can travel before a monitor hits a shelf or the ceiling.
- **Your eyes.** Look at the setup from your own eye level, sitting or standing.
- **Compare layouts.** Copy a layout, change it, and switch between the two.

## Controls

| Action | How |
| --- | --- |
| Move | Drag an item. Drop gear on a desk or shelf to stand it there. |
| Turn | Drag the yellow knob, or press `Q` / `E` (`Shift` for 45°) |
| Nudge | Arrow keys, 1 cm (`Shift` for 10 cm) |
| Duplicate, delete | `Ctrl+D`, `Delete` |
| Undo, redo | `Ctrl+Z`, `Ctrl+Y` |
| Orbit, zoom, pan | Drag the background, scroll, right-drag |

## Your data

Everything runs in your browser. Models and layouts are stored on your device and never uploaded. Use **Save file** for a backup or to move a plan, models included, to another computer.

## About the checks

Body heights are estimated from your stature using rounded adult averages, and the limits follow common office ergonomics guidance. Use them as a starting point, not medical advice. Overlap checks treat each imported model as a box, or as a flat top if you tick "Things can stand on it".

## Development

```sh
npm install
npm run dev
npm test
npm run build
```

Every push to `main` is tested and deployed to GitHub Pages. See [AGENTS.md](AGENTS.md).
