/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");

test("Firebase Admin loads through the API route runtime path without require(esm)", () => {
  const script = String.raw`
    const fs = require("node:fs");
    const ts = require("typescript");

    require.extensions[".ts"] = (module, filename) => {
      const source = fs.readFileSync(filename, "utf8");
      const output = ts.transpileModule(source, {
        compilerOptions: {
          esModuleInterop: true,
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
        },
      }).outputText;
      module._compile(output, filename);
    };

    const { initializeApp } = require("firebase-admin/app");
    initializeApp({ projectId: "demo-eduresults" });
    const { adminAuth, adminDb } = require("./lib/firebaseAdmin.ts");

    if (typeof adminAuth.verifyIdToken !== "function") process.exit(2);
    if (typeof adminDb.collection !== "function") process.exit(3);
  `;

  const result = spawnSync(
    process.execPath,
    ["--no-experimental-require-module", "-e", script],
    { cwd: root, encoding: "utf8" },
  );

  assert.equal(result.status, 0, result.stderr || result.stdout);
});
