import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";

const defaults = new URL("../extension/workflows/", import.meta.url);
const limit = 256 * 1024;

function validName(name: string) {
  return /^[^./\\\x00-\x1f][^/\\\x00-\x1f]*\.md$/u.test(name);
}

async function directory() {
  const folder = join(homedir(), ".tabcoach", "workflows");
  const created = await mkdir(folder, { recursive: true, mode: 0o700 });
  if (!(await lstat(folder)).isDirectory()) throw new Error("Use a regular directory for workflows.");
  if (created) {
    for (const file of await readdir(defaults)) {
      if (validName(file))
        await writeFile(join(folder, file), await readFile(new URL(file, defaults)), {
          flag: "wx",
          mode: 0o600,
        });
    }
  }
  return folder;
}

async function read(path: string) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > limit) throw new Error("Expected a Markdown file up to 256 KB.");
    return await handle.readFile("utf8");
  } finally {
    await handle.close();
  }
}

export async function listWorkflows() {
  const folder = await directory();
  const entries = await readdir(folder, { withFileTypes: true });
  const files = entries
    .filter((e) => e.isFile() && validName(e.name))
    .map((e) => e.name)
    .sort();
  const workflows = [];
  for (const file of files) {
    try {
      workflows.push({ file, text: await read(join(folder, file)) });
    } catch {
      workflows.push({ file, error: "Cannot read this file. Check permissions and the 256 KB size limit." });
    }
  }
  return { workflows };
}

let saving = Promise.resolve();
export function saveWorkflow(input: Record<string, unknown>) {
  const { file, text, previous } = input;
  const next = saving.then(async () => {
    if (
      typeof file !== "string" ||
      !validName(file) ||
      typeof previous !== "string" ||
      typeof text !== "string" ||
      !text.trim() ||
      Buffer.byteLength(text) > limit
    )
      throw new Error("Invalid workflow or file exceeds 256 KB.");
    const folder = await directory();
    const path = join(folder, file);
    const temp = join(folder, randomUUID() + ".tmp");
    await writeFile(temp, text, { flag: "wx", mode: 0o600 });
    try {
      if ((await read(path)) !== previous)
        throw new Error("File changed on disk. Copy your edits and reopen Apply workflow to reload it.");
      await rename(temp, path);
    } finally {
      await unlink(temp).catch(() => {});
    }
  });
  saving = next.catch(() => {});
  return next.then(() => ({}));
}
