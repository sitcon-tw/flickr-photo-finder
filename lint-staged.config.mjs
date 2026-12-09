import { execFile } from "node:child_process";
import { relative, sep } from "node:path";
import { promisify } from "node:util";
import { ESLint } from "eslint";
import * as prettier from "prettier";

const exec = promisify(execFile);
const ignorePath = [new URL(".gitignore", import.meta.url), new URL(".prettierignore", import.meta.url)];

export default {
  "*.{js,mjs,css}": {
    title: "Check staged JavaScript and CSS",
    async task(files) {
      const eslint = new ESLint();
      for (const file of files) {
        // Read the active index, including the temporary index used by git commit -- <path>.
        const gitPath = relative(process.cwd(), file).split(sep).join("/");
        const { stdout: source } = await exec("git", ["cat-file", "blob", `:./${gitPath}`], {
          encoding: "utf8",
          maxBuffer: Infinity,
        });
        if (!file.endsWith(".css")) {
          const results = await eslint.lintText(source, { filePath: file, warnIgnored: false });
          if (results.some(({ errorCount, warningCount }) => errorCount || warningCount)) {
            const formatter = await eslint.loadFormatter();
            throw new Error(await formatter.format(results));
          }
        }
        const { ignored } = await prettier.getFileInfo(file, { ignorePath });
        if (ignored) continue;
        const config = await prettier.resolveConfig(file, { editorconfig: true });
        if (!(await prettier.check(source, { ...config, filepath: file }))) {
          throw new Error(`Prettier found a formatting difference in ${file}. Format it and stage the changes.`);
        }
      }
    },
  },
};
