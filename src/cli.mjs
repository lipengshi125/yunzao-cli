#!/usr/bin/env node

import { mkdir, writeFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import process from "node:process";

const BASE_URL = (process.env.NEWAPI_BASE_URL ?? "https://yunzao.qzz.io").replace(/\/+$/, "");
const API_KEY = process.env.NEWAPI_API_KEY;

const imageModels = [
  "banana-2.1", "banana-pro", "gemini-nano-banana-3", "gpt-image-2.6", "gpt-image-2.5",
  "image-2.5-flare", "image-2.5-sunburst", "image-2.6-flare", "image-2.6-sunburst",
  "seedream-5.5", "seedream-5.0-pro",
];

const videoModels = [
  "seedance-2.5", "seedance-2.0-mini", "seedance-2.0", "seedance-2.5-flash",
  "wan3.0-video", "happywan", "gemini-omni-1.2-flash", "grok-imagine-video-1.5-preview",
];

const imageRatios = ["1:1", "3:4", "4:5", "1:8", "16:9", "3:2", "21:9", "8:1", "9:16", "2:3", "1:4", "4:3", "5:4", "4:1"];
const videoRatios = ["9:16", "16:9", "1:1", "4:3", "3:4"];

function usage() {
  process.stdout.write(`NewAPI media CLI

Usage:
  newapi-media models
  newapi-media balance
  newapi-media usage [--start-date YYYY-MM-DD] [--end-date YYYY-MM-DD]
  newapi-media image --model MODEL --prompt TEXT --resolution 1k|2k|4k --ratio RATIO [--image URL ...] [--wait] [--output DIR]
  newapi-media video --model MODEL --prompt TEXT --mode MODE --duration SECONDS [--resolution 720p] [--ratio 9:16] [--image URL ...] [--video URL ...] [--audio URL ...] [--wait] [--output DIR]
  newapi-media task --type image|video --id TASK_ID [--wait] [--output DIR]

Environment:
  NEWAPI_API_KEY    Required NewAPI bearer key
  NEWAPI_BASE_URL   API base URL (default: https://yunzao.qzz.io)

Read-only account queries:
  balance           Show the API key's subscription quota
  usage             Show cumulative API usage (default: 2023-01-01 through tomorrow)

Examples:
  newapi-media image --model banana-2.1 --prompt "A red fox in snow" --resolution 2k --ratio 16:9 --wait --output ./generated
  newapi-media video --model seedance-2.5 --prompt "Aerial view of a forest" --mode text2video --duration 5 --wait --output ./generated
`);
}

function parseOptions(tokens) {
  const options = {};
  const positional = [];

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }

    const name = token.slice(2);
    if (["wait"].includes(name)) {
      options[name] = true;
      continue;
    }

    const value = tokens[index + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for --${name}`);
    }
    index += 1;

    if (["image", "video", "audio"].includes(name)) {
      const key = `${name}s`;
      options[key] ??= [];
      options[key].push(value);
    } else {
      options[name] = value;
    }
  }

  return { options, positional };
}

function requireValue(options, name) {
  const value = options[name];
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`--${name} is required.`);
  }
  return value;
}

async function apiRequest(path, { method = "GET", body } = {}) {
  if (!API_KEY) {
    throw new Error("Set NEWAPI_API_KEY to your NewAPI key before running this command.");
  }

  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${API_KEY}`,
      accept: "application/json",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });

  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`NewAPI returned a non-JSON response (${response.status}).`);
  }

  if (!response.ok) {
    throw new Error(data?.error?.message ?? data?.message ?? `NewAPI request failed (${response.status}).`);
  }
  return data;
}

function validateMediaOptions(type, options) {
  const models = type === "image" ? imageModels : videoModels;
  if (!models.includes(options.model)) {
    throw new Error(`Unsupported ${type} model. Run "newapi-media models" to list supported names.`);
  }
  requireValue(options, "prompt");

  if (type === "image") {
    if (!["1k", "2k", "4k"].includes(options.resolution)) throw new Error("--resolution must be 1k, 2k or 4k.");
    if (!imageRatios.includes(options.ratio)) throw new Error(`--ratio must be one of ${imageRatios.join(", ")}.`);
    if (options.images && options.images.length > 14) throw new Error("At most 14 --image URLs are supported.");
    return {
      model: options.model,
      prompt: options.prompt,
      ...(options.images ? { images: options.images } : {}),
      resolution: options.resolution,
      ratio: options.ratio,
    };
  }

  const duration = Number(options.duration);
  if (!Number.isInteger(duration) || duration < 4 || duration > 15) {
    throw new Error("--duration must be an integer from 4 to 15.");
  }
  if (!["mixed2video", "frames2video", "text2video"].includes(options.mode)) {
    throw new Error("--mode must be mixed2video, frames2video or text2video.");
  }
  if (options.images && options.images.length > 9) throw new Error("At most 9 --image URLs are supported.");
  if (options.videos && options.videos.length > 3) throw new Error("At most 3 --video URLs are supported.");
  if (options.audios && options.audios.length > 3) throw new Error("At most 3 --audio URLs are supported.");
  if (options.ratio && !videoRatios.includes(options.ratio)) throw new Error(`--ratio must be one of ${videoRatios.join(", ")}.`);

  return {
    model: options.model,
    prompt: options.prompt,
    modeType: options.mode,
    ...(options.images ? { images: options.images } : {}),
    ...(options.videos ? { videos: options.videos } : {}),
    ...(options.audios ? { audios: options.audios } : {}),
    duration,
    ...(options.resolution ? { resolution: options.resolution } : {}),
    ...(options.ratio ? { ratio: options.ratio } : {}),
  };
}

function taskPath(type, id) {
  if (!["image", "video"].includes(type)) throw new Error("--type must be image or video.");
  if (!id || id.includes("/") || id.includes("\\")) throw new Error("Invalid task ID.");
  const collection = type === "image" ? "images" : "videos";
  return `/v1/${collection}/${encodeURIComponent(id)}`;
}

function validateDate(value, optionName) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`--${optionName} must use YYYY-MM-DD format.`);
  }

  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error(`--${optionName} must be a valid calendar date.`);
  }
  return value;
}

function getTomorrowLocalDate() {
  const date = new Date();
  date.setDate(date.getDate() + 1);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

async function downloadResult(data, outputDirectory) {
  const resultUrl = data?.metadata?.url;
  if (!resultUrl) throw new Error("Task completed, but the response has no metadata.url to download.");

  const parsedUrl = new URL(resultUrl);
  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    throw new Error("Result URL must use HTTP or HTTPS.");
  }

  const response = await fetch(parsedUrl, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Could not download result (${response.status}).`);

  const contentType = response.headers.get("content-type") ?? "";
  const extensionByType = contentType.includes("image/")
    ? `.${contentType.split("image/")[1].split(";")[0].replace("jpeg", "jpg")}`
    : contentType.includes("video/")
      ? `.${contentType.split("video/")[1].split(";")[0]}`
      : extname(parsedUrl.pathname) || ".bin";
  const safeBaseName = basename(parsedUrl.pathname).replace(/[^\w.-]/g, "_") || `result${extensionByType}`;
  const filename = extname(safeBaseName) ? safeBaseName : `${safeBaseName}${extensionByType}`;
  const targetDirectory = resolve(outputDirectory);
  await mkdir(targetDirectory, { recursive: true });
  const targetPath = join(targetDirectory, filename);
  await writeFile(targetPath, Buffer.from(await response.arrayBuffer()));
  process.stdout.write(`Downloaded result to ${targetPath}\n`);
}

async function pollUntilFinished(path) {
  while (true) {
    const data = await apiRequest(path);
    process.stdout.write(`${JSON.stringify(data)}\n`);

    if (data.status === "completed") return data;
    if (data.status === "failed" || data.status === "cancelled") {
      throw new Error(data?.metadata?.message ?? `Task ended with status ${data.status}.`);
    }

    await new Promise((resolveDelay) => setTimeout(resolveDelay, 5_000));
  }
}

async function main() {
  const [command, ...tokens] = process.argv.slice(2);
  if (!command || command === "help" || command === "--help" || command === "-h") {
    usage();
    return;
  }

  if (command === "models") {
    process.stdout.write(`${JSON.stringify({ image_models: imageModels, video_models: videoModels }, null, 2)}\n`);
    return;
  }

  const { options } = parseOptions(tokens);
  if (command === "balance") {
    const data = await apiRequest("/v1/dashboard/billing/subscription");
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
    return;
  }

  if (command === "usage") {
    const startDate = validateDate(options["start-date"] ?? "2023-01-01", "start-date");
    const endDate = validateDate(options["end-date"] ?? getTomorrowLocalDate(), "end-date");
    if (startDate > endDate) throw new Error("--start-date must be on or before --end-date.");

    const query = new URLSearchParams({ start_date: startDate, end_date: endDate });
    const data = await apiRequest(`/v1/dashboard/billing/usage?${query}`);
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
    return;
  }

  if (command === "image" || command === "video") {
    const body = validateMediaOptions(command, options);
    const path = command === "image" ? "/v1/images" : "/v1/videos";
    const created = await apiRequest(path, { method: "POST", body });
    process.stdout.write(`${JSON.stringify(created)}\n`);

    if (!options.wait) return;
    const taskId = created.task_id ?? created.id;
    if (!taskId) throw new Error("NewAPI response did not include task_id or id.");
    const finished = await pollUntilFinished(taskPath(command, taskId));
    if (options.output) await downloadResult(finished, options.output);
    return;
  }

  if (command === "task") {
    const path = taskPath(requireValue(options, "type"), requireValue(options, "id"));
    const data = options.wait ? await pollUntilFinished(path) : await apiRequest(path);
    if (options.output) await downloadResult(data, options.output);
    if (!options.wait) process.stdout.write(`${JSON.stringify(data)}\n`);
    return;
  }

  throw new Error(`Unknown command: ${command}`);
}

main().catch((error) => {
  process.stderr.write(`Error: ${error.message}\n`);
  process.exitCode = 1;
});
