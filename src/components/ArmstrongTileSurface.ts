import * as THREE from "three";
import { getArmstrongTile } from "../data/armstrong";

// White coatings differ mostly in the width of the highlight. Mineral tiles
// use the luminance of the photographed pores for shallow surface relief.
const finishes: Record<string, [number, number, number]> = {
  // roughness, metalness, bump scale
  pharaon: [0.94, 0, 0.0007],
  baikal: [0.97, 0, 0.0012],
  "so-dae-10": [0.92, 0, 0.0009],
  "so-dae-7": [0.9, 0, 0.0007],
  "white-galvanized-steel": [0.45, 0.16, 0],
  "perforated-white": [0.48, 0.14, 0.00045],
};

function drawTile(ctx: CanvasRenderingContext2D, photo: HTMLImageElement, id: string) {
  const size = ctx.canvas.width;
  if (id.startsWith("so-dae-")) {
    // Rectify the oblique product shot one scanline at a time. Both photos
    // use the same framing on a 1000 px square, with different edge thickness.
    for (let row = 0; row < size; row++) {
      // Stay inside the face, clear of the photographed bevel and its shadow.
      const t = 0.035 + 0.93 * row / size;
      const x = 323 - 183 * t, y = 138 + 534 * t;
      const dx = 550 + 10 * t, dy = 68 + 103 * t;
      const length = Math.hypot(dx, dy);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, row, size, 1);
      ctx.clip();
      const scale = size / (0.93 * length ** 2);
      ctx.setTransform(dx * scale, -dy / length,
        dy * scale, dx / length, -0.035 * size / 0.93, row);
      ctx.drawImage(photo, -x, -y, 1000, 1000);
      ctx.restore();
    }
    // Keep local pore contrast while removing the photo's tint and uneven lighting.
    const face = ctx.getImageData(0, 0, size, size);
    ctx.save();
    ctx.filter = "blur(9px)";
    ctx.drawImage(ctx.canvas, 0, 0);
    ctx.restore();
    const background = ctx.getImageData(0, 0, size, size).data;
    const pixels = face.data;
    for (let i = 0; i < pixels.length; i += 4) {
      const contrast = (background[i] - pixels[i]) * 0.3
        + (background[i + 1] - pixels[i + 1]) * 0.6
        + (background[i + 2] - pixels[i + 2]) * 0.1;
      const white = 252 - Math.max(0, contrast - 3) * 1.15;
      pixels[i] = pixels[i + 1] = pixels[i + 2] = white;
    }
    ctx.putImageData(face, 0, 0);
    return;
  }
  const inset = id === "pharaon" ? 6 : id === "baikal" ? 0 : 14;
  ctx.save();
  if (id === "baikal") ctx.filter = "brightness(124%)";
  ctx.drawImage(photo, inset, inset, photo.width - 2 * inset, photo.height - 2 * inset, 0, 0, size, size);
  ctx.restore();
  if (id === "perforated-white") {
    // Visual dimensions in millimetres on a 600 mm panel.
    ctx.save();
    ctx.scale(size / 600, size / 600);
    ctx.fillStyle = "#25292d";
    ctx.beginPath();
    for (let row = 0; row < 70; row++) {
      const y = 24 + row * 8;
      for (let x = 24 + (row % 2) * 6; x <= 576; x += 12) {
        ctx.moveTo(x + 2.2, y);
        ctx.arc(x, y, 2.2, 0, Math.PI * 2);
      }
    }
    ctx.fill();
    ctx.restore();
  }
}

export function finishTile(material: THREE.MeshStandardMaterial, id: string,
  maps: Map<string, THREE.Texture>, redraw: () => void) {
  if (material.map) return;
  const coating = id === "white-steel" || id === "white-aluminum" ? "white-galvanized-steel" : id;
  const tile = getArmstrongTile(coating);
  const [roughness, metalness, relief] = finishes[tile.id] ?? [0.8, 0, 0];
  const key = "ceiling:" + tile.id;
  let map = maps.get(key);
  if (!map) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = tile.id.startsWith("so-dae-") ? 600 : 1024;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = 8;
    texture.colorSpace = THREE.SRGBColorSpace;
    maps.set(key, texture);
    map = texture;
    const photo = new Image();
    photo.onload = () => {
      if (maps.get(key) !== texture) return;
      drawTile(ctx, photo, tile.id);
      texture.needsUpdate = true;
      redraw();
    };
    photo.src = tile.id === "perforated-white" ? getArmstrongTile("white-galvanized-steel").image : tile.image;
  }
  material.color.set("#ffffff");
  material.roughness = roughness;
  material.metalness = metalness;
  material.map = map;
  if (relief) {
    material.bumpMap = map;
    material.bumpScale = relief;
  }
}
