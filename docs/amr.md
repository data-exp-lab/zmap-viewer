# Adaptive-mesh data: a design note

Not planned. This note records how adaptively refined meshes (AMR, octrees, locally refined grids) would fit the viewer, should a need come up.

## Where such data comes from

- **Geophysical inversions:** gravity, magnetics and EM models on octree meshes (SimPEG's `discretize.TreeMesh`). They are fine near the surface and the stations and coarse at depth.
- **Groundwater and reservoir models with local refinement:** MODFLOW 6 quadtree grids (DISV), and locally refined grids in reservoir simulators.
- **Simulation output read with yt.**

What they share: cells of different sizes, each a box with a center and half-widths, carrying one or more fields.

## Ways to show it, cheapest first

1. **Slices and sections.** A horizontal slice at a depth, or a vertical section along a polyline, cut into an image.
   - **Horizontal slices** fit the existing image path. A slice is a `TileSource` (`@data-exp-lab/geo`) whose `tile(level, tx, ty)` cuts the cells crossing the slice into that tile's pixels. The planner, the loader, `TileMosaic`, draping, colormaps and shared color scales then work unchanged; the slice is drawn on a flat plane at its elevation.
   - **Vertical sections** need one new piece: a vertical "curtain" mesh along the polyline, textured the same way. Sections line up with the hole logs, and the polyline can be drawn on the minimap.
2. **Isosurfaces.** "Where the field exceeds X" becomes a surface layer.
   - vtk.js contours only uniform grids, so resample blocks to uniform first.
   - Contouring each refinement level on its own leaves cracks where the levels meet.
3. **Thresholded cells.** Draw the outer faces of the cells that pass a filter, as blocks. The geometry is computed in `layers`, with a small view under `/vtk`. This is simple, and it reads well for inversion models.
4. **Volume rendering.** vtk.js renders uniform 3D textures.
   - AMR data must first be resampled into bricks at a resolution chosen for the view: tile planning, in three dimensions.
   - It is the most work and the least certain payoff, so it comes last.

## What the viewer already has

- **Layer kinds:** each has its own settings in the document (`LayerKind`, `defaultLayerSettings`).
- **Budgets:** a budget, an estimate and an explicit Fetch for data loaded for the view (`RemoteLayerController`).
- **Level of detail:** for images, through `planTiles`, `TileLoader` and `TileMosaic`.
- **Display:** color scales shared across layers, colormaps, and picking.

## What would be new

- **A layer kind:** a cell mesh, with named fields and refinement levels, as `LayerData`.
- **Placement in the scene:**
  - Meshes come in their own frames, so placing one needs an origin, a rotation about z, a length unit, and whether z is elevation or depth.
  - The scene keeps elevations in feet.
- **Transport:** meshes are large. Two ways, and both can exist:
  - The kernel cuts slices (yt or `discretize` in Python) and sends images, as the widget sends grids now.
  - The kernel sends the cells of a region once, and the browser cuts slices as the view changes. This is how widgyts works, and it keeps panning off the kernel.
- **Cutting slices in the browser:**
  - `@data-exp-lab/yt-tools` (rust-yt-tools, compiled to WebAssembly) already cuts cells into a fixed-resolution image, with an optional slice position.
  - Using it here would take some changes:
    - accept typed arrays without copying them across the WebAssembly boundary;
    - write `f32` (or RGBA) into a buffer the caller supplies;
    - cut one region or tile at a time.
  - It would stay its own repository and package, used as a dependency.
  - Plain TypeScript would do at modest sizes. A prototype should measure both before choosing.

## A first step

1. Write a synthetic octree fixture, generated in a test or by a committed script.
2. Turn depth slices into a `TileSource`, cut in the browser, and draw them as image layers.
3. Measure cutting speed in TypeScript against yt-tools.

This is about the size of the image-tiles work. Vertical sections, thresholded cells and volumes would follow only if slices prove useful.
