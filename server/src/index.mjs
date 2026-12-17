import { createLocalServer } from "./app.mjs";
import { resolveEffectiveDataDir } from "./config-store.mjs";

function parsePort(value) {
  const port = Number(value ?? 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("XU_ASSISTANT_PORT 必须是 1 到 65535 之间的整数。");
  }
  return port;
}

const host = process.env.XU_ASSISTANT_HOST || "127.0.0.1";
const port = parsePort(process.env.XU_ASSISTANT_PORT);
const dataLocation = await resolveEffectiveDataDir();

let local;
try {
  local = await createLocalServer({
    host,
    port,
    dataDir: dataLocation.dataDir,
    bootstrapDir: dataLocation.bootstrapDir,
    dataDirFromEnvironment: dataLocation.fromEnvironment
  });
} catch (error) {
  if (error?.code === "EADDRINUSE") {
    console.error(`端口 ${port} 已被占用。请关闭占用该端口的程序，或设置 XU_ASSISTANT_PORT 后重试。`);
  } else {
    console.error(`本地服务启动失败：${error?.message || error}`);
  }
  process.exit(1);
}

console.log(`XU 精读助手本地服务已启动：${local.url}`);
console.log(`模型配置页面：${local.url}/settings`);
console.log(`数据目录：${local.store.dataDir}${dataLocation.custom ? `（由 ${dataLocation.pointerPath} 指向）` : ""}`);
console.log(`模型配置保存在：${local.store.configPath}`);
console.log("保持此窗口运行；按 Ctrl+C 停止服务。");

async function shutdown() {
  try {
    await local.close();
  } finally {
    process.exit(0);
  }
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
