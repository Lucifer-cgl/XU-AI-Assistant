import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import { normalizeOpenAIBaseUrl } from "./openai-endpoints.mjs";

const DEFAULT_LAUNCHER = "E:\\AI-Models\\launchers\\start-model.ps1";
const HEALTH_TIMEOUT_MS = 1500;
const START_TIMEOUT_MS = 30_000;
const STOP_TIMEOUT_MS = 5_000;

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function isLoopbackHost(hostname) {
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1" || hostname === "[::1]";
}

export class LocalTtsManager {
  constructor({
    logger = console,
    spawnProcess,
    stopProcess,
    checkHealth
  } = {}) {
    this.logger = logger;
    this.spawnProcess = spawnProcess;
    this.stopProcess = stopProcess;
    this.healthChecker = checkHealth;
    this.child = null;
    this.owned = false;
    this.users = 0;
    this.starting = null;
  }

  launchSpec(provider) {
    const launch = provider.options?.launch;
    if (!launch || typeof launch !== "object") return null;
    const script = typeof launch.script === "string" && launch.script.trim()
      ? launch.script.trim()
      : DEFAULT_LAUNCHER;
    const kind = typeof launch.kind === "string" && launch.kind.trim() ? launch.kind.trim() : "voice";
    return { script, kind };
  }

  canManage(provider) {
    if (provider?.adapter !== "local-tts") return false;
    const spec = this.launchSpec(provider);
    if (!spec) return false;
    const baseUrl = normalizeOpenAIBaseUrl(provider.baseUrl, { appendV1: true });
    if (!baseUrl) return false;
    try {
      return isLoopbackHost(new URL(baseUrl).hostname);
    } catch {
      return false;
    }
  }

  healthUrl(provider) {
    const baseUrl = normalizeOpenAIBaseUrl(provider.baseUrl, { appendV1: true });
    const origin = new URL(baseUrl).origin;
    return `${origin}/health`;
  }

  async checkHealth(provider) {
    if (typeof this.healthChecker === "function") {
      return Boolean(await this.healthChecker(provider));
    }
    try {
      const response = await fetch(this.healthUrl(provider), {
        signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS)
      });
      if (!response.ok) return false;
      const health = await response.json();
      return Boolean(health?.ok && health.mode === "tts");
    } catch {
      return false;
    }
  }

  async isHealthy(provider) {
    return this.checkHealth(provider);
  }

  async acquire(provider) {
    if (!this.canManage(provider)) return null;
    this.users += 1;
    try {
      await this.ensureRunning(provider);
      return { managed: true, providerId: provider.id };
    } catch (error) {
      this.users = Math.max(0, this.users - 1);
      if (this.users === 0 && this.owned) {
        await this.stop(provider).catch(() => {});
      }
      throw error;
    }
  }

  async release(provider) {
    if (!this.canManage(provider)) return;
    this.users = Math.max(0, this.users - 1);
    if (this.users === 0 && this.owned) {
      await this.stop(provider);
    }
  }

  async ensureRunning(provider) {
    if (await this.isHealthy(provider)) return;
    if (this.starting) {
      await this.starting;
      return;
    }
    this.starting = this.start(provider);
    try {
      await this.starting;
    } finally {
      this.starting = null;
    }
  }

  async start(provider) {
    const spec = this.launchSpec(provider);
    try {
      await access(spec.script);
    } catch {
      throw new Error(`找不到本机配音启动脚本：${spec.script}`);
    }
    if (process.platform !== "win32") {
      throw new Error("自动启动本机 Kokoro 目前只支持 Windows。");
    }

    const child = this.spawnProcess
      ? this.spawnProcess(spec, provider)
      : spawn("powershell.exe", [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        spec.script,
        "-Kind",
        spec.kind
      ], {
        windowsHide: true,
        stdio: "ignore"
      });
    if (!child) throw new Error("无法创建本机配音启动进程。");

    let spawnError = null;
    child.once("error", (error) => {
      spawnError = error;
    });

    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (spawnError) {
        throw new Error(`无法执行本机配音启动脚本：${spawnError.message}`);
      }
      if (await this.isHealthy(provider)) {
        this.child = child;
        this.owned = true;
        this.logger.info?.("[local-tts] 已自动启动本机 Kokoro 配音服务");
        return;
      }
      if (child.exitCode !== null && child.exitCode !== undefined) {
        throw new Error(`本机配音启动脚本提前退出（code ${child.exitCode}）。`);
      }
      await sleep(300);
    }

    await this.killProcess(child);
    throw new Error("本机配音服务启动超时，请检查 E:\\AI-Models 的 Kokoro 运行环境。");
  }

  async stop(provider) {
    const child = this.child;
    this.child = null;
    this.owned = false;
    if (child && child.exitCode === null) {
      try {
        await this.killProcess(child);
      } catch (error) {
        this.logger.warn?.("[local-tts] 停止本机配音进程失败", error);
      }
      this.logger.info?.("[local-tts] 已自动停止本机 Kokoro 配音服务");
    }
    if (provider) {
      const deadline = Date.now() + STOP_TIMEOUT_MS;
      while (Date.now() < deadline) {
        if (!(await this.isHealthy(provider))) return;
        await sleep(200);
      }
    }
  }

  async killProcess(child) {
    if (this.stopProcess) {
      await this.stopProcess(child);
      return;
    }
    if (process.platform === "win32" && child.pid) {
      await new Promise((resolve) => {
        const killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], {
          windowsHide: true,
          stdio: "ignore"
        });
        killer.once("exit", resolve);
        killer.once("error", resolve);
      });
      return;
    }
    try {
      child.kill("SIGTERM");
    } catch {
      // 进程可能已经退出。
    }
  }
}
