import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import ts from "typescript";
const { outputText } = ts.transpileModule(
  readFileSync(
    new URL("../src/lib/install-commands.ts", import.meta.url),
    "utf8",
  ),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
    },
  },
);
const { buildDashHTTPSCommand } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
);
const options = {
  scriptUrl:
    "https://raw.githubusercontent.com/NodePassProject/NowhereDash/v1.1.5/scripts/install.sh",
  scriptPath: "/tmp/install.sh",
  version: "1.1.5",
  domain: "dash.example.com",
  email: "ops@example.com",
  agreeTos: true,
};
test("HTTPS guided command executes exactly pinned installer arguments", () => {
  const dir = mkdtempSync(join(tmpdir(), "nd-command-"));
  try {
    writeFileSync(join(dir, "curl"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
    writeFileSync(join(dir, "sudo"), "#!/bin/sh\nprintf '%s\\n' \"$@\"\n", {
      mode: 0o700,
    });
    const result = spawnSync(
      "/bin/sh",
      ["-c", buildDashHTTPSCommand(options)],
      {
        env: { ...process.env, PATH: `${dir}:${process.env.PATH}` },
        encoding: "utf8",
      },
    );
    assert.equal(result.status, 0);
    assert.deepEqual(result.stdout.trim().split("\n"), [
      "bash",
      "/tmp/install.sh",
      "update",
      "dash",
      "--yes",
      "--dash-version",
      "v1.1.5",
      "--dash-domain",
      "dash.example.com",
      "--dash-acme-email",
      "ops@example.com",
      "--agree-acme-tos",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("HTTPS command requires explicit consent and rejects invalid domain/email", () => {
  for (const patch of [
    { agreeTos: false },
    { domain: "a..example.com" },
    { domain: "x;touch /tmp/pwn" },
    { email: "ops\n@example.com" },
  ]) {
    assert.throws(() => buildDashHTTPSCommand({ ...options, ...patch }));
  }
});
