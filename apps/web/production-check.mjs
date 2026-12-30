import assert from "node:assert/strict";
import { createServer } from "node:http";
import next from "next";
process.env.APP_MODE = process.argv[2] ?? "demo";
const app = next({ dev: false, hostname: "127.0.0.1" });
await app.prepare();
const server = createServer(app.getRequestHandler());
try {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  for (const path of [
    "/",
    "/login",
    "/app",
    "/app/record",
    "/app/insights",
    "/app/actions",
  ]) {
    const r = await fetch("http://127.0.0.1:" + server.address().port + path);
    assert.equal(r.status, 200);
    const html = await r.text();
    assert.doesNotMatch(
      html,
      /Perencanaan sprint produk|Lihat demo|Pratinjau P1|Sandi pilot/,
    );
    if (path !== "/") assert.match(html, /Demo hanya tersedia/);
  }
  console.log("Production gate passed");
} finally {
  server.close();
  await app.close();
}
