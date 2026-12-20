# Management API

Local HTTP/WebSocket API for controlling the sing-box-for-desktop client.

| Parameter | Value |
| --- | --- |
| Host | `127.0.0.1` (loopback only) |
| Default port | `49825` (configurable, range `1024`–`65535`) |
| Transport | HTTP/1.1 + WebSocket, no TLS |
| Format | JSON (`application/json; charset=utf-8`), except `GET /api/v1/ping` (`text/plain`) |
| Base URL | `http://127.0.0.1:<port>` |
| Current API version | `v1` |

Sources of truth for types and implementation:

- [src/main/http/contracts.ts](../src/main/http/contracts.ts) — shared types (`ApiVersionResponse`, `ApiErrorResponse`);
- [src/main/http/routes/v1/contracts.ts](../src/main/http/routes/v1/contracts.ts) — v1 contract;
- [src/main/http/routes/v1/v1-routes.ts](../src/main/http/routes/v1/v1-routes.ts) — v1 HTTP/WS routes;
- [src/main/http/apiVersions.ts](../src/main/http/apiVersions.ts) — version registry;
- [src/main/http/errors.ts](../src/main/http/errors.ts) — error format and handling;
- [src/main/http/auth.ts](../src/main/http/auth.ts) — authentication;
- [src/main/http/apiEvents.ts](../src/main/http/apiEvents.ts) — WebSocket transport, heartbeat, and connection closing.

## Enabling the API and token

1. Enable Management API in the app settings. While the API is disabled, the port is not listening and connections are refused.
2. Settings display a connection string:

   ```text
   127.0.0.1:<port>#<token>
   ```

   The token is generated randomly by the app (64 hex characters) and stored encrypted in `api-token.bin` in the user data directory. Treat the token as an opaque string.
3. Changing the port or regenerating the token restarts the running server. The old token stops working immediately, and active WebSocket connections are closed with code `1001` (`server stopped`).

## Authentication

If the token is non-empty (the app always generates one), **all** requests must be authenticated, including `/api/version` and non-existent paths.

### HTTP

```http
Authorization: Bearer <token>
```

Without the header or with an invalid token, the server responds:

```http
HTTP/1.1 401 Unauthorized
Content-Type: application/json; charset=utf-8
```

```json
{ "status": 401, "message": "invalid authorization" }
```

Example with `curl`:

```bash
API_URL="http://127.0.0.1:49825"
API_TOKEN="<token>"

curl -s -H "Authorization: Bearer $API_TOKEN" "$API_URL/api/version"
```

### WebSocket

A browser `WebSocket` cannot set an `Authorization` header, so the token is passed in the `token` query parameter:

```text
ws://127.0.0.1:49825/api/v1/ws/events?token=<token>
```

For WebSocket requests (`Upgrade: websocket`), only `?token=` is checked; the `Authorization` header is not used. With an invalid token, the handshake is rejected with HTTP `401` and the same JSON error body.

Do not log the full WebSocket URL: the token in the query string can end up in logs.

## Versioning

The API version is part of the path: `/api/v{number}/...`. Currently only version `1` is registered, i.e. `/api/v1/...`.

Rules:

- within a major version, changes are additive only: new endpoints, new optional request/response fields, new WebSocket event types;
- clients must ignore unknown fields and unknown `type` values in events;
- changing/removing existing fields, the error format, semantics, or an event type is only allowed in a new major version (`/api/v2/...`);
- old versions remain mounted alongside new ones.

### `GET /api/version`

Unversioned, stable endpoint for API version negotiation. Requires `Authorization: Bearer <token>`. Its contract only changes by adding new fields.

**Response `200 OK`:**

```ts
interface ApiVersionResponse {
  latest: number;       // highest supported version
  supported: number[];  // all mounted versions, e.g. [1]
  app_version: string;  // desktop app version, e.g. "1.14.10"
}
```

```json
{
  "latest": 1,
  "supported": [1],
  "app_version": "1.14.10"
}
```

How a client should choose a version:

1. Request `GET /api/version`.
2. Pick the highest version from `supported` that the client supports.
3. Use the `/api/v{chosen version}` prefix for all further requests.

If your controller only supports one version, you can call `/api/v1` directly without requesting `/api/version`. A request to an unregistered version (for example, `/api/v9/status`) with a valid token returns `404` in the common error format.

## Errors

All API errors are returned in a unified JSON format:

```ts
interface ApiErrorExtra {
  code?: string;
  details?: unknown;
  [key: string]: unknown;
}

interface ApiErrorResponse extends ApiErrorExtra {
  status: number;   // HTTP response status
  message: string;  // human-readable description
}
```

- `status` and `message` are always present and match the HTTP response status.
- `code`, `details`, and any other fields are optional; clients must ignore unknown fields.
- For programmatic handling, use the HTTP status and, if present, `code`; `message` is meant for display/logs and may change.

Examples:

```json
{ "status": 400, "message": "profileId must be a string" }
```

```json
{ "status": 401, "message": "invalid authorization" }
```

```json
{ "status": 404, "message": "not found" }
```

```json
{ "status": 500, "message": "daemon is not connected: connecting" }
```

If an error comes from Fastify validation (JSON Schema), the `error.validation` array is placed in the optional `details` field:

```json
{
  "status": 400,
  "message": "body/profileId must be string",
  "details": [
    { "instancePath": "/profileId", "message": "must be string" }
  ]
}
```

Notes:

- invalid JSON in the request body produces `400`;
- an unknown path with a valid token returns `404` `{ "status": 404, "message": "not found" }`; without a valid token, `401` is returned before route lookup;
- domain logic errors (daemon not connected, profile not found, service unavailable) currently return HTTP `500` with the error text in `message`.

## API v1

Base prefix: `/api/v1`. All HTTP requests require `Authorization: Bearer <token>`.

### v1 contract types

```ts
interface V1ActiveProfile {
  id: string;
  name: string;
}

interface V1StatusResponse {
  running: boolean;
  connected: boolean;
  activeProfile: V1ActiveProfile | null;
  /** Unix timestamp in milliseconds when the service was started; only when running: true */
  startedFrom?: number;
}

interface V1Profile {
  id: string;
  name: string;
  isActive: boolean;
}

type V1ProfilesResponse = V1Profile[];

type V1PingResponse = "ok";

interface V1StartRequest {
  profileId?: string;
}

interface V1ApiStateData {
  status: V1StatusResponse;
  profiles: V1ProfilesResponse;
}

interface V1ApiStateEvent {
  type: "state";
  data: V1ApiStateData;
}

type V1ApiEvent = V1ApiStateEvent;
```

### `GET /api/v1/ping`

Server availability check. Authentication is required.

- **Response `200 OK`:** `text/plain; charset=utf-8`, body is the string `ok` (not a JSON string, no quotes).
- **Errors:** `401`.

```bash
curl -s -H "Authorization: Bearer $API_TOKEN" "$API_URL/api/v1/ping"
# ok
```

### `GET /api/v1/status`

Current daemon integration state and selected profile.

- **Response `200 OK`:** `V1StatusResponse`.

```json
{
  "running": true,
  "connected": true,
  "activeProfile": {
    "id": "profile-id",
    "name": "My profile"
  },
  "startedFrom": 1766200000000
}
```

If no profile is selected (service not running):

```json
{
  "running": false,
  "connected": true,
  "activeProfile": null
}
```

Fields:

| Field | Type | Description |
| --- | --- | --- |
| `running` | `boolean` | Whether the sing-box service is running |
| `connected` | `boolean` | Whether a connection to the daemon is established |
| `activeProfile` | `{ id, name } \| null` | Selected profile or `null` |
| `startedFrom` | `number` (optional) | Unix timestamp in milliseconds when the service was started (`Date.now()`-compatible, same as in the UI). Present only when `running: true` and the daemon returned the start time; absent when `running: false` |

- **Errors:** `401`.

```bash
curl -s -H "Authorization: Bearer $API_TOKEN" "$API_URL/api/v1/status"
```

### `GET /api/v1/profiles`

List of application profiles.

- **Response `200 OK`:** `V1ProfilesResponse` — JSON array of `V1Profile`.

```json
[
  {
    "id": "profile-id-1",
    "name": "My profile",
    "isActive": true
  },
  {
    "id": "profile-id-2",
    "name": "Work",
    "isActive": false
  }
]
```

| Field | Type | Description |
| --- | --- | --- |
| `id` | `string` | Profile identifier |
| `name` | `string` | Profile name |
| `isActive` | `boolean` | Whether the profile is currently selected as active |

- **Errors:** `401`.

```bash
curl -s -H "Authorization: Bearer $API_TOKEN" "$API_URL/api/v1/profiles"
```

### `POST /api/v1/start`

Starts the sing-box service, optionally selecting a profile first.

**Request body (`Content-Type: application/json`)** — optional:

```ts
interface V1StartRequest {
  profileId?: string;
}
```

- No body, `null`, or `{}` — starts the currently selected profile.
- `{ "profileId": "<id>" }` — selects the specified profile first, then starts the service.
- `profileId: ""` does not select a profile (equivalent to omitting `profileId`).
- If the body is not an object or is an array, or `profileId` is not a string — `400`.

**Response `200 OK`:** `V1StatusResponse` — state after starting.

```json
{
  "running": true,
  "connected": true,
  "activeProfile": {
    "id": "profile-id",
    "name": "My profile"
  },
  "startedFrom": 1766200000000
}
```

**Possible errors:**

| HTTP | Example `message` | When |
| --- | --- | --- |
| `400` | `request body must be an object` | Body is not an object or is an array |
| `400` | `profileId must be a string` | `profileId` is not a string |
| `400` | JSON parse error | Invalid JSON in the body |
| `400` | Fastify validation error | JSON Schema validation error (if a schema is added) |
| `401` | `invalid authorization` | Missing/invalid token |
| `500` | `daemon is not connected: connecting` | No connection to the daemon |
| `500` | `profile not found: <id>` | The specified profile does not exist |
| `500` | `no profile selected` | Starting without a selected profile |

```bash
curl -s -X POST \
  -H "Authorization: Bearer $API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"profileId":"profile-id"}' \
  "$API_URL/api/v1/start"
```

### `POST /api/v1/stop`

Stops the sing-box service. No request body is required.

**Response `200 OK`:** `V1StatusResponse` — state after stopping.

```json
{
  "running": false,
  "connected": true,
  "activeProfile": {
    "id": "profile-id",
    "name": "My profile"
  }
}
```

**Possible errors:**

| HTTP | Example `message` | When |
| --- | --- | --- |
| `401` | `invalid authorization` | Missing/invalid token |
| `500` | `daemon is not available` | Daemon is unavailable |
| `500` | daemon error text | Failed to stop the service |

```bash
curl -s -X POST -H "Authorization: Bearer $API_TOKEN" "$API_URL/api/v1/stop"
```

### `GET /api/v1/ws/events` — WebSocket

WebSocket state event stream.

**Connection:**

```text
ws://127.0.0.1:<port>/api/v1/ws/events?token=<token>
```

The token is required in the `token` query parameter (for `Upgrade: websocket`, the `Authorization` header is not used).

**Server events:**

```ts
type V1ApiEvent = V1ApiStateEvent;

interface V1ApiStateEvent {
  type: "state";
  data: {
    status: V1StatusResponse;
    profiles: V1ProfilesResponse;
  };
}
```

Example message:

```json
{
  "type": "state",
  "data": {
    "status": {
      "running": true,
      "connected": true,
      "activeProfile": {
        "id": "profile-id",
        "name": "My profile"
      },
      "startedFrom": 1766200000000
    },
    "profiles": [
      {
        "id": "profile-id",
        "name": "My profile",
        "isActive": true
      }
    ]
  }
}
```

Stream behavior:

- Immediately after connecting, the server sends the current full `state` snapshot.
- After that, the server sends a **full** `state` snapshot only when the state changes (daemon connection, service status, profiles, selected profile). These are not deltas or incremental updates — each event replaces the entire previous state.
- Events have no `id`/`sequence` and are not buffered for reconnecting clients. On reconnect, simply use the first received `state`.
- Clients must ignore unknown fields and unknown `type` values so new capabilities can be added without changing the API version.
- Only the `state` event type is used on this connection for now; more types may be added in v1.

**Heartbeat (keep-alive):**

- The server sends a protocol-level WebSocket `ping` every 30 seconds.
- The client must reply with `pong` (browser `WebSocket` and standard libraries do this automatically; the `ping` frame is not visible to JS event listeners).
- If no `pong` arrives by the next check, the server calls `terminate()` and removes the connection.
- These are WebSocket protocol frames, not JSON messages: there are no application-level `ping`/`pong` events in the API.

**Closing and reconnecting:**

- When the server stops, changes port, regenerates the token, or the app closes, the server closes all connections with code `1001` and reason `server stopped`.
- When the laptop sleeps and wakes, the server is not restarted: an existing connection may keep working or may be dropped; the heartbeat cleans up dead sockets. Clients must reconnect with a delay (for example, exponential backoff with a cap and jitter) after any `close`/`error`.
- After reconnecting, always use the new initial `state` to synchronize missed changes.

Example client:

```js
function connectEvents({ host, token, onState }) {
  let retryMs = 1000;
  const connect = () => {
    const ws = new WebSocket(
      `ws://${host}/api/v1/ws/events?token=${encodeURIComponent(token)}`,
    );

    ws.addEventListener("open", () => {
      retryMs = 1000;
    });

    ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.type === "state") {
        onState(message.data.status, message.data.profiles);
      }
      // ignore unknown types and fields
    });

    ws.addEventListener("close", () => {
      const delay = retryMs + Math.random() * 250;
      retryMs = Math.min(retryMs * 2, 30_000);
      setTimeout(connect, delay);
    });
  };
  connect();
}
```

## Typical workflow

1. Get the address and token from the app settings (`127.0.0.1:<port>#<token>`).
2. If needed, determine the version: `GET /api/version` with `Authorization: Bearer <token>`.
3. Read the initial state: `GET /api/v1/status` and `GET /api/v1/profiles`.
4. Connect to `ws://127.0.0.1:<port>/api/v1/ws/events?token=<token>` and update your UI from `state` events.
5. Control the service via `POST /api/v1/start` and `POST /api/v1/stop`.
6. If the WebSocket disconnects, reconnect and use the new initial `state`.

## Features and limitations

- The server listens on `127.0.0.1` only; TLS and CORS are not configured. Do not expose the port to external networks or proxy it without your own protection.
- The token is sent in a header for HTTP and in the query string for WebSocket; do not write it to logs or put it in public URLs.
- Requests and responses are not validated by JSON Schema at the Fastify level (apart from manual validation of the `/start` body); the types in `contracts.ts` are a developer contract, not a runtime guarantee. Unknown request body fields are currently ignored.
- The API does not provide event history, pagination, or deltas: the state can always be fetched as a full snapshot via `GET /api/v1/status` + `GET /api/v1/profiles` or from the first WebSocket message.
