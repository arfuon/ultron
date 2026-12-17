import http from "node:http";
import {
  executePcControl,
  getPcHostAvailability,
} from "../src/lib/pc-control-core.mjs";

const PORT = Number(process.env.ULTRON_PC_AGENT_PORT || 4789);
const HOST = "127.0.0.1";

function setCors(req, res) {
  const origin = req.headers.origin || "*";
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Vary", "Origin");
}

const server = http.createServer(async (req, res) => {
  setCors(req, res);

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const urlPath = (req.url || "/").split("?")[0];

  if (req.method === "GET" && (urlPath === "/status" || urlPath === "/")) {
    const avail = getPcHostAvailability();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        available: avail.available,
        mode: "local_agent",
        platform: avail.platform,
        hostname: avail.hostname,
      })
    );
    return;
  }

  if (req.method === "POST" && urlPath === "/execute") {
    let bodyRaw = "";
    req.on("data", (chunk) => {
      bodyRaw += chunk.toString();
      if (bodyRaw.length > 65536) {
        req.destroy();
      }
    });
    req.on("end", async () => {
      try {
        const spec = JSON.parse(bodyRaw || "{}");
        const result = await executePcControl(spec);
        res.writeHead(result.ok ? 200 : 400, {
          "Content-Type": "application/json",
        });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: false,
            message:
              err instanceof Error ? err.message : "Invalid PC command payload",
          })
        );
      }
    });
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ ok: false, message: "Not found" }));
});

server.listen(PORT, HOST, () => {
  const avail = getPcHostAvailability();
  console.log(
    `[ULTRON PC Agent] Listening on http://${HOST}:${PORT} | Host: ${avail.hostname} (${avail.platform}) | Ready: ${avail.available}`
  );
});
