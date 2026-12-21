# Demo script

A walkthrough of about 15 minutes on the synthetic dataset. It shows how someone new to the viewer finds things (the command palette, tooltips, the panels) and then uses them: layers, images, drill holes, sample points, SQL, saving and sharing a view, and shortcuts. Every step works with the synthetic data alone, and the viewer contacts no other host (basemaps stay off).

## Before the demo

```bash
npm install
npm run synth      # writes .synthetic/, the default dataset
npm run dev        # open the URL Vite prints
```

- Use a window of about 1400×900 or larger, and zoom the browser to 110–125% for a projector.
- Open the SQL panel once before you start, so DuckDB is loaded when you need it.
- Reload the page just before you begin, so the camera and layers start from the defaults.

Bold text is what to say; the rest is what to do.

## 1. The workbench (1 min)

**"This is a viewer for subsurface structure: eight formation tops from a model, plus maps, drill holes and samples, all synthetic here."**

- Point out the four areas: the toolbar at the top, the activity bar and layer list on the left, the scene, and the compass and minimap at the right.
- Drag in the scene to move, right-drag to orbit, and scroll to zoom.
- Hover a toolbar button: **"Every tooltip shows the command's shortcut."**

## 2. Finding things: the command palette (2 min)

**"You never need to remember where something lives."**

- Press **Ctrl+K** (⌘K on a Mac; also Ctrl+Shift+P or F1). Every command from every plugin is listed, with its keys and SpaceMouse buttons.
- Type `look`; "Look down" comes first. Press **Enter**: the camera looks straight down.
- Press **N** to face north, then **Home** to reset the camera.
- Open the palette again: **"Commands I used recently come first."**
- Type `sql` or `layers`: panels are commands too. Press **Escape**.

## 3. The scene settings (1 min)

- Press **Alt+2** (Scene panel). Drag **Vertical exaggeration** to 50×: **"The structure is subtle; exaggerate it."**
- Switch **Coloring** from *Unit color* to *Elevation*: each top is coloured by depth.
- Set it back to *Unit color* and 25×, then press **Alt+1** for Layers.

## 4. Maps on the surfaces (2 min)

- In Layers, check **Synthetic map (tiled)** and click its name. The properties panel opens below the list.
- **"A tiled image pyramid: it loads only the tiles you look at."**
- Check **Drape on a surface**; it drapes on Layer 1 top. Orbit to show the image following the surface.
- Try a different **Colormap**, then uncheck the map.

## 5. Drill holes and their logs (3 min)

- Click **Synthetic holes** (104 holes). In its properties, **Shows** switches between formation, lithology and the gamma curve. A few of the holes are angled: seen from the side, they lean away from their collars.
- Click **Show 104 logs**. The Charts panel opens at the bottom on **Strip logs**: a map of the collars and a strip log for each hole.
- **Sort** by *Total depth*.
- Set **Datum** to *Flatten on a top*, **On** *Top of Layer 3 (formation)*: **"Every log hangs from the same formation top, so thickness changes jump out."**
- Close the bottom dock (its ×) and uncheck **Synthetic holes**.

## 6. Sample points with many channels (2 min)

**"A CSV of 2,500 samples: position, assays, density and lithology."**

- Click **Synthetic samples**. Set **Color by** to `Au_ppb`, the colormap to *Inferno*, and the range to 0 to 100.
- Set **Color by** to `lithology`: categories get distinct colours and a key.
- Click a point in the scene: a card shows that sample's full row. Close it with ×.

## 7. Asking questions with SQL (3 min)

**"Every point layer is also a table. DuckDB runs in the browser, locked down: no files, no network."**

- Press **Alt+5** (SQL). The starter query is already written for this data; press **Run** (or **Ctrl+Enter**).
- Replace it with:

  ```sql
  SELECT sample_id, x, y, z, Au_ppb, Cu_ppm, lithology
  FROM synthetic_samples
  WHERE Au_ppb > 100 AND lithology = 'Shale'
  ORDER BY Au_ppb DESC
  ```

  It returns 56 rows.
- Click **Add as layer**. "SQL result 1" appears under *Added*. Hide **Synthetic samples**, select the new layer, raise the point size and colour it by `Cu_ppm`: **"The high-gold shale samples, and their copper."**
- A summary query:

  ```sql
  SELECT lithology, count(*) AS n, round(avg(Au_ppb), 1) AS au,
         round(quantile_cont(Au_ppb, 0.9), 1) AS au_p90,
         round(corr(Au_ppb, Cu_ppm), 2) AS au_cu
  FROM synthetic_samples GROUP BY ALL ORDER BY au DESC
  ```

## 8. Saving and sharing the view (1 min)

**"Everything I changed is a small document: camera, layers, colours, exaggeration."**

- Click **Copy link** and open it in a new tab: the same view, from the link alone.
- **Save view** (Ctrl+S) writes it as a JSON file, and **Open view** (Ctrl+O) restores it.
- A view does not contain the data. Layers added from SQL are not kept in it.

## 9. Making it yours: settings and shortcuts (1 min)

- Press **Ctrl+,** (Settings). Use the arrow keys to move between sections.
- In **Shortcuts and buttons**, find *SQL panel* (Viewer: SQL panel), click **+ key** and press **Shift+Q**. The viewer warns that Shift+Q also moves the camera while the scene has the focus. **"It tells you about clashes before they bite."**
- Type `sql` in **Find a command** to show only that row. Click the **×** on the new Shift+Q to remove it (or **Reset all**), then press **Escape**.
- **"With a SpaceMouse, its buttons can be bound to any command the same way."**

## If something goes wrong

- **Blank scene:** press **Home**, or **Zoom to selection** with a layer selected.
- **SQL says it is loading:** wait for DuckDB, which loads once; open the panel before the demo.
- **Shortcuts do nothing:** a dialog may be open, or the focus is in a text field. Click the scene first.
