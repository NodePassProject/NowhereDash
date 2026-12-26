import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";
const { outputText } = ts.transpileModule(
  readFileSync(new URL("../src/lib/client-import.ts", import.meta.url), "utf8"),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
    },
  },
);
const { buildClientImport } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
);
test("Shadowrocket wraps the targeted subscription URL, preserving token and Unicode", () => {
  const result = buildClientImport(
    "https://example.com/sub/portal?token=a%2Bb&type=anywhere#中文",
    "subscription",
    "shadowrocket",
  );
  const url = new URL(result.subscriptionUrl);
  assert.equal(url.searchParams.get("token"), "a+b");
  assert.equal(url.searchParams.get("target"), "shadowrocket");
  assert.equal(url.searchParams.has("type"), false);
  assert.equal(
    Buffer.from(result.qrUrl.slice(6), "base64").toString(),
    result.subscriptionUrl,
  );
  assert.equal(result.importUrl, `shadowrocket://add/${result.qrUrl}`);
});
test("v2rayN subscription install and single-node clipboard flow", () => {
  const value = "https://example.com/sub/portal?token=secret";
  const result = buildClientImport(value, "subscription", "v2rayn");
  assert.equal(new URL(result.importUrl).searchParams.get("url"), value);
  assert.equal(result.qrUrl, value);
  const node = "nowhere://key@host:443#节点";
  assert.equal(buildClientImport(node, "vector", "v2rayn").importUrl, "");
  assert.equal(
    buildClientImport(node, "vector", "shadowrocket").importUrl,
    `shadowrocket://add/${node}`,
  );
  assert.equal(buildClientImport("", "subscription", "shadowrocket").qrUrl, "");
});
