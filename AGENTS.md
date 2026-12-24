# AGENTS.md

## Git workflow

- **Always push to `main`.** Commit directly on `main` and run `git push origin main` when a change is finished. No feature branches or pull requests unless the owner asks for one.
- Every push to `main` deploys to GitHub Pages through `.github/workflows/deploy.yml`, so `main` is production.
- Before pushing, run `npm test` and `npm run build`. Both must pass; the deploy runs them too.
- After pushing, check that the run succeeded: `gh run watch` or `gh run list --limit 1`.

## Project

Desk Planner is a static, client-only Three.js app (Vite and TypeScript, no UI framework, no backend).

| File | Role |
| --- | --- |
| `src/geometry.ts` | Boxes, poses, overlap test. Pure maths. |
| `src/catalog.ts` | Built-in items: parameters, `shape()` (colliders, surfaces, screens) and `mesh()`. |
| `src/plan.ts` | Layout model: world poses, attachment, collisions, desk travel. |
| `src/ergonomics.ts` | Body proportions, checks and one-click fixes. |
| `src/models.ts` | glTF import, IndexedDB storage, normalising. |
| `src/store.ts` | Layouts, undo history, autosave. |
| `src/view.ts` | Three.js scene, camera, picking, dragging. |
| `src/ui.ts` | Panels and controls. |

## Conventions

- World units are metres. Item `params` lengths are centimetres, screen sizes are inches, angles are degrees.
- Every item's front faces local `+z`. The origin is the centre of its footprint, at its base.
- An item with a `parent` stores `x`, `z` and `yaw` relative to that parent, so it moves and rises with the desk.
- `shape()` must stay free of Three.js and the DOM. Keep it in step with `mesh()`: collisions and checks use the shape.
- The view renders on demand. Call `invalidate()` after changing the scene; do not add a permanent animation loop.
- User models never leave the browser. Do not add uploads or analytics.
- Add a test in `tests/` when changing geometry, plan or ergonomics logic.

## Commands

```sh
npm install
npm run dev
npm test
npm run build
```
