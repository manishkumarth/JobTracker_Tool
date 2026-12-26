/**
 * Builds the portable Local Agent download served from the JobTrackr website.
 *
 * Output: client/public/downloads/jobtrackr-local-agent.zip
 *
 * The package is assembled from an explicit allow-list so local secrets
 * (local-agent/.env) and development files never end up in the download.
 *
 * Usage: node scripts/build-local-agent-package.mjs
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const agentDir = path.join(rootDir, "local-agent");
const outputDir = path.join(rootDir, "client", "public", "downloads");
const outputFile = path.join(outputDir, "jobtrackr-local-agent.zip");
const packageName = "jobtrackr-local-agent";

const filesToCopy = [
  "index.js",
  "linkedinAutomation.js",
  "setup.js",
  "package.json",
  "package-lock.json",
  ".env.example",
  "README.md",
  "start-agent.bat",
  "start-agent.sh",
  "start-agent.command",
];

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} exited with code ${result.status}`);
  }
}

function formatMegabytes(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function copyFile(relativePath, targetRoot) {
  const source = path.join(agentDir, relativePath);
  if (!fs.existsSync(source)) {
    throw new Error(`Missing required agent file: local-agent/${relativePath}`);
  }
  const target = path.join(targetRoot, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
}

function installProductionDependencies(packageDir) {
  const installedNpmCli = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  const args = ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"];

  if (fs.existsSync(installedNpmCli)) {
    run(process.execPath, [installedNpmCli, ...args], { cwd: packageDir });
    return;
  }

  run(process.platform === "win32" ? "npm.cmd" : "npm", args, {
    cwd: packageDir,
    shell: process.platform === "win32",
  });
}

function createZip(stagingRoot) {
  fs.mkdirSync(outputDir, { recursive: true });
  fs.rmSync(outputFile, { force: true });

  if (process.platform === "win32") {
    const tarResult = spawnSync(
      "tar",
      ["-a", "-c", "-f", outputFile, "-C", stagingRoot, packageName],
      { stdio: "inherit" }
    );
    if (tarResult.status === 0 && fs.existsSync(outputFile)) return;

    console.warn("tar zip creation failed; falling back to PowerShell Compress-Archive.");
    run("powershell.exe", [
      "-NoProfile",
      "-Command",
      `Compress-Archive -Path '${path.join(stagingRoot, packageName)}' -DestinationPath '${outputFile}' -CompressionLevel Optimal -Force`,
    ]);
    return;
  }

  run("zip", ["-r", "-q", outputFile, packageName], { cwd: stagingRoot });
}

function main() {
  const startedAt = Date.now();
  const stagingRoot = fs.mkdtempSync(path.join(os.tmpdir(), "jobtrackr-agent-package-"));
  const packageDir = path.join(stagingRoot, packageName);

  try {
    fs.mkdirSync(packageDir, { recursive: true });

    for (const file of filesToCopy) {
      copyFile(file, packageDir);
    }

    if (process.platform === "win32") {
      const runtimeDir = path.join(packageDir, "runtime");
      fs.mkdirSync(runtimeDir, { recursive: true });
      fs.copyFileSync(process.execPath, path.join(runtimeDir, "node.exe"));
      fs.writeFileSync(
        path.join(packageDir, "PACKAGE_INFO.txt"),
        [
          "JobTrackr Local Agent - portable laptop package",
          `Bundled runtime: Node.js ${process.version} (Windows x64)`,
          "Start: double-click start-agent.bat",
          "The bundled Node.js runtime is distributed under the Node.js license (MIT).",
          "",
        ].join("\r\n"),
        "utf8"
      );
    }

    console.log("Installing production dependencies into the package...");
    installProductionDependencies(packageDir);

    // Defensive checks: never ship local secrets or development dependencies.
    if (fs.existsSync(path.join(packageDir, ".env"))) {
      throw new Error("Refusing to package: .env must never be included in the download.");
    }
    if (fs.existsSync(path.join(packageDir, "node_modules", "nodemon"))) {
      throw new Error("Refusing to package: dev dependencies were installed.");
    }
    const expectedPlaywright = path.join(packageDir, "node_modules", "playwright", "package.json");
    if (!fs.existsSync(expectedPlaywright)) {
      throw new Error("Production dependencies are incomplete (playwright missing).");
    }

    console.log("Creating ZIP archive...");
    createZip(stagingRoot);

    const stat = fs.statSync(outputFile);
    console.log(
      `Built ${path.relative(rootDir, outputFile)} (${formatMegabytes(stat.size)}) in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`
    );
  } finally {
    fs.rmSync(stagingRoot, { recursive: true, force: true });
  }
}

main();
