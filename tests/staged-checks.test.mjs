import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

const exec = promisify(execFile);

async function createHookRepo(t) {
  const dir = mkdtempSync(join(tmpdir(), "finder-staged-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const project = join(import.meta.dirname, "..");
  const options = {
    cwd: dir,
    encoding: "utf8",
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name))),
      GIT_CONFIG_GLOBAL: join(dir, "gitconfig"),
      GIT_CONFIG_NOSYSTEM: "1",
      HUSKY: "1",
      XDG_CONFIG_HOME: dir,
      PATH: join(project, "node_modules", ".bin") + delimiter + process.env.PATH,
    },
  };
  const git = (...args) => exec("git", args, options).then(({ stdout }) => stdout);
  await git("init", "--quiet");
  await git("config", "user.name", "Hook Test");
  await git("config", "user.email", "hook@example.invalid");
  await git("commit", "--quiet", "--allow-empty", "-m", "test: initialize repository");
  mkdirSync(join(dir, ".husky"));
  copyFileSync(join(project, ".husky", "pre-commit"), join(dir, ".husky", "pre-commit"));
  await exec(process.execPath, [join(project, "node_modules", "husky", "bin.js")], options);
  return { dir, git, project };
}

test("pre-commit preserves concurrent saves whether the staged check passes or fails", async (t) => {
  const { dir, git } = await createHookRepo(t);
  writeFileSync(join(dir, ".lintstagedrc.json"), JSON.stringify({ "*.js": "node save.cjs" }));
  const notes = join(dir, "notes.txt");
  const draft = join(dir, "draft.txt");
  writeFileSync(notes, "original\n");
  writeFileSync(draft, "draft\n");
  await git("add", "notes.txt", "draft.txt");
  await git("commit", "--quiet", "-m", "test: set up fixture");
  const head = await git("rev-parse", "HEAD");

  writeFileSync(join(dir, "staged.js"), "export {};\n");
  writeFileSync(notes, "staged\n");
  await git("add", "staged.js", "notes.txt");
  const index = await git("write-tree");

  for (const exitCode of [0, 1]) {
    writeFileSync(notes, "staged\nworking\n");
    writeFileSync(draft, "draft\n");
    // Simulate saving both a partially staged file and a separate tracked file during the task.
    writeFileSync(
      join(dir, "save.cjs"),
      `const fs = require("node:fs");
fs.copyFileSync("notes.txt", "observed.txt");
fs.appendFileSync("notes.txt", "saved\\n");
fs.appendFileSync("draft.txt", "saved\\n");
process.exitCode = ${exitCode};`,
    );
    await assert.rejects(git("commit", "-m", "test: commit staged file"), { code: 1 });
    assert.equal(readFileSync(join(dir, "observed.txt"), "utf8"), "staged\nworking\n");
    assert.equal(readFileSync(notes, "utf8"), "staged\nworking\nsaved\n");
    assert.equal(readFileSync(draft, "utf8"), "draft\nsaved\n");
    assert.equal(await git("write-tree"), index);
    assert.equal(await git("rev-parse", "HEAD"), head);
  }
});

test("pre-commit checks the staged file even when its working copy has different contents", async (t) => {
  const { dir, git, project } = await createHookRepo(t);
  symlinkSync(join(project, "node_modules"), join(dir, "node_modules"), "junction");
  for (const name of [
    "eslint.config.mjs",
    "lint-staged.config.mjs",
    ".gitignore",
    ".prettierignore",
    ".prettierrc.json",
  ]) {
    copyFileSync(join(project, name), join(dir, name));
  }
  mkdirSync(join(dir, "app"));
  const path = "app/staged file.js";
  const file = join(dir, path);
  const valid = "export const value = 1;\n";
  const invalid = "export const value = ;\n";
  writeFileSync(file, valid);
  await git("add", path);
  writeFileSync(file, invalid);
  await git("commit", "-m", "test: stage valid code");
  assert.equal(await git("show", `HEAD:${path}`), valid);
  assert.equal(readFileSync(file, "utf8"), invalid);

  for (const staged of [invalid, "export  const value=2\n"]) {
    writeFileSync(file, staged);
    await git("add", path);
    writeFileSync(file, valid);
    await assert.rejects(git("commit", "-m", "test: check staged code"), { code: 1 });
    assert.equal(await git("show", `:${path}`), staged);
    assert.equal(readFileSync(file, "utf8"), valid);
  }
});
