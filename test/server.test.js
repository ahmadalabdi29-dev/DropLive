import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(__dirname, "..");
const serverPath = path.join(backendRoot, "server.js");

function runServer(extraEnv = {}, timeoutMs = 20000) {
  const child = spawn(process.execPath, [serverPath], {
    cwd: backendRoot,
    env: { ...process.env, ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stdout = "";
  let stderr = "";

  child.stdout.on("data", (chunk) => {
    stdout += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });

  const exitPromise = new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
    }, timeoutMs);
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr });
    });
  });

  return { child, exitPromise, getOutput: () => ({ stdout, stderr }) };
}

test("server exits with code 1 and a clear message when required env vars are missing", async () => {
  // Point dotenv at a nonexistent file so .env is not loaded,
  // leaving the required variables absent.
  const { exitPromise, getOutput } = runServer({
    DOTENV_CONFIG_PATH: path.join(backendRoot, ".env.nonexistent-for-test"),
    MONGODB_URI: "",
  });

  const { code, stdout, stderr } = await exitPromise;
  const output = stdout + stderr;

  assert.equal(code, 1, `Expected exit code 1, got ${code}. Output: ${output}`);
  assert.match(output, /Server startup failed/);
  assert.match(output, /Environment validation failed/);
  assert.match(output, /Missing required variables/);
  // Must never print secret values, only variable names
  assert.doesNotMatch(output, /mongodb:\/\/[^\s]+\/[^\s]+/i);
});

test("server prints a clear EADDRINUSE message and exits when the port is taken", async () => {
  // Occupy a port with a plain TCP server first.
  const net = await import("node:net");
  const blocker = net.createServer();
  // Bind all interfaces so the app's listen(port) (no host) also conflicts.
  await new Promise((resolve) => blocker.listen(0, resolve));
  const takenPort = blocker.address().port;

  try {
    const { exitPromise } = runServer({
      PORT: String(takenPort),
      MONGODB_URI: "mongodb://127.0.0.1:27017/droplive_test_port",
    });

    const { code, stdout, stderr } = await exitPromise;
    const output = stdout + stderr;

    assert.equal(code, 1, `Expected exit code 1, got ${code}. Output: ${output}`);
    assert.match(output, /Server startup failed/);
    assert.match(output, /EADDRINUSE|address already in use/i);
  } finally {
    await new Promise((resolve) => blocker.close(resolve));
  }
});

