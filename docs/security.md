# Security: code in the page, and restricted deployments

What can reach the data in a viewer page, what the viewer does about it, and what to add when a deployment serves restricted data.

## What is at risk

Everything the viewer shows is in the page: every surface, hole set, table and point layer that is loaded. Any code running in the page can read all of it and send it elsewhere. The same code can also do the following:

- **Use the person's sign-ins.** It can send requests to any server that the page reaches with cookies, such as a Girder server or an assistant gateway. It cannot read a protected cookie, but it can still make requests with it. Through a Girder server, that can mean more data than is loaded in the page.
- **Read the assistant key.** In builds where people paste their own key for a service such as Lumen, the key is held in the page's memory only, but code in the page can still reach it.
- **Change what the page shows.** It can alter the display to mislead, or show a fake sign-in prompt.

The viewer's own code is reviewed. Two things bring in code it did not write:

- **Python.** Pyodide runs on the page's main thread, with the viewer's own access: `import js` reaches `fetch`, storage and the page. This covers modifier steps, Python charts and the Python panel. SQL (DuckDB) is not a risk here: it runs with external access and extensions turned off.
- **Documents from other people.** A saved view, a view link or a desktop scene file can carry Python in its modifiers, stacks and charts, and the assistant can write Python into the document. Modifiers and charts run as soon as they are opened.

So the case to defend against is someone getting a person to open a view that carries Python. A second case is at least as likely: a well-meaning script that sends data somewhere by mistake, for example by calling an online service with the table it is working on.

## What the viewer does

**It asks before running Python that someone else wrote.** The viewer asks before running Python that arrived with an opened view, a view link, a desktop scene file or from the assistant (`src/python/consent.ts`). A dialog shows the code and what it could do; **Don't run** is the default, and closing the dialog runs nothing. Declined code does not run again until the page is reloaded. If the person edits the script, the edited version runs: they have then changed it themselves.

Code runs without asking when it comes from:

- the person's own edits, including undo and redo;
- the example the viewer adds (Load example);
- a Jupyter notebook driving the widget, since the notebook's kernel already runs that person's Python.

The dialog only helps if people read it. It does not stop code they agree to from doing anything in the list above.

**Charts reach nothing outside the page.** Vega charts read no URLs or files: a chart's data must be in its spec. Chart expressions are interpreted rather than evaluated as JavaScript, so a Content-Security-Policy need not allow `unsafe-eval`.

**Other protections:**

- The assistant and shared viewpoints are left out of builds unless they are turned on, and the Pages build refuses the assistant. Basemaps are off by default.
- DuckDB runs without external access or extensions.
- Assistant keys are never stored (see [assistant-gateway.md](assistant-gateway.md#personal-keys-lumen-and-similar-services)).

## Restricted deployments: limit where the page can connect

A Content-Security-Policy header tells the browser which servers the page may connect to. With one, a script that tries to send data to any other server is refused, whoever wrote it. This is the main protection against mistakes, and it costs nothing at run time.

This policy was checked against a production build, with:

- the example charts, including an Altair chart with a brush and two matplotlib charts;
- strip logs;
- a modifier stack;
- the Python and SQL panels.

With it, Python's `fetch` to any other host is blocked:

```
Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; connect-src 'self' https://cdn.jsdelivr.net; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'
```

With Caddy (see [deployment.md](deployment.md)), put it in the site block:

```
header Content-Security-Policy "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://cdn.jsdelivr.net; connect-src 'self' https://cdn.jsdelivr.net; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'"
```

**Add to `connect-src` only what the deployment uses:**

| Feature | Add |
|---|---|
| Python (Pyodide and its packages) | `https://cdn.jsdelivr.net`, in `script-src` and `connect-src` (already in the policy above; remove it if Python is not used) |
| Assistant through a gateway on the same site | nothing (`'self'`) |
| Assistant with personal keys | the service, such as `https://lumen.ncsa.illinois.edu` |
| Girder | the Girder server's origin |
| Remote layers and catalogs | each source's origin, or leave remote layers out |
| Basemaps | the tile server, or leave basemaps off (the default) |
| Shared viewpoints | the Nostr relays, as `wss://` origins; for restricted data, build without `VITE_SHARING` instead |

If something stops working, the browser console names the directive that refused it.

**What the policy does not stop:**

- **jsDelivr.** While Python is used, code can still send requests to jsDelivr. The requests go to jsDelivr, not to a server of the sender's choosing, but hosting Pyodide on the viewer's own site would remove this.
- **Navigation.** Code can send the person's browser to another site with data in the address, with `location` or `window.open`, and no Content-Security-Policy setting stops that.
- **WebRTC.** Peer connections are outside the policy, in the browsers the viewer supports.

So the policy stops accidents and casual attempts, not a determined attacker whose code the person agreed to run. That needs Python in a sandbox: a worker in an isolated frame with no network access except the package host.

## What people should know

For anyone using a deployment with restricted data:

- Open views, links and scene files only from people you work with, and read the code before choosing **Run**.
- Don't paste Python from elsewhere into the Python panel without reading it: it runs with the same access as the viewer.
- Use an assistant key with a short expiry, and forget it when you are done.
