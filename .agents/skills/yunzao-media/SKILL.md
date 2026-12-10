---
name: yunzao-media
description: Generate images or videos with 云造 (Yunzao), list Yunzao models, check Yunzao task status, or download a completed Yunzao result. Use when the user requests 云造, Yunzao, or $yunzao-media.
---

# Yunzao image and video creation

Use the repository's Node.js CLI to submit jobs to `https://yunzao.qzz.io`. The CLI has no third-party runtime dependencies and requires Node.js 20 or newer.

## Before calling the API

1. Run these examples from the root of the Yunzao checkout. Find `src/cli.mjs` three directories up from the Skill directory if Codex was opened in a different subdirectory. Use `node ./src/cli.mjs --help` if command syntax is unclear.
2. For API calls, use the user's `NEWAPI_API_KEY` from the process environment and set `NEWAPI_BASE_URL` to `https://yunzao.qzz.io` for the CLI process. If the key is missing, direct the user to the local setup instructions in the repository README. Keep the key out of chat, command arguments, output, and repository files.
3. Use `node ./src/cli.mjs models` to find model IDs. This reads a list bundled with the CLI. NewAPI determines current availability and account access. Use this local command to check installation without submitting a generation task.

## Check quota and usage

When the user asks about remaining API quota, run the read-only subscription query:

```sh
node ./src/cli.mjs balance
```

Report the returned quota fields without guessing missing values. When the user asks how much has been used, run the read-only usage query:

```sh
node ./src/cli.mjs usage
```

By default, usage covers `2023-01-01` through tomorrow, as required by NewAPI's date-range endpoint. A custom range can be supplied with `--start-date YYYY-MM-DD --end-date YYYY-MM-DD`. The endpoint returns `total_usage` for that period. Report it as the API's usage value, not as remaining balance. These queries do not create media tasks or consume generation credits.

## Generate images

Image tasks require a model, prompt, resolution (`1k`, `2k`, or `4k`), and ratio. Up to 14 reference image URLs are supported.

```sh
node ./src/cli.mjs image --model banana-2.1 --prompt 'A red fox in a snowy forest' --resolution 2k --ratio 16:9
```

## Generate videos

Video tasks require a model, prompt, mode (`text2video`, `mixed2video`, or `frames2video`), and duration from 4 to 15 seconds. The CLI accepts up to 9 image URLs, 3 video URLs, and 3 audio URLs. Resolution and ratio are optional.

```sh
node ./src/cli.mjs video --model seedance-2.5 --prompt 'A slow aerial shot over a misty forest' --mode text2video --duration 5 --resolution 720p --ratio 16:9
```

Pass each reference URL with a separate `--image`, `--video`, or `--audio` flag as appropriate. For `frames2video`, pass the two image URLs in start-to-end order. Ask for accessible URLs when the user supplies local files. Use the requested model and settings when supported. If NewAPI rejects them, report the error before changing the request.

## Credits and task submission

Generating images or videos may consume the user's NewAPI balance. Tell the user before submitting and get confirmation for the current generation request. If the user has already confirmed that request, proceed. To verify API access without generating media, query an existing task ID supplied by the user.

## Check or resume a task

Submit separately from polling so Codex can retain and report the `task_id` or `id` immediately. Query that task by media type. `--wait` polls every 5 seconds while the task is queued or running. If waiting is interrupted or the download fails, resume using the same ID. If submission times out without an ID, report that the API may have accepted the request before attempting another submission.

```sh
node ./src/cli.mjs task --type image --id TASK_ID --wait --output ./generated
node ./src/cli.mjs task --type video --id TASK_ID --wait --output ./generated
```

For a single status check, omit `--wait` and `--output`. Give the user the downloaded file path on completion, or the Yunzao result URL from `metadata.url` if a link was requested. If the task failed, report the returned error code and message when available.

## Shell quoting

Quote prompts as one argument using the active shell's rules. In PowerShell, single-quoted strings are literal and an apostrophe inside a string is doubled. Do not put the API key in command arguments.
