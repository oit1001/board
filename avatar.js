// 共用 2D 像素角色繪製模組（辦公室與個人造型預覽共用）
const PALETTE = [
  "#2563eb", "#7c3aed", "#059669", "#ea580c", "#0891b2", "#db2777", "#ca8a04", "#4f46e5",
];

export function defaultAvatar(idx = 0, isAdmin = false) {
  return {
    gender: "male",
    hair: "short",
    hairColor: "#1e293b",
    face: isAdmin ? "cool" : "smile",
    outfit: isAdmin ? "suit" : "tshirt",
    outfitColor: isAdmin ? "#0f172a" : PALETTE[idx % PALETTE.length],
    accessory: isAdmin ? "crown" : "none",
  };
}

export function drawAvatar(ctx, cx, cy, rawAv = {}, opts = {}) {
  const { status = "working", animFrame = 0, moving = false, scale = 1 } = opts;
  const av = { ...defaultAvatar(0, false), ...rawAv };
  const r = (x, y, w, h, c) => {
    ctx.fillStyle = c;
    ctx.fillRect(Math.round(cx + x * scale), Math.round(cy + y * scale), Math.round(w * scale), Math.round(h * scale));
  };

  const bob = moving ? (animFrame % 2 === 0 ? -2 : 0) : status === "working" ? (animFrame % 2 === 0 ? 0 : -1) : 0;
  ctx.save();
  if (status === "offline" && !moving) ctx.globalAlpha = 0.85;

  // Shadow
  r(-8, 14, 16, 4, "rgba(15,23,42,0.22)");

  // Legs
  const legOff = moving ? (animFrame % 2 === 0 ? -2 : 2) : 0;
  r(-6, 8 + legOff, 5, 7, "#334155");
  r(1, 8 - legOff, 5, 7, "#334155");

  // Long hair back layer
  if (av.hair === "long") r(-9, -15 + bob, 18, 17, av.hairColor);
  if (av.hair === "ponytail") r(6, -15 + bob, 4, 14, av.hairColor);

  // Outfit / Torso
  const oc = av.outfitColor;
  if (av.outfit === "lab") {
    r(-8, -3 + bob, 16, 12, "#f8fafc");
    r(-2, -3 + bob, 4, 12, oc);
  } else if (av.outfit === "suit") {
    r(-8, -3 + bob, 16, 12, oc);
    r(-2, -3 + bob, 4, 5, "#f8fafc");
    r(-1, -2 + bob, 2, 9, "#facc15");
  } else if (av.outfit === "hoodie") {
    r(-8, -3 + bob, 16, 12, oc);
    r(-6, -3 + bob, 12, 3, "#cbd5e1");
    r(-3, 2 + bob, 6, 4, "#1e293b");
  } else {
    r(-8, -3 + bob, 16, 12, oc);
  }

  // Arms
  const armY = (status === "working" || moving) && animFrame % 2 ? -2 + bob : bob;
  const sleeveC = av.outfit === "lab" ? "#f8fafc" : oc;
  r(-11, armY, 3, 8, sleeveC);
  r(8, armY, 3, 8, sleeveC);

  // Head
  r(-7, -16 + bob, 14, 13, "#fde68a");
  if (av.gender === "female") {
    r(-6, -8 + bob, 2, 2, "#fda4af");
    r(4, -8 + bob, 2, 2, "#fda4af");
  }

  // Face / Eyes / Mouth
  if (av.face === "glasses") {
    r(-6, -12 + bob, 5, 4, "#0f172a");
    r(1, -12 + bob, 5, 4, "#0f172a");
    r(-1, -11 + bob, 2, 1, "#0f172a");
    r(-5, -11 + bob, 3, 2, "#bae6fd");
    r(2, -11 + bob, 3, 2, "#bae6fd");
  } else if (av.face === "cool") {
    r(-6, -12 + bob, 12, 3, "#0f172a");
    r(-5, -11 + bob, 4, 2, "#38bdf8");
    r(1, -11 + bob, 4, 2, "#38bdf8");
  } else {
    r(-4, -11 + bob, 2, 3, "#0f172a");
    r(2, -11 + bob, 2, 3, "#0f172a");
  }
  if (av.face === "smile") {
    r(-2, -6 + bob, 4, 1, "#9a3412");
  }

  // Hair front/top
  if (av.hair === "short") {
    r(-8, -19 + bob, 16, 5, av.hairColor);
    r(-8, -16 + bob, 2, 5, av.hairColor);
    r(6, -16 + bob, 2, 5, av.hairColor);
  } else if (av.hair === "bob") {
    r(-8, -19 + bob, 16, 5, av.hairColor);
    r(-9, -16 + bob, 3, 10, av.hairColor);
    r(6, -16 + bob, 3, 10, av.hairColor);
  } else if (av.hair === "long" || av.hair === "ponytail") {
    r(-8, -19 + bob, 16, 5, av.hairColor);
    r(-8, -16 + bob, 2, 6, av.hairColor);
    r(6, -16 + bob, 2, 6, av.hairColor);
  } else if (av.hair === "spiky") {
    r(-8, -19 + bob, 16, 4, av.hairColor);
    r(-7, -22 + bob, 3, 3, av.hairColor);
    r(-2, -23 + bob, 4, 4, av.hairColor);
    r(4, -22 + bob, 3, 3, av.hairColor);
  }

  // Accessory
  if (av.accessory === "crown") {
    r(-5, -22 + bob, 10, 3, "#facc15");
    r(-5, -24 + bob, 2, 2, "#facc15");
    r(-1, -24 + bob, 2, 2, "#facc15");
    r(3, -24 + bob, 2, 2, "#facc15");
  } else if (av.accessory === "cap") {
    r(-8, -20 + bob, 16, 4, "#dc2626");
    r(-8, -17 + bob, 19, 2, "#991b1b");
  } else if (av.accessory === "headphones") {
    r(-9, -17 + bob, 18, 2, "#334155");
    r(-10, -14 + bob, 3, 6, "#38bdf8");
    r(7, -14 + bob, 3, 6, "#38bdf8");
  } else if (av.accessory === "ribbon") {
    r(3, -21 + bob, 5, 3, "#f43f5e");
    r(5, -20 + bob, 1, 1, "#ffe4e6");
  }

  ctx.restore();
}
