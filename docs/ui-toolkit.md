# UI toolkit and JupyterLab

The workbench is hand-written Vue: panels, dialogs, menus and lists, styled with the theme's CSS variables. As plugins add panels and dialogs, accessible behaviour gets harder to keep right by hand: focus trapping, keyboard movement in lists, `aria-*` attributes, popover placement. This note weighs a UI library, and whether JupyterLab should be the host.

## A component library: headless, Vue, adopted piece by piece

**Recommendation: [Reka UI](https://reka-ui.com)** (formerly Radix Vue).
- **Behaviour without a look.** It provides unstyled, accessible primitives: Dialog, Combobox and Listbox, Menu and Context menu, Popover, Tooltip, Tabs, Slider, Toast, Splitter. The theme variables and the compact workbench look stay as they are.
- **Vue 3 native.** No wrapper layer is needed.
- **Adopted piece by piece.** New UI uses it first. The settings dialog and the command palette (focus and list keyboarding) move next, then the layer list's menus.

Not recommended:
- **Styled kits (Vuetify, Quasar, Naive UI, PrimeVue styled):** large bundles, and their own design language fights a dense, scene-first workbench. Theming them to match costs as much as the components save.
- **PrimeVue in unstyled mode:** a workable second choice, with more ready-made components (data table, tree) but a heavier API.

## JupyterLab as the host

There are two different ways to "use Jupyter":

1. **In a notebook**, which already works: the anywidget widget (`python/`) runs the viewer in a cell, with Python on the other side.
2. **JupyterLab as the application shell**, the way JupyterGIS is built: the viewer becomes a JupyterLab extension. Lumino would provide docking panels, its command registry, keybindings, palette and settings, and the extension system. Kernels would sit next to the scene.

**Recommendation: keep the standalone shell, and treat JupyterLab as one more host** (like the desktop app) when people ask for notebooks and the scene in one window with docking.

Reasons not to make JupyterLab the shell now:
- **Hosting:** the viewer runs as static files (GitHub Pages, the desktop app, a folder opened in the browser). JupyterLab needs a Jupyter server.
- **Restricted data:** the static viewer reads a local folder in the browser. Under JupyterLab, the server reads it, which is a different trust and deployment story.
- **Frameworks:** Lumino widgets are not Vue. Every panel would be wrapped, and two UI models would live side by side.

The command model is written so that this later step is cheap:
- **Commands match Lumino's:** each has an id, a title (Lumino's label), a description (caption), `enabled` (isEnabled) and `when` (isVisible), as Lumino's `CommandRegistry` does.
- **Keybindings** are data (trigger to command id), as JupyterLab's are.

A JupyterLab extension could register the viewer's commands in `app.commands` and its keybindings in JupyterLab's settings, and wrap the Vue workbench in one Lumino widget.

## Decision needed

- Adopt Reka UI for new UI, and move the settings dialog and the palette to it first?
- Leave JupyterLab as a later host, as described above?
