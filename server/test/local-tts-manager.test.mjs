import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { LocalTtsManager } from "../src/local-tts-manager.mjs";

const provider = {
  id: "tts-local",
  adapter: "local-tts",
  baseUrl: "http://127.0.0.1:8092/v1",
  options: {
    voice: "zf_001",
    launch: { script: "fake.ps1", kind: "voice" }
  }
};

function fakeChild() {
  return {
    pid: 1234,
    exitCode: null,
    once() {}
  };
}

test("local TTS manager starts Kokoro for a job, stops it after the last release, and keeps a manually running service", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "xu-tts-manager-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const script = path.join(dir, "start.ps1");
  await writeFile(script, "# fake launcher\n", "utf8");
  const testProvider = { ...provider, options: { ...provider.options, launch: { ...provider.options.launch, script } } };

  let running = false;
  let starts = 0;
  let stops = 0;
  const logger = { info() {}, warn() {}, error() {} };
  const manager = new LocalTtsManager({
    logger,
    checkHealth: async () => running,
    spawnProcess: () => {
      starts += 1;
      running = true;
      return fakeChild();
    },
    stopProcess: async () => {
      stops += 1;
      running = false;
    }
  });

  const lease = await manager.acquire(testProvider);
  assert.deepEqual(lease, { managed: true, providerId: "tts-local" });
  assert.equal(running, true);
  assert.equal(starts, 1);
  assert.equal(manager.owned, true);
  await manager.release(testProvider);
  assert.equal(running, false);
  assert.equal(stops, 1);
  assert.equal(manager.owned, false);

  running = true;
  const manualLease = await manager.acquire(testProvider);
  assert.equal(manualLease.managed, true);
  assert.equal(starts, 1);
  await manager.release(testProvider);
  assert.equal(running, true);
  assert.equal(stops, 1);
});
