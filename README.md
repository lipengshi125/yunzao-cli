# NewAPI Media MCP

A small stateless Streamable HTTP MCP server for submitting image and video jobs to a NewAPI-compatible service.

The same project includes a CLI for users and Codex to run from a local terminal. The CLI submits jobs directly to NewAPI and can poll and download completed results.

## Tools

- `list_media_models` lists the configured image and video model names.
- `create_image_task` submits a job to `POST /v1/images`.
- `create_video_task` submits a job to `POST /v1/videos`.
- `get_media_task` polls `GET /v1/images/{task_id}` or `GET /v1/videos/{task_id}`.

The completed task response is returned as provided by NewAPI, including `metadata.url`. The server does not fetch or rewrite result URLs.

## Run

Requires Node.js 20 or newer.

```powershell
$env:NEWAPI_BASE_URL = "https://yunzao.qzz.io"
$env:PORT = "3000"
npm start
```

Expose `/mcp` through an HTTPS reverse proxy before connecting a remote MCP client. `/health` provides a simple health check.

## CLI

The CLI has no runtime dependencies and requires Node.js 20 or newer. From this project directory:

```powershell
$env:NEWAPI_API_KEY = "your-user-key"
node .\src\cli.mjs models
node .\src\cli.mjs balance
node .\src\cli.mjs usage
node .\src\cli.mjs image --model banana-2.1 --prompt "A red fox in snow" --resolution 2k --ratio 16:9 --wait --output .\generated
node .\src\cli.mjs video --model seedance-2.5 --prompt "Aerial view of a forest" --mode text2video --duration 5 --wait --output .\generated
```

After publishing the package to npm, users can install it globally with `npm install --global newapi-media-mcp`, then run `newapi-media`. Until it is published, users can clone or download this project and run the `node` commands above. Codex can call the CLI from its terminal after the CLI and `NEWAPI_API_KEY` are configured on that user's machine.

`balance` reads `/v1/dashboard/billing/subscription`. `usage` reads `/v1/dashboard/billing/usage` for `2023-01-01` through tomorrow by default. Pass `--start-date YYYY-MM-DD --end-date YYYY-MM-DD` to select another period. Both commands are read-only and return the NewAPI JSON response.

## Codex Skill

1. Clone or download this repository and open its root folder as a Codex workspace. Start a new chat in that workspace to load the [Yunzao Skill](.agents/skills/yunzao-media/SKILL.md).
2. Create a Yunzao API key and set the user environment variable `NEWAPI_API_KEY` locally. On Windows, use **Edit environment variables for your account**, then restart Codex. On macOS or Linux, you can enter the key in a local Bash session with `read -r -s -p 'Yunzao API key: ' NEWAPI_API_KEY`, run `export NEWAPI_API_KEY`, and start Codex CLI from that session. Keep the key out of chat and the repository.
3. Try `$yunzao-media 列出云造支持的图片和视频模型`. This reads the CLI's bundled model list without consuming credits or validating the key.
4. To create media, tell `$yunzao-media` what you want and confirm the generation request when prompted. The Skill runs the local CLI against Yunzao and can download completed results to your workspace.

## User credentials

Each user supplies their own NewAPI key as the MCP connection's Bearer token. The server reads it from the incoming `Authorization` header and forwards it only to NewAPI. It does not store keys. Configure the MCP client with the remote server URL and its supported bearer-token setting. For Codex CLI, the server can be added with `codex mcp add newapi-media --url https://YOUR-HOST/mcp --bearer-token-env-var NEWAPI_API_KEY` after the user sets that environment variable.

## Notes

- Model names and parameter constraints are based on the API details supplied for this prototype.
- The video and image result formats are passed through unchanged.
- HTTPS termination, rate limiting, request logging policy, and per-user model entitlement remain deployment responsibilities.
