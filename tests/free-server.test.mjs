import assert from "node:assert";
import fs from "node:fs";
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

const server = read("server.js");
ok(server.includes('process.env.HUB_PREBUILT === "1"'), "prebuilt hub skips runtime build");
ok(server.includes("server.keepAliveTimeout = 65000"), "keepalive tuned");
ok(server.includes("server.requestTimeout = 300000"), "long AI request timeout");
ok(server.includes("max-age=31536000, immutable"), "versioned assets immutable cache");
ok(server.includes('"/health"'), "health endpoint");

const docker = read("Dockerfile");
ok(docker.includes("npm run build:hub"), "docker prebuilds hub");
ok(docker.includes("HUB_PREBUILT=1"), "docker sets prebuilt");
ok(docker.includes("/health"), "docker healthcheck");

const run = read("cloudrun.yaml");
ok(run.includes('minScale: "0"') && run.includes('maxScale: "3"'), "cloud run scale 0..3");
ok(run.includes("containerConcurrency: 80"), "cloud run concurrency");
ok(run.includes("memory: 1Gi"), "cloud run memory");

const render = read("render.yaml");
ok(render.includes("plan: free") && render.includes("healthCheckPath: /health"), "render free + health");

const railway = JSON.parse(read("railway.json"));
ok(railway.deploy.healthcheckPath === "/health", "railway healthcheck");

const guide = read("FREE-SERVER.md");
ok(guide.includes("180,000 vCPU-second") && guide.includes("750 instance-hour"), "exact free limits documented");
ok(!/GEMINI_API_KEY\s*=\s*[A-Za-z0-9]/.test(guide + run + render), "no secret values in configs");

console.log(`free-server: ${n} checks passed`);
