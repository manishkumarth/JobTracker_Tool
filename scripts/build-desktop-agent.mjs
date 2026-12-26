/**
 * Builds the Windows installer for the JobTrackr Agent desktop application.
 *
 * Output: client/public/downloads/JobTrackr-Agent-Setup.exe
 *
 * Usage: node scripts/build-desktop-agent.mjs
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const desktopDir = path.join(rootDir, "desktop");
const localAgentDir = path.join(rootDir, "local-agent");
const bundledAgentDir = path.join(desktopDir, "agent");
const outputDir = path.join(rootDir, "client", "public", "downloads");
const installerName = "JobTrackr-Agent-Setup.exe";
const outputFile = path.join(outputDir, installerName);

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

function syncAgentSources() {
  fs.rmSync(bundledAgentDir, { recursive: true, force: true });
  fs.mkdirSync(bundledAgentDir, { recursive: true });

  for (const file of ["index.js", "linkedinAutomation.js", "package.json"]) {
    const source = path.join(localAgentDir, file);
    if (!fs.existsSync(source)) throw new Error(`Missing agent source file: local-agent/${file}`);
    fs.copyFileSync(source, path.join(bundledAgentDir, file));
  }

  if (fs.existsSync(path.join(bundledAgentDir, ".env"))) {
    throw new Error("Refusing to build: agent/.env must never be bundled.");
  }
}

function ensureDesktopDependencies() {
  const builderCli = path.join(desktopDir, "node_modules", "electron-builder", "cli.js");
  if (fs.existsSync(builderCli)) return builderCli;

  const npmCli = path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  const args = fs.existsSync(path.join(desktopDir, "package-lock.json"))
    ? ["ci", "--no-audit", "--no-fund"]
    : ["install", "--no-audit", "--no-fund"];
  console.log("Installing desktop build dependencies...");
  if (fs.existsSync(npmCli)) {
    run(process.execPath, [npmCli, ...args], { cwd: desktopDir });
  } else {
    run(process.platform === "win32" ? "npm.cmd" : "npm", args, {
      cwd: desktopDir,
      shell: process.platform === "win32",
    });
  }
  return builderCli;
}

function main() {
  if (process.platform !== "win32") {
    throw new Error("Build the Windows installer on Windows (NSIS packaging uses Windows tools).");
  }

  const startedAt = Date.now();
  // Build in the system temp folder: NSIS briefly runs a generated stub while
  // creating the uninstaller, and some managed laptops block executables
  // launched from project folders. The final installer is copied to client/public.
  const buildOutputDir = fs.mkdtempSync(path.join(os.tmpdir(), "jobtrackr-installer-build-"));

  try {
    syncAgentSources();
    const builderCli = ensureDesktopDependencies();

    console.log("Building JobTrackr Agent Windows installer...");
    run(
      process.execPath,
      [
        builderCli,
        "--win",
        "nsis",
        "--x64",
        "--publish",
        "never",
        `-c.directories.output=${buildOutputDir}`,
      ],
      {
        cwd: desktopDir,
        env: {
          ...process.env,
          CSC_IDENTITY_AUTO_DISCOVERY: "false",
        },
      }
    );

    const builtInstaller = path.join(buildOutputDir, installerName);
    if (!fs.existsSync(builtInstaller)) {
      throw new Error(`Installer was not created at ${builtInstaller}`);
    }

    fs.mkdirSync(outputDir, { recursive: true });
    fs.copyFileSync(builtInstaller, outputFile);

    // Remove the old multi-file ZIP download so users always get the installer.
    const legacyZip = path.join(outputDir, "jobtrackr-local-agent.zip");
    if (fs.existsSync(legacyZip)) fs.rmSync(legacyZip, { force: true });

    const stat = fs.statSync(outputFile);
    console.log(
      `Built ${path.relative(rootDir, outputFile)} (${formatMegabytes(stat.size)}) in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`
    );
  } finally {
    fs.rmSync(buildOutputDir, { recursive: true, force: true });
  }
}

main();
