# Setting up a gateway for the assistant

The assistant (see the README) runs in the page, and so do its tools. The model is reached through a gateway that the deploying organization runs: an OpenAI-compatible endpoint that signs the person in and holds the model's credentials. This page describes how to set one up so that only your people can use it, only for the viewer, and only with a model approved for your data.

## What the page sends

- One request type: `POST <VITE_ASSISTANT_URL>/chat/completions`, `Content-Type: application/json`, with a streamed (server-sent events) answer. Several requests are made per question, one per tool step (12 at most).
- The body holds the model name from `VITE_ASSISTANT_MODEL`, the instructions, the tool list, the conversation and the tool results. Tool results include the viewer document, layer and table names with their columns, and up to 200 rows of each SQL query. With restricted data, every request contains restricted data.
- No `Authorization` header and no key. The request is sent with the browser's cookies for the gateway (`credentials: 'include'`), so it uses the person's sign-in.

The gateway therefore needs to:
1. sign the person in;
2. reject requests from other sites;
3. add the model's credentials itself;
4. allow only that one request, and only the approved model.

## Rules

- **Never put a key in a `VITE_` variable.** Vite writes every `VITE_` variable into the built JavaScript, where anyone who loads the page can read it. The model's key lives only on the gateway's server.
- **Use a model approved for the data.** With the restricted dataset, everything listed above is restricted data. Use a model that runs on your own hardware (vLLM, Ollama…), or a provider whose agreement covers the data: no training on it, and a stated retention period. If no model is approved, don't build the assistant in.
- **Don't run an open relay.** A gateway that accepts requests without a sign-in lets anyone spend your model budget. It also lets anyone use the gateway as a free model API.
- **Treat the gateway's logs as restricted data**, since they hold everything the assistant read. Turn off logging of request and response bodies, or keep those logs under the same rules as the dataset.

## Recommended layout: same origin

Serve the gateway under the viewer's own site, at `/llm/v1` (the default `VITE_ASSISTANT_URL`), behind the same sign-in as the viewer. The browser then needs no CORS rules and no third-party cookies, and a session cookie set with `SameSite=Lax` is not sent with requests that other sites make.

```
browser ── https://viewer.example.org/ ──▶ reverse proxy (TLS, sign-in)
                                             ├─ /          → the viewer's static files
                                             └─ /llm/v1/chat/completions → model proxy (localhost only)
                                                                             └─ adds the key → model
```

The example below uses nginx, [oauth2-proxy](https://oauth2-proxy.github.io/oauth2-proxy/) for single sign-on (OIDC: Entra ID, Google, Keycloak…) and [LiteLLM](https://docs.litellm.ai/) as the model proxy. Any equivalent works: what matters is the behaviour checked at the end of this page.

### The model proxy

Run it on the same host, or a private network, and bind it to localhost only. This LiteLLM config lists one model under the name the viewer asks for, and reads the provider's key from the server's environment:

```yaml
# litellm.yaml
model_list:
  - model_name: viewer-model            # the name in VITE_ASSISTANT_MODEL
    litellm_params:
      model: azure/your-deployment      # or openai/..., hosted_vllm/..., ollama/...
      api_base: os.environ/AZURE_API_BASE
      api_key: os.environ/AZURE_API_KEY
```

```bash
litellm --config litellm.yaml --host 127.0.0.1 --port 4000
```

A request for any other model name fails, because only listed models are served. If the proxy supports per-user budgets, rate limits or output-token caps, set them there: the page writes the request body, so a limit set by the page would be no limit.

### Sign-in

Run oauth2-proxy with your identity provider, also on localhost. Restrict sign-in to your organization (`--email-domain`, or a group), and make the cookie secure and same-site:

```bash
oauth2-proxy --http-address 127.0.0.1:4180 \
  --provider oidc --oidc-issuer-url https://login.example.org/ \
  --client-id ... --client-secret-file /etc/oauth2-proxy/secret --cookie-secret-file /etc/oauth2-proxy/cookie \
  --email-domain example.org \
  --cookie-secure=true --cookie-samesite=lax \
  --reverse-proxy --set-xauthrequest \
  --upstream static://202
```

### The reverse proxy

```nginx
server {
  listen 443 ssl;
  server_name viewer.example.org;
  # ssl_certificate ...

  # Sign-in endpoints.
  location /oauth2/ {
    proxy_pass http://127.0.0.1:4180;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
  }
  location = /oauth2/auth {
    internal;
    proxy_pass http://127.0.0.1:4180;
    proxy_pass_request_body off;
    proxy_set_header Content-Length "";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
  }

  # The viewer, behind the same sign-in.
  location / {
    auth_request /oauth2/auth;
    error_page 401 = @signin;
    root /srv/zmap-viewer;   # the built dist/
    try_files $uri $uri/ /index.html;
  }

  location @signin { return 302 /oauth2/start?rd=$scheme://$host$request_uri; }

  # The one model request the viewer makes.
  location = /llm/v1/chat/completions {
    auth_request /oauth2/auth;
    auth_request_set $user $upstream_http_x_auth_request_email;

    limit_except POST { deny all; }
    if ($http_origin !~ "^(https://viewer\.example\.org)?$") { return 403; }
    if ($content_type !~ "^application/json") { return 415; }
    client_max_body_size 4m;

    proxy_pass http://127.0.0.1:4000/v1/chat/completions;
    proxy_set_header Authorization "";       # the page's headers never reach the model proxy as credentials
    proxy_set_header Cookie "";              # nor its session cookie
    proxy_set_header X-Viewer-User $user;    # for per-person logs and limits, if the proxy uses it
    proxy_http_version 1.1;
    proxy_buffering off;                     # stream the answer as it is written
    proxy_read_timeout 300s;
  }

  # Nothing else of the model proxy is reachable (models list, files, keys, admin UI...).
  location /llm/ { return 404; }
}
```

Then build the viewer:

```bash
VITE_ASSISTANT=1 VITE_ASSISTANT_MODEL=viewer-model npm run build
```

`VITE_ASSISTANT_URL` can be left out: it defaults to `/llm/v1` on the viewer's own site. If you use a Content-Security-Policy, `connect-src 'self'` covers it.

Notes on the example:
- The `Origin` check refuses requests that other sites' pages make with the person's cookie. Browsers send `Origin` with every cross-site POST. A request with no `Origin` header, from a script or curl, still needs the sign-in cookie.
- The `Content-Type` check means a plain HTML form on another site can't post to the gateway.
- If the model proxy has its own key (LiteLLM's `master_key`), have nginx add it with `proxy_set_header Authorization "Bearer ..."` in place of the empty header. The key stays on the server.

## Other layouts

**Gateway on another host of the same site** (`viewer.example.org` and `llm.example.org`). These are the same *site*, so a `SameSite=Lax` cookie for `.example.org` is still sent, but they are different *origins*, so the gateway must answer CORS:

- reply to the `OPTIONS` preflight;
- send `Access-Control-Allow-Origin: https://viewer.example.org` (the exact origin, never `*`) and `Access-Control-Allow-Credentials: true`;
- send `Access-Control-Allow-Methods: POST` and `Access-Control-Allow-Headers: content-type`.

Build with `VITE_ASSISTANT_URL=https://llm.example.org/v1`, and keep the `Origin` check, with the viewer's origin.

**Gateway on another site** (`viewer.example.org` and `llm.other.net`). The cookie would have to be `SameSite=None; Secure`, and browsers that block third-party cookies (Safari, and Firefox and Chrome in their stricter modes) won't send it. Avoid this layout: put a same-origin path in front of the gateway instead.

## Personal keys: Lumen and similar services

Some services give each person their own API key and accept requests from any web page. One is [Lumen](https://lumen.ncsa.illinois.edu/help/api), NCSA's LLM service: it is OpenAI-compatible at `https://lumen.ncsa.illinois.edu/v1`, answers CORS for any origin without cookies, and takes a key made under Profile → API Keys. Such a service can be used in two ways.

**Each person's own key** (no gateway):

```bash
VITE_ASSISTANT=1 VITE_ASSISTANT_AUTH=key VITE_ASSISTANT_URL=https://lumen.ncsa.illinois.edu/v1 npm run build
```

- The Assistant panel asks for the person's key. The key is held in the page's memory only: it is never stored, put in the document, or saved in views or links, and a reload asks for it again. It is sent only to `VITE_ASSISTANT_URL`, in an `Authorization: Bearer` header, without cookies.
- Without `VITE_ASSISTANT_MODEL`, the panel lists the service's models (`GET /models`, with the key) and the person picks one. The choice is remembered on that computer. Name a model in the build to fix it.
- The panel explains the service's errors. On Lumen, a model that needs consent (`consent_required`) has to be acknowledged in Lumen's Model Dashboard first. A used-up allowance (`insufficient_quota`) and rate limits (429) are reported as such.
- **Any code running in the page can reach a key held there.** That includes Python in the page: Pyodide can use the page's JavaScript, and a Python modifier step in an opened view runs when the view opens. Ask people to make a key with a short expiry (Lumen offers 1 day to 1 year) for the viewer alone, and to revoke it if in doubt. Open views and links only from people you trust.
- With a Content-Security-Policy, allow the service in `connect-src` (`connect-src 'self' https://lumen.ncsa.illinois.edu`); [security.md](security.md) gives a full policy.

**A gateway holding one key**, as above, with the service as the upstream model. For LiteLLM:

```yaml
model_list:
  - model_name: viewer-model
    litellm_params:
      model: openai/<a Lumen model id>         # an OpenAI-compatible upstream
      api_base: https://lumen.ncsa.illinois.edu/v1
      api_key: os.environ/LUMEN_API_KEY        # a project or service key, on the server only
```

This keeps every key off the page and adds your own sign-in, logging rules and limits. Use it when the people using the viewer have no accounts on the service. Use it as well when the page may hold code you don't control.

**Either way, the data rules above apply.** Lumen says conversation content is not retained, and only usage metadata (requests, tokens, cost) is recorded. Its help pages say nothing about which kinds of data may be sent. Before restricted data goes to it, get that approved with the data's owners and NCSA (help@ncsa.illinois.edu, subject "Lumen"). Check that the chosen model supports tool calls. The assistant needs them, and `GET /v1/models` or the Model Dashboard lists each model's abilities.

## Checking it

From a machine without a session (the gateway should refuse all of these):

```bash
U=https://viewer.example.org/llm/v1
curl -si -X POST $U/chat/completions -H 'content-type: application/json' -d '{}' | head -1   # 401 or 302: not signed in
curl -si $U/models | head -1                                                                  # 404 (or 401)
```

Signed in, in the browser's developer tools (Console, on the viewer's page):

```js
// 200: streams an answer
await fetch('/llm/v1/chat/completions', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ model: 'viewer-model', stream: true, messages: [{ role: 'user', content: 'Say hello.' }] }) }).then(r => r.status)
// an error: a model that is not listed
await fetch('/llm/v1/chat/completions', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ model: 'some-other-model', messages: [{ role: 'user', content: 'hi' }] }) }).then(r => r.status)
```

From a page on another site, the same `fetch` should get a 403 (the `Origin` check) or be blocked by the browser.

Finally, open the viewer's Assistant panel (Alt+7) and ask about the scene. The model proxy's log should show the requests under the person's name, for the model you expected.
