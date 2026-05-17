import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sizes = [16, 32, 48, 128];
const svgPath = join(root, "public", "logo.svg");

async function main() {
  let sharp;
  try {
    sharp = (await import("sharp")).default;
  } catch {
    console.error(
      "Install sharp first: npm install --save-dev sharp && node scripts/generate-icons.mjs",
    );
    process.exit(1);
  }

  const svg = await readFile(svgPath);
  const outDir = join(root, "public", "icons");
  await mkdir(outDir, { recursive: true });

  for (const size of sizes) {
    const png = await sharp(svg).resize(size, size).png().toBuffer();
    await writeFile(join(outDir, `icon-${size}.png`), png);
  }

  console.log("Wrote icons:", sizes.map((s) => `icon-${s}.png`).join(", "));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
