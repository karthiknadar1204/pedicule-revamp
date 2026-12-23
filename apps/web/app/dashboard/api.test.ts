import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { get } from "./api";

test("workspace reads recover after disconnects, stop after three attempts and preserve authorization failures", async () => {
  const requests: string[] = [];
  const server = createServer((request, response) => {
    const path = request.url!;
    const attempt = requests.filter((entry) => entry === path).length;
    requests.push(path);
    if (request.method !== "GET" || request.headers.cookie !== "session=test") {
      response.writeHead(403).end();
      return;
    }
    if (path === "/recover" && !attempt) {
      request.socket.destroy();
      return;
    }
    const status =
      path === "/recover" ? (attempt === 1 ? 503 : 200) : Number(path.slice(1));
    response.writeHead(status).end(String(status));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const origin = "http://127.0.0.1:" + address.port;
    await Promise.all(
      [
        "recover",
        "500",
        "502",
        "503",
        "504",
        "401",
        "403",
        "404",
        "409",
        "429",
      ].map(async (path) => {
        const url = new URL("/" + path, origin);
        const result = await get(url, "session=test");
        const status = path === "recover" ? 200 : Number(path);
        assert.equal(result.status, status);
        assert.equal(await result.text(), String(status));
        assert.equal(
          requests.filter((entry) => entry === url.pathname).length,
          path === "recover" || status >= 500 ? 3 : 1,
        );
      }),
    );
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
