const fs = require("node:fs");
const path = require("node:path");

const sequences = ["hero1", "hero2", "hero3"];
const frameCount = 190;
const root = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(__dirname, "..", "public", "heroframe");

for (const sequence of sequences) {
  const directory = path.join(root, sequence);
  const expectedFiles = new Set(
    Array.from(
      { length: frameCount },
      (_, index) => `frame_${String(index + 1).padStart(6, "0")}.webp`
    )
  );
  const actualFiles = fs.readdirSync(directory).filter((file) => /\.(png|webp)$/i.test(file));

  for (const file of expectedFiles) {
    const filePath = path.join(directory, file);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Missing hero frame: ${path.relative(root, filePath)}`);
    }

    const header = fs.readFileSync(filePath).subarray(0, 12);
    if (
      header.length < 12 ||
      header.toString("ascii", 0, 4) !== "RIFF" ||
      header.toString("ascii", 8, 12) !== "WEBP"
    ) {
      throw new Error(`Invalid WebP frame: ${path.relative(root, filePath)}`);
    }
  }

  if (
    actualFiles.length !== frameCount ||
    actualFiles.some((file) => !expectedFiles.has(file))
  ) {
    throw new Error(
      `Unexpected image assets in ${sequence}: expected exactly ${frameCount} numbered WebP frames`
    );
  }
}

console.log(`Verified ${sequences.length * frameCount} hero WebP frames in ${root}.`);
