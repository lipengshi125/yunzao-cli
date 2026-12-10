import { createServer } from "node:http";

const PORT = Number(process.env.PORT ?? 3000);
const NEWAPI_BASE_URL = (process.env.NEWAPI_BASE_URL ?? "https://yunzao.qzz.io")
  .replace(/\/+$/, "");
const MAX_BODY_BYTES = 1_000_000;

const imageModels = [
  "banana-2.1",
  "banana-pro",
  "gemini-nano-banana-3",
  "gpt-image-2.6",
  "gpt-image-2.5",
  "image-2.5-flare",
  "image-2.5-sunburst",
  "image-2.6-flare",
  "image-2.6-sunburst",
  "seedream-5.5",
  "seedream-5.0-pro",
];

const videoModels = [
  "seedance-2.5",
  "seedance-2.0-mini",
  "seedance-2.0",
  "seedance-2.5-flash",
  "wan3.0-video",
  "happywan",
  "gemini-omni-1.2-flash",
  "grok-imagine-video-1.5-preview",
];

const imageSchema = {
  type: "object",
  properties: {
    model: { type: "string", enum: imageModels },
    prompt: { type: "string", minLength: 1 },
    images: { type: "array", items: { type: "string", format: "uri" }, maxItems: 14 },
    resolution: { type: "string", enum: ["1k", "2k", "4k"] },
    ratio: {
      type: "string",
      enum: ["1:1", "3:4", "4:5", "1:8", "16:9", "3:2", "21:9", "8:1", "9:16", "2:3", "1:4", "4:3", "5:4", "4:1"],
    },
  },
  required: ["model", "prompt", "resolution", "ratio"],
  additionalProperties: false,
};

const videoSchema = {
  type: "object",
  properties: {
    model: { type: "string", enum: videoModels },
    prompt: { type: "string", minLength: 1 },
    modeType: { type: "string", enum: ["mixed2video", "frames2video", "text2video"] },
    images: { type: "array", items: { type: "string", format: "uri" }, maxItems: 9 },
    videos: { type: "array", items: { type: "string", format: "uri" }, maxItems: 3 },
    audios: { type: "array", items: { type: "string", format: "uri" }, maxItems: 3 },
    duration: { type: "integer", minimum: 4, maximum: 15 },
    resolution: { type: "string", enum: ["480p", "720p", "1080p"] },
    ratio: { type: "string", enum: ["9:16", "16:9", "1:1", "4:3", "3:4"] },
  },
  required: ["model", "prompt", "modeType", "duration"],
  additionalProperties: false,
};

const tools = [
  {
    name: "list_media_models",
    description: "List image and video models available through this NewAPI media service.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "create_image_task",
    description: "Submit an asynchronous image generation task. Returns the task ID and initial status. Use get_media_task to check progress and retrieve the result URL.",
    inputSchema: imageSchema,
  },
  {
    name: "create_video_task",
    description: "Submit an asynchronous video generation task. Returns the task ID and initial status. Use get_media_task to check progress and retrieve the result URL.",
    inputSchema: videoSchema,
  },
  {
    name: "get_media_task",
    description: "Get the status and result of an image or video generation task. Completed result URLs are returned in metadata.url.",
    inputSchema: {
      type: "object",
      properties: {
        task_id: { type: "string", minLength: 1 },
        media_type: { type: "string", enum: ["image", "video"] },
      },
      required: ["task_id", "media_type"],
      additionalProperties: false,
    },
  },
];

function jsonRpc(id, result) {
  return { jsonrpc: "2.0", id, result };
}

function jsonRpcError(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}

async function readJsonBody(request) {
  const chunks = [];
  let totalBytes = 0;

  for await (const chunk of request) {
    totalBytes += chunk.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new Error("Request body is too large.");
    }
    chunks.push(chunk);
  }

  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function validateTaskArguments(name, args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    throw new Error("Tool arguments must be a JSON object.");
  }

  if (name === "create_image_task") {
    if (!imageModels.includes(args.model)) throw new Error("Unsupported image model.");
    if (!args.prompt?.trim()) throw new Error("prompt is required.");
    if (!["1k", "2k", "4k"].includes(args.resolution)) throw new Error("Unsupported image resolution.");
    if (!imageSchema.properties.ratio.enum.includes(args.ratio)) throw new Error("Unsupported image ratio.");
    if (args.images !== undefined && (!Array.isArray(args.images) || args.images.length > 14)) {
      throw new Error("images must contain at most 14 URLs.");
    }
  }

  if (name === "create_video_task") {
    if (!videoModels.includes(args.model)) throw new Error("Unsupported video model.");
    if (!args.prompt?.trim()) throw new Error("prompt is required.");
    if (!["mixed2video", "frames2video", "text2video"].includes(args.modeType)) {
      throw new Error("Unsupported modeType.");
    }
    if (!Number.isInteger(args.duration) || args.duration < 4 || args.duration > 15) {
      throw new Error("duration must be an integer from 4 to 15.");
    }
    if (args.images !== undefined && (!Array.isArray(args.images) || args.images.length > 9)) {
      throw new Error("images must contain at most 9 URLs.");
    }
    if (args.videos !== undefined && (!Array.isArray(args.videos) || args.videos.length > 3)) {
      throw new Error("videos must contain at most 3 URLs.");
    }
    if (args.audios !== undefined && (!Array.isArray(args.audios) || args.audios.length > 3)) {
      throw new Error("audios must contain at most 3 URLs.");
    }
  }

  for (const field of ["images", "videos", "audios"]) {
    if (args[field]?.some((value) => typeof value !== "string" || !URL.canParse(value))) {
      throw new Error(`${field} must contain valid URLs.`);
    }
  }
}

async function callNewApi(path, apiKey, options = {}) {
  const response = await fetch(`${NEWAPI_BASE_URL}${path}`, {
    method: options.method ?? "GET",
    headers: {
      authorization: `Bearer ${apiKey}`,
      accept: "application/json",
      ...(options.body ? { "content-type": "application/json" } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });

  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`NewAPI returned a non-JSON response (${response.status}).`);
  }

  if (!response.ok) {
    const message = payload?.error?.message ?? payload?.message ?? `NewAPI request failed (${response.status}).`;
    throw new Error(message);
  }

  return payload;
}

async function runTool(name, args, apiKey) {
  if (name === "list_media_models") {
    return { image_models: imageModels, video_models: videoModels };
  }

  if (name === "create_image_task" || name === "create_video_task") {
    validateTaskArguments(name, args);
    const path = name === "create_image_task" ? "/v1/images" : "/v1/videos";
    return callNewApi(path, apiKey, { method: "POST", body: args });
  }

  if (name === "get_media_task") {
    if (!args?.task_id?.trim()) throw new Error("task_id is required.");
    if (!["image", "video"].includes(args.media_type)) throw new Error("media_type must be image or video.");
    if (args.task_id.includes("/") || args.task_id.includes("\\")) throw new Error("Invalid task_id.");
    const path = args.media_type === "image" ? "/v1/images" : "/v1/videos";
    return callNewApi(`${path}/${encodeURIComponent(args.task_id)}`, apiKey);
  }

  throw new Error(`Unknown tool: ${name}`);
}

async function handleRpc(request, response) {
  let message;
  try {
    message = await readJsonBody(request);
  } catch (error) {
    sendJson(response, 400, jsonRpcError(null, -32700, error.message));
    return;
  }

  const id = message?.id;
  if (message?.jsonrpc !== "2.0" || typeof message.method !== "string") {
    sendJson(response, 400, jsonRpcError(id ?? null, -32600, "Invalid JSON-RPC request."));
    return;
  }

  if (message.method.startsWith("notifications/")) {
    response.writeHead(202, { "cache-control": "no-store" });
    response.end();
    return;
  }

  if (message.method === "initialize") {
    const requestedVersion = message.params?.protocolVersion;
    sendJson(response, 200, jsonRpc(id, {
      protocolVersion: requestedVersion ?? "2025-03-26",
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "newapi-media-mcp", version: "0.1.0" },
      instructions: "Use the media task tools to submit image or video generation jobs and poll their status.",
    }));
    return;
  }

  if (message.method === "ping") {
    sendJson(response, 200, jsonRpc(id, {}));
    return;
  }

  if (message.method === "tools/list") {
    sendJson(response, 200, jsonRpc(id, { tools }));
    return;
  }

  if (message.method === "tools/call") {
    const authorization = request.headers.authorization ?? "";
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      sendJson(response, 401, jsonRpcError(id, -32001, "Provide your NewAPI key as a Bearer token."));
      return;
    }

    const { name, arguments: args = {} } = message.params ?? {};
    try {
      const result = await runTool(name, args, match[1]);
      sendJson(response, 200, jsonRpc(id, {
        content: [{ type: "text", text: JSON.stringify(result) }],
        structuredContent: result,
      }));
    } catch (error) {
      sendJson(response, 200, jsonRpc(id, {
        content: [{ type: "text", text: error.message }],
        isError: true,
      }));
    }
    return;
  }

  sendJson(response, 200, jsonRpcError(id, -32601, `Method not found: ${message.method}`));
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);

  if (url.pathname === "/health" && request.method === "GET") {
    sendJson(response, 200, { status: "ok" });
    return;
  }

  if (url.pathname !== "/mcp") {
    sendJson(response, 404, { error: "Not found" });
    return;
  }

  if (request.method !== "POST") {
    response.writeHead(405, { allow: "POST" });
    response.end();
    return;
  }

  await handleRpc(request, response);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`NewAPI media MCP listening on port ${PORT}`);
});
