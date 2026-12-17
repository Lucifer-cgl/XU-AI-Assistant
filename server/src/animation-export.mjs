import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { access, copyFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { AppError } from "./errors.mjs";

const FRAME_RATE = 15;

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function exists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function findExecutable(candidates) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (candidate.includes(path.sep) || candidate.includes("/")) {
      if (await exists(candidate)) return candidate;
    } else {
      return candidate;
    }
  }
  return null;
}

async function browserExecutable(env = process.env) {
  return findExecutable([
    env.XU_BROWSER_PATH,
    path.join(env["ProgramFiles(x86)"] || "", "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(env.ProgramFiles || "", "Microsoft", "Edge", "Application", "msedge.exe"),
    path.join(env["ProgramFiles(x86)"] || "", "Google", "Chrome", "Application", "chrome.exe"),
    path.join(env.ProgramFiles || "", "Google", "Chrome", "Application", "chrome.exe"),
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/microsoft-edge",
    "/usr/bin/google-chrome"
  ]);
}

async function ffmpegExecutable(env = process.env) {
  if (env.XU_FFMPEG_PATH) return env.XU_FFMPEG_PATH;
  for (const candidate of [
    "E:\\ffmpeg\\ffmpeg-8.1-full_build\\bin\\ffmpeg.exe",
    "C:\\ffmpeg\\bin\\ffmpeg.exe"
  ]) {
    if (await exists(candidate)) return candidate;
  }
  return "ffmpeg";
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function waitForDebugPage(port, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(1500)
      });
      if (response.ok) {
        const targets = await response.json();
        const page = targets.find((target) => target.type === "page");
        if (page?.webSocketDebuggerUrl) return page;
      }
    } catch {
      // 浏览器还在启动。
    }
    await sleep(250);
  }
  throw new Error("无法连接导出用的无头浏览器。");
}

class CdpClient {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 0;
    this.pending = new Map();
    socket.addEventListener("message", (event) => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!message.id || !this.pending.has(message.id)) return;
      const pending = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(message.error.message || "CDP error"));
      else pending.resolve(message.result || {});
    });
    socket.addEventListener("close", () => {
      for (const pending of this.pending.values()) pending.reject(new Error("CDP 连接已关闭"));
      this.pending.clear();
    });
  }

  static async connect(url) {
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", () => reject(new Error("无法连接 CDP")), { once: true });
    });
    return new CdpClient(socket);
  }

  send(method, params = {}) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    try {
      this.socket.close();
    } catch {
      // 已经关闭。
    }
  }
}

function quoteConcatPath(filePath) {
  return filePath.replaceAll("\\", "/").replaceAll("'", "'\\''");
}

export class AnimationExporter {
  constructor({ getWorkspace, getJob, getOrigin, logger = console, env = process.env }) {
    this.getWorkspace = getWorkspace;
    this.getJob = getJob;
    this.getOrigin = getOrigin;
    this.logger = logger;
    this.env = env;
    this.statuses = new Map();
    this.active = new Map();
  }

  jobDir(job) {
    return path.join(this.getWorkspace().jobsDir, job.id);
  }

  filePath(job) {
    return path.join(this.jobDir(job), "export.mp4");
  }

  async status(jobId) {
    const job = await this.getJob(jobId);
    const file = this.filePath(job);
    const info = await stat(file).catch(() => null);
    if (info?.isFile() && info.size > 0) {
      return {
        ok: true,
        jobId,
        status: "done",
        progress: 100,
        message: "视频已生成",
        fileName: `xu-animation-${jobId}.mp4`,
        size: info.size,
        url: `/api/animation/${jobId}/export/file`
      };
    }
    return this.statuses.get(jobId) || {
      ok: true,
      jobId,
      status: "idle",
      progress: 0,
      message: "还没有导出视频"
    };
  }

  async start(jobId) {
    const job = await this.getJob(jobId);
    if (job.status !== "done" || !job.timeline?.scenes?.length) {
      throw new AppError(409, "ANIMATION_NOT_READY", "微动画还没有生成完成，暂时不能导出视频。");
    }
    const current = await this.status(jobId);
    if (current.status === "done") return current;
    if (this.active.has(jobId)) return current;
    const status = {
      ok: true,
      jobId,
      status: "rendering",
      progress: 0,
      message: "正在导出视频…"
    };
    this.statuses.set(jobId, status);
    const task = this.render(job, status)
      .then(() => {
        this.statuses.set(jobId, {
          ok: true,
          jobId,
          status: "done",
          progress: 100,
          message: "视频已生成"
        });
      })
      .catch((error) => {
        this.logger.warn?.("[export] 视频导出失败", error);
        this.statuses.set(jobId, {
          ok: true,
          jobId,
          status: "error",
          progress: 0,
          message: error?.message || "视频导出失败"
        });
      })
      .finally(() => {
        this.active.delete(jobId);
      });
    this.active.set(jobId, task);
    return status;
  }

  async getFile(jobId) {
    const job = await this.getJob(jobId);
    const file = this.filePath(job);
    const info = await stat(file).catch(() => null);
    if (!info?.isFile() || info.size === 0) {
      throw new AppError(404, "EXPORT_NOT_FOUND", "视频还没有导出完成。");
    }
    return { file, size: info.size };
  }

  async render(job, status) {
    const browser = await browserExecutable(this.env);
    const ffmpeg = await ffmpegExecutable(this.env);
    if (!browser) throw new Error("找不到 Edge 或 Chrome，无法渲染视频。");
    if (!ffmpeg) throw new Error("找不到 ffmpeg，无法合成 MP4。");
    const workspace = this.getWorkspace();
    const jobDir = this.jobDir(job);
    const exportFile = this.filePath(job);
    const tempDir = path.join(os.tmpdir(), `xu-animation-export-${job.id}-${randomBytes(4).toString("hex")}`);
    const frameDir = path.join(tempDir, "frames");
    const profileDir = path.join(tempDir, "profile");
    await mkdir(frameDir, { recursive: true });
    await mkdir(profileDir, { recursive: true });
    const port = await freePort();
    const origin = String(this.getOrigin() || "http://127.0.0.1:8787").replace(/\/$/, "");
    const pageUrl = `${origin}/panel/index.html?standalone=${encodeURIComponent(job.id)}&export=1`;
    const child = spawn(browser, [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--mute-audio",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      "--window-size=1280,800",
      pageUrl
    ], {
      windowsHide: true,
      stdio: "ignore"
    });
    let cdp = null;
    try {
      const page = await waitForDebugPage(port);
      cdp = await CdpClient.connect(page.webSocketDebuggerUrl);
      await cdp.send("Page.enable");
      await cdp.send("Runtime.enable");
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: 1280,
        height: 800,
        deviceScaleFactor: 1,
        mobile: false
      });
      const readyDeadline = Date.now() + 30000;
      let ready = false;
      while (Date.now() < readyDeadline) {
        const result = await cdp.send("Runtime.evaluate", {
          expression: "Boolean(window.__xuExportReady && document.querySelector('#animation-stage .anim-scene'))",
          returnByValue: true
        });
        if (result.result?.value === true) {
          ready = true;
          break;
        }
        await sleep(250);
      }
      if (!ready) throw new Error("导出页面加载超时。");
      const total = Math.max(1, Math.min(75, Number(job.timeline.meta?.durationSec) || 0));
      await cdp.send("Runtime.evaluate", { expression: "restartAnimation()" });
      const startedAt = Date.now();
      const interval = 1000 / FRAME_RATE;
      const frames = [];
      let index = 0;
      let nextAt = 0;
      while (true) {
        const elapsed = Date.now() - startedAt;
        if (elapsed >= total * 1000 + 250) break;
        const wait = nextAt - elapsed;
        if (wait > 0) await sleep(wait);
        const shot = await cdp.send("Page.captureScreenshot", {
          format: "jpeg",
          quality: 86,
          fromSurface: true
        });
        const at = (Date.now() - startedAt) / 1000;
        const file = path.join(frameDir, `frame-${String(index).padStart(6, "0")}.jpg`);
        await writeFile(file, Buffer.from(shot.data, "base64"));
        frames.push({ file, at });
        index += 1;
        nextAt += interval;
        if (nextAt < Date.now() - startedAt) nextAt = Date.now() - startedAt;
        status.progress = Math.min(70, Math.max(1, Math.round((at / total) * 70)));
        status.message = `正在渲染视频 ${Math.round((at / total) * 100)}%`;
      }
      if (!frames.length) throw new Error("没有捕获到动画画面。");
      const audioFile = path.join(tempDir, "audio.wav");
      await this.buildAudio(job, jobDir, audioFile, total, ffmpeg);
      const concatFile = path.join(tempDir, "frames.txt");
      const lines = ["ffconcat version 1.0"];
      for (let frameIndex = 0; frameIndex < frames.length; frameIndex += 1) {
        const frame = frames[frameIndex];
        const next = frames[frameIndex + 1];
        const duration = Math.max(0.03, next ? next.at - frame.at : total - frame.at);
        lines.push(`file '${quoteConcatPath(frame.file)}'`);
        lines.push(`duration ${duration.toFixed(3)}`);
      }
      lines.push(`file '${quoteConcatPath(frames[frames.length - 1].file)}'`);
      await writeFile(concatFile, `${lines.join("\n")}\n`, "utf8");
      const tempExport = path.join(tempDir, "export.mp4");
      status.progress = 80;
      status.message = "正在合成 MP4…";
      await this.runProcess(ffmpeg, [
        "-y",
        "-f", "concat",
        "-safe", "0",
        "-i", concatFile,
        "-i", audioFile,
        "-c:v", "libx264",
        "-preset", "veryfast",
        "-crf", "23",
        "-pix_fmt", "yuv420p",
        "-r", "30",
        "-c:a", "aac",
        "-b:a", "128k",
        "-shortest",
        "-movflags", "+faststart",
        tempExport
      ]);
      await mkdir(jobDir, { recursive: true });
      await copyFile(tempExport, exportFile);
      status.progress = 100;
    } finally {
      if (cdp) {
        try {
          await cdp.send("Browser.close");
        } catch {
          // 浏览器可能已经退出。
        }
        cdp.close();
      }
      if (child.exitCode === null) {
        try {
          child.kill();
        } catch {
          // ignore
        }
      }
      await sleep(200);
      await rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async buildAudio(job, jobDir, audioFile, total, ffmpeg) {
    const scenes = job.timeline.scenes.filter((scene) => scene.audioUrl);
    if (!scenes.length) {
      await this.runProcess(ffmpeg, [
        "-y",
        "-f", "lavfi",
        "-i", "anullsrc=r=44100:cl=stereo",
        "-t", String(total),
        "-c:a", "pcm_s16le",
        audioFile
      ]);
      return;
    }
    const inputs = [];
    const filters = [];
    const labels = [];
    let index = 0;
    for (const scene of scenes) {
      const audioPath = path.join(jobDir, "audio", `${scene.id}.wav`);
      if (!(await exists(audioPath))) continue;
      inputs.push("-i", audioPath);
      const start = Math.max(0, Math.round(Number(scene.startSec || 0) * 1000));
      filters.push(`[${index}:a]aresample=44100,adelay=${start}:all=1[a${index}]`);
      labels.push(`[a${index}]`);
      index += 1;
    }
    if (!labels.length) {
      await this.runProcess(ffmpeg, [
        "-y",
        "-f", "lavfi",
        "-i", "anullsrc=r=44100:cl=stereo",
        "-t", String(total),
        "-c:a", "pcm_s16le",
        audioFile
      ]);
      return;
    }
    const tail = labels.length > 1
      ? `${labels.join("")}amix=inputs=${labels.length}:duration=longest:normalize=0,apad=whole_dur=${total}[out]`
      : `${labels[0]}apad=whole_dur=${total}[out]`;
    const filter = `${filters.join(";")};${tail}`;
    await this.runProcess(ffmpeg, [
      "-y",
      ...inputs,
      "-filter_complex", filter,
      "-map", "[out]",
      "-c:a", "pcm_s16le",
      "-ar", "44100",
      "-ac", "2",
      "-t", String(total),
      audioFile
    ]);
  }

  runProcess(command, args) {
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, {
        windowsHide: true,
        stdio: ["ignore", "ignore", "pipe"]
      });
      let stderr = "";
      child.stderr?.on("data", (chunk) => {
        if (stderr.length < 12000) stderr += chunk.toString();
      });
      child.once("error", (error) => reject(error));
      child.once("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(stderr.trim() || `${path.basename(command)} 退出码 ${code}`));
      });
    });
  }
}
