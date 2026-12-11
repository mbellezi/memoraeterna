// Runs inside the import lab image at build time. Summarizes every model folder of the Docling
// runtime the way scripts/build-docling-sidecar.mjs writes runtime-manifest.json (same paths, same
// ordering, same hashes), so the image's models can be compared with the darwin sidecar's.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readFile, readdir, readlink } from "node:fs/promises";
import { join, relative, resolve } from "node:path";

const runtimeRoot = resolve(process.argv[2] ?? "/opt/docling");
const definition = JSON.parse(
  await readFile(join(runtimeRoot, "build", "runtime-manifest.json"), "utf8")
);
const target = definition.platformArtifacts.find((item) => item.platform === "darwin-arm64");
const models = [];
for (const model of target.models) {
  const path = model.repository.includes("/")
    ? join("artifacts", model.repository.replace("/", "--"))
    : join("artifacts", "RapidOcr");
  models.push({
    repository: model.repository,
    revision: model.revision,
    path,
    ...(await summarizeDirectory(resolve(runtimeRoot, path), runtimeRoot))
  });
}
process.stdout.write(`${JSON.stringify({ models }, null, 2)}\n`);

async function summarizeDirectory(path, relativeRoot) {
  const files = await inventory(path, relativeRoot);
  const canonical = files.map((file) => `${file.path}:${file.sizeBytes}:${file.sha256}`).join("\n");
  return {
    fileCount: files.length,
    sizeBytes: files.reduce((total, file) => total + file.sizeBytes, 0),
    manifestSha256: createHash("sha256").update(canonical).digest("hex")
  };
}

async function inventory(path, relativeRoot) {
  const info = await lstat(path);
  if (info.isSymbolicLink()) {
    const targetPath = await readlink(path);
    return [
      {
        path: relative(relativeRoot, path),
        sizeBytes: Buffer.byteLength(targetPath),
        sha256: createHash("sha256").update(targetPath).digest("hex")
      }
    ];
  }
  if (info.isFile())
    return [
      { path: relative(relativeRoot, path), sizeBytes: info.size, sha256: await sha256File(path) }
    ];
  const files = [];
  for (const entry of await readdir(path, { withFileTypes: true })) {
    files.push(...(await inventory(join(path, entry.name), relativeRoot)));
  }
  return files.sort((left, right) => left.path.localeCompare(right.path));
}

async function sha256File(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
