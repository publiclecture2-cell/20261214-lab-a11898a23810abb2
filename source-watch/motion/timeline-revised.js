// Time values are seconds. Text boxes come from the existing editor's saved file.
const timeline = [
  { start: 0, end: 6.8, pan: [-12, 8], title: .25, body: 1.22 },
  { start: 6.8, end: 14.2, pan: [15, -5], title: .22, body: 1.18 },
  { start: 14.2, end: 21.4, pan: [-11, -7], title: .22, body: 1.20 },
  { start: 21.4, end: 30, pan: [8, 10], title: .20, body: 1.16 }
];
const width = 1080;
const height = 1920;
const font = '"Noto Sans KR", "Noto Sans CJK KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
const canvas = document.querySelector("canvas");
const ctx = canvas.getContext("2d", { alpha: false });
const base = await fetch("/card-news/defaults.json").then(response => response.json());
const saved = await fetch("./layout.json").then(response => response.json());
const cards = base.map((card, i) => ({ ...card, boxes: saved[i] }));
const pictures = await Promise.all(cards.map(async card => {
  const image = new Image();
  image.src = "/card-news/assets/" + card.image;
  await image.decode();
  return image;
}));
await document.fonts.ready;

const clamp = value => Math.max(0, Math.min(1, value));
const ease = value => 1 - (1 - clamp(value)) ** 3;
const fade = (time, start, span) => ease((time - start) / span);
const transition = .42;

function lines(box) {
  const output = [];
  for (const paragraph of box.text.split("\n")) {
    let line = "";
    for (const character of paragraph) {
      if (line && ctx.measureText(line + character).width > box.w) {
        output.push(line);
        line = "";
      }
      line += character;
    }
    output.push(line);
  }
  return output;
}

function position(box, scene) {
  if (box.label === "제목") return scene.title;
  if (box.label === "본문") return scene.body;
  if (box.label === "출처 제목" || box.label === "원문 주소") return 1.4;
  return .12;
}

const titleStagger = .33;
const numberPulse = { delay: .40, duration: .72, scale: .18 };
const layout = new Map();

for (const card of cards) {
  for (const box of card.boxes) {
    const style = `${box.weight} ${box.size}px ${font}`;
    ctx.font = style;
    const measure = ctx.measureText("가A");
    const lineHeight = box.size * 1.2;
    const baseline = (lineHeight + measure.fontBoundingBoxAscent - measure.fontBoundingBoxDescent) / 2;
    const emphasize = ["제목", "본문"].includes(box.label);
    const rows = lines(box).map(line => {
      const parts = emphasize ? line.split(/(\d+(?:년|월|일|%)?)/) : [line];
      return parts.filter(Boolean).map(part => ({
        part, w: ctx.measureText(part).width, number: emphasize && /^\d/.test(part)
      }));
    });
    layout.set(box, { style, lineHeight, baseline, rows });
  }
}

function highlight(age) {
  const timing = clamp((age - numberPulse.delay) / numberPulse.duration);
  return Math.sin(Math.PI * timing) ** 2 * numberPulse.scale;
}

function text(box, elapsed, scene) {
  const { style, lineHeight, baseline, rows } = layout.get(box);
  ctx.font = style;
  ctx.textAlign = "left";
  ctx.fillStyle = box.color;
  ctx.shadowColor = "#000b";
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 4;
  for (const [index, row] of rows.entries()) {
    const start = position(box, scene) + (box.label === "제목" ? titleStagger * index : 0);
    const age = elapsed - start;
    if (age <= 0) continue;
    const progress = fade(elapsed, start, box.label === "제목" ? .43 : .60);
    const pulse = highlight(age);
    const lineWidth = row.reduce((sum, piece) => sum + piece.w * (piece.number ? 1 + pulse : 1), 0);
    const alignOffset = { left: 0, center: (box.w - lineWidth) / 2, right: box.w - lineWidth }[box.align];
    const y = box.y + baseline + lineHeight * index + (1 - progress) * (box.label === "제목" ? 24 : 13);
    let x = Math.min(Math.max(0, box.x + alignOffset), width - lineWidth);
    ctx.globalAlpha = progress;
    for (const piece of row) {
      if (piece.number && pulse > .001) {
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(1 + pulse, 1 + pulse);
        ctx.fillText(piece.part, 0, 0);
        ctx.restore();
        x += piece.w * (1 + pulse);
      } else {
        ctx.fillText(piece.part, x, y);
        x += piece.w;
      }
    }
  }
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;
  ctx.shadowColor = "transparent";
}

function draw(number, time) {
  const scene = timeline[number];
  const elapsed = time - scene.start;
  const progress = clamp(elapsed / (scene.end - scene.start));
  const image = pictures[number];
  const zoom = 1.015 + progress * .038;
  const scale = Math.max(width / image.width, height / image.height) * zoom;
  const iw = image.width * scale;
  const ih = image.height * scale;
  const x = scene.pan[0] * progress;
  const y = scene.pan[1] * progress;
  ctx.drawImage(image, (width - iw) / 2 + x, (height - ih) / 2 + y, iw, ih);
  const shade = ctx.createLinearGradient(0, 0, 0, height);
  shade.addColorStop(0, "#06101ccb");
  shade.addColorStop(.55, "#06101c12");
  shade.addColorStop(1, "#06101ce8");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height);
  cards[number].boxes.forEach(box => text(box, elapsed, scene));
}

function frame(time) {
  const number = timeline.findLastIndex(scene => time >= scene.start);
  draw(Math.max(0, number), time);
  const current = timeline[number];
  if (number > 0 && time - current.start < transition) {
    ctx.fillStyle = `rgba(6,16,28,${.83 * (1 - ease((time - current.start) / transition))})`;
    ctx.fillRect(0, 0, width, height);
  }
  if (number < 3 && current.end - time < transition) {
    const alpha = .83 * clamp(1 - (current.end - time) / transition) ** 2;
    ctx.fillStyle = `rgba(6,16,28,${alpha})`;
    ctx.fillRect(0, 0, width, height);
  }
}

window.renderMotionFrame = frame;
window.checkMotionLayout = () => cards.flatMap((card, index) => {
  const boxes = card.boxes.map(box => {
    ctx.font = `${box.weight} ${box.size}px ${font}`;
    const rows = lines(box);
    const length = Math.max(...rows.map(row => ctx.measureText(row).width));
    const left = box.x + {left: 0, center: (box.w - length) / 2, right: box.w - length}[box.align];
    return { label: box.label, left, right: left + length, top: box.y, bottom: box.y + box.size * 1.2 * rows.length };
  });
  return boxes.flatMap((box, n) => {
    const issues = [];
    if (box.left < 0 || box.right > width || box.top < 0 || box.bottom > height) issues.push([index + 1, box.label, "bounds"]);
    for (const other of boxes.slice(n + 1)) {
      if (box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top)
        issues.push([index + 1, box.label, other.label]);
    }
    return issues;
  });
});
frame(2);
