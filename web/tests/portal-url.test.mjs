import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/portal-url.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
});
const { buildPortalUrl, deriveVectorUrl, validatePortalRouting, validSharedKey, portalServiceEndpoint } =
  await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
const key = "0123456789abcdef0123456789abcdef";

test("3.6 Morph defaults and explicit profiles survive Vector exports", () => {
  for (const [grade, cipher] of [["core", "aes"], ["full", "aes"], ["core", "chacha"], ["full", "chacha"]]) {
    const raw = buildPortalUrl({sharedKey:key, listenHost:"*", tcpPort:"2000", grade, cipher});
    const vector = new URL(deriveVectorUrl({commandLine:raw}, {hostname:"entry.example"}));
    assert.equal(vector.searchParams.get("grade"),grade);
    assert.equal(vector.searchParams.get("cipher"),cipher);
  }
  const defaults = new URL(deriveVectorUrl({commandLine:`portal://${key}@*:2000`}, {hostname:"entry.example"}));
  assert.equal(defaults.searchParams.get("grade"),"core");
  assert.equal(defaults.searchParams.get("cipher"),"aes");
  const disabled = new URL(deriveVectorUrl({commandLine:`portal://${key}@*:2000?morph=0&grade=full&cipher=chacha`}, {hostname:"entry.example"}));
  assert.equal(disabled.searchParams.has("grade"),false);
  assert.equal(disabled.searchParams.has("cipher"),false);
  assert.throws(()=>validatePortalRouting({sharedKey:key, grade:"invalid"}));
  assert.throws(()=>validatePortalRouting({sharedKey:key, morph:"0", cipher:"invalid"}));
  for (const option of ["grade=invalid", "cipher=invalid", "morph=0&cipher=invalid"]) {
    assert.equal(buildPortalUrl({commandLine:`portal://${key}@*:2000?${option}`}), "");
    assert.equal(deriveVectorUrl({commandLine:`portal://${key}@*:2000?${option}`}, {hostname:"entry.example"}), null);
  }
});
const portal = { sharedKey: key, listenHost: "*", tcpPort: "2006", udpPort: "2017", tcpFamily: "4", udpFamily: "6" };

test("NW3 requires exactly 32 lowercase hexadecimal characters", () => {
  assert.equal(validSharedKey(key), true);
  for (const invalid of ["secret", key.toUpperCase(), key + "0", key.slice(1)]) {
    assert.equal(validSharedKey(invalid), false);
    assert.throws(() => validatePortalRouting({ ...portal, sharedKey: invalid }));
    assert.equal(deriveVectorUrl({ ...portal, sharedKey: invalid }, { hostname: "entry.example" }), null);
  }
});

test("Portal independent ports and single-carrier Vector export", () => {
  const raw = buildPortalUrl(portal);
  assert.ok(raw.includes("/tcp4:2006/udp6:2017?"), raw);
  const vector = new URL(deriveVectorUrl({ commandLine: raw }, { hostname: "entry.example" }));
  assert.equal(vector.pathname, "/tcp4:2006");
  assert.equal(vector.searchParams.get("in"), "127.0.0.1:1080");
  assert.equal(vector.searchParams.get("morph"), "1");
  for (const removed of ["up", "down", "mux", "log", "socks"]) assert.equal(vector.searchParams.has(removed), false);
  const quic = new URL(deriveVectorUrl({ ...portal, tcpPort: "" }, { hostname: "entry.example" }));
  assert.equal(quic.pathname, "/udp6:2017");
});

test("native SOCKS credentials and literal plus survive export", () => {
  const raw = buildPortalUrl({ ...portal, out: "user:p%40ss@proxy.example:1080", tlsMode: "2", certPath: "/cert+name.pem", keyPath: "/key name.pem" });
  assert.ok(raw.includes("out=user:p%40ss@proxy.example:1080"), raw);
  assert.ok(raw.includes("crt=%2Fcert%2Bname.pem"), raw);
  assert.ok(raw.includes("key=%2Fkey%20name.pem"), raw);
});

test("source policy and egress constraints match NW3", () => {
  validatePortalRouting({ ...portal, dial4: "127.0.0.1", dial6: "::1", out: "direct" });
  validatePortalRouting({ ...portal, out: "egress" });
  validatePortalRouting({ ...portal, udpPort: "", out: "egress" });
  for (const changes of [
    { out: "egress", dial: "auto" },
    { dial: "auto", dial4: "auto" }, { dial4: "::1" }, { dial6: "127.0.0.1" },
    { out: "none" }, { next: "old@origin:2000" }, { socks: "proxy:1080" },
  ]) assert.throws(() => validatePortalRouting({ ...portal, ...changes }));
});

test("command defaults override stale expanded config", () => {
  const vector = new URL(deriveVectorUrl({
    commandLine: `portal://${key}@*/tcp:2006`,
    configLine: "portal://*/tcp:2006?morph=0&rate=50",
    morph: "0", rate: 50,
  }, { hostname: "entry.example" }));
  assert.equal(vector.searchParams.get("morph"), "1");
  assert.equal(vector.searchParams.get("rate"), "0");
});

test("first value wins; removed and unknown options are ignored", () => {
  const raw = `portal://${key}@*/udp6:2017?morph=0&morph=1&log=event&mux=1&unknown=%ZZ`;
  const vector = new URL(deriveVectorUrl({ commandLine: raw }, { hostname: "entry.example" }));
  assert.equal(vector.searchParams.get("morph"), "0");
  assert.equal(vector.searchParams.has("log"), false);
  assert.equal(buildPortalUrl({ commandLine: raw }), raw);
  assert.equal(portalServiceEndpoint({ commandLine: raw }).udpFamily, "6");
});

test("Vector chooses the carrier compatible with the advertised IP family", () => {
  const vector = new URL(deriveVectorUrl(portal, { hostname: "2001:db8::1" }));
  assert.equal(vector.pathname, "/udp6:2017");
  assert.equal(deriveVectorUrl(portal, { hostname: "entry.example" }, "none"), null);
});

test("legacy keys and active legacy routing cannot be exported", () => {
  for (const raw of ["portal://old@*:2000", `portal://${key}@*:2000?next=up@origin:2001`, `portal://${key}@*:2000?socks=proxy:1080`]) {
    assert.equal(buildPortalUrl({ commandLine: raw }), "");
    assert.equal(deriveVectorUrl({ commandLine: raw }, { hostname: "entry.example" }), null);
  }
});
