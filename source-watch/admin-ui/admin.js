const $ = id => document.getElementById(id);
const width = 1080;
const height = 1350;
const canvas = $("preview");
const ctx = canvas.getContext("2d");
const fonts = {
  sans: '"Noto Sans CJK KR","Apple SD Gothic Neo","Malgun Gothic",sans-serif',
  serif: '"Noto Serif CJK KR","Batang",serif',
  mono: '"Noto Sans Mono CJK KR",monospace'
};
const imageCache = new Map();
const history = [];
let project;
let index = 0;
let selected = "";
let persisted = "";
let busy = false;
let replacing = "";
let drawVersion = 0;
const current = () => project.cards[index];
const active = () => current().layers.find(layer => layer.id === selected);
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const id = () => crypto.randomUUID();
const state = () => JSON.stringify(project);
const notice = message => { $("status").textContent = message; };

async function request(path, options = {}) {
  const response = await fetch(path, options);
  if (response.status === 401) {
    location.replace("/admin");
    throw Error("관리자 로그인이 필요합니다.");
  }
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw Error(result.error || "요청을 처리하지 못했습니다.");
  }
  return response;
}

function jsonOptions(method, data) {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) };
}

function textLayer(label, text, y, size, h) {
  return { id: id(), type: "text", label, text, x: 80, y, w: 920, h, size, font: "sans",
    weight: label === "제목" ? 900 : 400, color: "#f3f8fa", align: "left" };
}

function blank() {
  return { id: id(), revision: 0, title: "", source: "", cards: Array.from({ length: 4 }, () => ({
    id: id(), background: "#152734", layers: [textLayer("제목", "제목", 115, 90, 230), textLayer("본문", "본문", 415, 55, 340)]
  })) };
}

function snapshot() {
  history.push({ project: structuredClone(project), index, selected });
  if (history.length > 100) history.shift();
  $("undo").disabled = false;
}

function changed() {
  notice(state() === persisted ? "" : "저장하지 않은 변경사항이 있습니다.");
}

function loadProject(data, saved) {
  project = data;
  persisted = saved ? state() : "";
  index = 0;
  selected = "";
  history.length = 0;
  $("title").value = project.title;
  $("source").value = project.source;
  render();
  notice(saved ? "저장한 내용을 불러왔습니다." : "");
}

function wrap(context, text, maxWidth) {
  const result = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const char of paragraph) {
      if (line && context.measureText(line + char).width > maxWidth) {
        result.push(line);
        line = "";
      }
      line += char;
    }
    result.push(line);
  }
  return result;
}

function drawText(context, layer) {
  let size = layer.size;
  let lines;
  let metrics;
  do {
    context.font = `${layer.weight} ${size}px ${fonts[layer.font]}`;
    lines = wrap(context, layer.text, layer.w);
    metrics = context.measureText("한Ag");
    const row = Math.max(size * 1.2, metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent);
    if (row * lines.length <= layer.h && lines.every(line => context.measureText(line).width <= layer.w)) {
      context.textAlign = layer.align;
      context.textBaseline = "alphabetic";
      context.fillStyle = layer.color;
      const x = layer.x + {left: 0, center: layer.w / 2, right: layer.w}[layer.align];
      lines.forEach((line, n) => context.fillText(line, x, layer.y + metrics.fontBoundingBoxAscent + row * n));
      return true;
    }
    size -= 1;
  } while (size >= 8);
  return false;
}

function getImage(src) {
  if (!imageCache.has(src)) {
    const image = new Image();
    image.src = src;
    imageCache.set(src, image.decode().then(() => image).catch(error => {
      imageCache.delete(src);
      throw error;
    }));
  }
  return imageCache.get(src);
}

function drawImage(context, layer, image) {
  const scale = (layer.fit === "cover" ? Math.max : Math.min)(layer.w / image.width, layer.h / image.height);
  const w = image.width * scale;
  const h = image.height * scale;
  context.save();
  context.beginPath();
  context.rect(layer.x, layer.y, layer.w, layer.h);
  context.clip();
  context.drawImage(image, layer.x + (layer.w - w) / 2, layer.y + (layer.h - h) / 2, w, h);
  context.restore();
}

async function paint(context, card, valid = () => true) {
  const images = await Promise.allSettled(card.layers.map(layer => layer.type === "image" ? getImage(layer.src) : null));
  if (!valid()) return [];
  context.fillStyle = card.background;
  context.fillRect(0, 0, width, height);
  const issues = [];
  card.layers.forEach((layer, n) => {
    if (layer.type === "image") {
      if (images[n].status === "fulfilled") drawImage(context, layer, images[n].value);
      else issues.push("이미지를 읽을 수 없습니다.");
    } else if (!drawText(context, layer)) {
      issues.push(`${layer.label} 상자를 키우거나 문구를 줄여 주세요.`);
      context.fillStyle = "#f5bd84";
      context.fillRect(layer.x, layer.y, Math.min(layer.w, 14), Math.min(layer.h, 14));
    }
  });
  return issues;
}

function preview() {
  const version = ++drawVersion;
  const layer = active();
  const selection = $("selection");
  selection.hidden = !layer;
  if (layer) Object.assign(selection.style, {
    left: layer.x / width * 100 + "%", top: layer.y / height * 100 + "%",
    width: layer.w / width * 100 + "%", height: layer.h / height * 100 + "%"
  });
  paint(ctx, structuredClone(current()), () => version === drawVersion).then(issues => {
    canvas.title = issues.join(" ");
    canvas.setAttribute("aria-label", issues.join(" ") || "현재 카드 미리보기");
    $("download").disabled = busy || Boolean(issues.length);
    if (issues.length && version === drawVersion) notice(issues[0]);
  });
}

function render() {
  $("cards").replaceChildren(...project.cards.map((card, n) => {
    const button = document.createElement("button");
    button.textContent = `${n + 1}장`;
    if (n === index) button.setAttribute("aria-current", "true");
    button.onclick = () => { index = n; selected = ""; render(); };
    return button;
  }));
  $("background").value = current().background;
  $("layers").replaceChildren(new Option("요소 선택", ""), ...current().layers.map((layer, n) =>
    new Option(`${n + 1}. ${layer.type === "text" ? layer.label : "이미지"}`, layer.id)));
  $("layers").value = selected;
  const layer = active();
  $("textTools").hidden = layer?.type !== "text";
  $("imageTools").hidden = layer?.type !== "image";
  $("layerTools").hidden = !layer;
  if (layer?.type === "text") for (const field of ["text", "font", "size", "color", "weight", "align"]) $(field).value = layer[field];
  if (layer?.type === "image") $("fit").value = layer.fit;
  $("earlier").disabled = index === 0;
  $("later").disabled = index === 3;
  $("undo").disabled = !history.length;
  $("delete").disabled = !project.revision;
  preview();
}

async function list() {
  const rows = await (await request("/admin/api/projects")).json();
  $("projects").replaceChildren(new Option("프로젝트 선택", ""), ...rows.map(row =>
    new Option(row.title || "제목 없는 카드뉴스", row.id)));
  if (project.revision) $("projects").value = project.id;
}

function allowSwitch() {
  return state() === persisted || !history.length || confirm("저장하지 않은 변경사항을 놓고 전환할까요?");
}

function action(handler) {
  return async event => {
    if (busy) return;
    busy = true;
    try { await handler(event); }
    catch (error) { notice(error.message); }
    finally { busy = false; preview(); }
  };
}

$("load").onclick = action(async () => {
  const key = $("projects").value;
  if (key && allowSwitch()) loadProject(await (await request("/admin/api/projects/" + key)).json(), true);
});
$("import").onclick = action(async () => {
  if (!allowSwitch()) return;
  const seed = await (await request("/admin/ui/seed/project.json")).json();
  loadProject({ ...seed, id: id(), revision: 0 }, false);
});
$("new").onclick = () => { if (allowSwitch()) loadProject(blank(), false); };
$("logout").onclick = action(async () => {
  if (!allowSwitch()) return;
  await request("/admin/api/logout", jsonOptions("POST", {}));
  location.replace("/admin");
});
for (const field of ["title", "source"]) $(field).onchange = event => {
  snapshot();
  project[field] = event.target.value.trim();
  changed();
};
$("background").onchange = event => {
  snapshot();
  current().background = event.target.value;
  changed();
  preview();
};
$("layers").onchange = event => { selected = event.target.value; render(); };
for (const field of ["text", "font", "size", "color", "weight", "align", "fit"]) $(field).onchange = event => {
  const layer = active();
  if (!layer) return;
  const value = event.target.value;
  snapshot();
  layer[field] = field === "size" ? clamp(Math.round(Number(value)), 8, 240) : field === "weight" ? Number(value) : value;
  event.target.value = layer[field];
  changed();
  preview();
};

canvas.addEventListener("click", event => {
  const rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.left) * width / rect.width;
  const y = (event.clientY - rect.top) * height / rect.height;
  selected = current().layers.findLast(layer => x >= layer.x && x <= layer.x + layer.w && y >= layer.y && y <= layer.y + layer.h)?.id || "";
  render();
});

function drag(handle, resize) {
  handle.addEventListener("pointerdown", start => {
    if (start.button !== 0 || !active()) return;
    start.preventDefault();
    const layer = active();
    const {x, y, w, h} = layer;
    const scale = width / canvas.getBoundingClientRect().width;
    let moving = false;
    function move(event) {
      const dx = Math.round((event.clientX - start.clientX) * scale);
      const dy = Math.round((event.clientY - start.clientY) * scale);
      if (!moving && Math.abs(dx) + Math.abs(dy) < 4) return;
      if (!moving) snapshot();
      moving = true;
      if (resize) {
        layer.w = clamp(w + dx, 30, width - x);
        layer.h = clamp(h + dy, 30, height - y);
      } else {
        layer.x = clamp(x + dx, 0, width - w);
        layer.y = clamp(y + dy, 0, height - h);
      }
      changed();
      preview();
    }
    handle.setPointerCapture(start.pointerId);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", () => handle.removeEventListener("pointermove", move), { once: true });
  });
}
drag($("move"), false);
drag($("resize"), true);

function shift(items, from, offset) {
  const to = from + offset;
  if (from < 0 || to < 0 || to >= items.length) return false;
  snapshot();
  [items[from], items[to]] = [items[to], items[from]];
  return true;
}
for (const [button, offset] of [["earlier", -1], ["later", 1]]) $(button).onclick = () => {
  if (shift(project.cards, index, offset)) index += offset;
  changed();
  render();
};
for (const [button, offset] of [["back", -1], ["front", 1]]) $(button).onclick = () => {
  shift(current().layers, current().layers.indexOf(active()), offset);
  changed();
  render();
};
$("remove").onclick = () => {
  const position = current().layers.indexOf(active());
  if (position < 0) return;
  snapshot();
  current().layers.splice(position, 1);
  selected = "";
  changed();
  render();
};
$("undo").onclick = () => {
  const previous = history.pop();
  if (!previous) return;
  const revision = project.revision;
  ({project, index, selected} = previous);
  project.revision = revision;
  $("title").value = project.title;
  $("source").value = project.source;
  changed();
  render();
};
function add(layer) {
  if (current().layers.length >= 24) throw Error("카드 한 장에는 요소를 24개까지 넣을 수 있습니다.");
  snapshot();
  current().layers.push(layer);
  selected = layer.id;
  changed();
  render();
}
$("addText").onclick = action(() => add(textLayer("문구", "새 문구", 200, 58, 200)));
$("addImage").onclick = () => { replacing = ""; $("upload").click(); };
$("replaceImage").onclick = () => { replacing = selected; $("upload").click(); };
function blobOf(element, type, quality) {
  return new Promise((resolve, reject) => element.toBlob(blob => blob ? resolve(blob) : reject(Error("이미지를 만들 수 없습니다.")), type, quality));
}
$("upload").onchange = action(async event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 20 * 1024 * 1024) throw Error("20MB 이하 PNG, JPEG, WebP 파일을 골라 주세요.");
  const target = current();
  const targetProject = project;
  const replace = target.layers.find(layer => layer.id === replacing);
  const bitmap = await createImageBitmap(file);
  const normalized = document.createElement("canvas");
  const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
  normalized.width = Math.max(1, Math.round(bitmap.width * scale));
  normalized.height = Math.max(1, Math.round(bitmap.height * scale));
  normalized.getContext("2d").drawImage(bitmap, 0, 0, normalized.width, normalized.height);
  bitmap.close();
  const blob = await blobOf(normalized, "image/webp", .93);
  const result = await (await request("/admin/api/files/image", { method: "POST", body: blob })).json();
  if (project !== targetProject || current() !== target) throw Error("카드를 다시 선택해 이미지를 올려 주세요.");
  if (replace && target.layers.includes(replace)) {
    snapshot();
    replace.src = result.url;
    changed();
    render();
  } else {
    const aspect = normalized.width / normalized.height;
    const w = Math.min(width, Math.round(height * aspect));
    const h = Math.min(height, Math.round(width / aspect));
    add({ id: id(), type: "image", src: result.url, fit: "contain",
      x: Math.round((width - w) / 2), y: Math.round((height - h) / 2), w, h });
  }
});
$("save").onclick = action(async () => {
  if (!$("source").reportValidity()) return;
  const target = project;
  const data = structuredClone(target);
  const result = await (await request("/admin/api/projects/" + target.id, jsonOptions("PUT", data))).json();
  if (target !== project) return;
  project.revision = data.revision = result.revision;
  persisted = JSON.stringify(data);
  await list();
  render();
  notice(state() === persisted ? "저장했습니다." : "저장한 뒤 추가 변경사항이 있습니다.");
});
$("delete").onclick = action(async () => {
  if (!project.revision || !confirm("이 카드뉴스 저장본을 삭제할까요?")) return;
  await request("/admin/api/projects/" + project.id, jsonOptions("DELETE", { revision: project.revision }));
  loadProject(blank(), false);
  await list();
  notice("저장본을 삭제했습니다.");
});
$("download").onclick = action(async () => {
  const exportCanvas = document.createElement("canvas");
  exportCanvas.width = width;
  exportCanvas.height = height;
  const number = index + 1;
  const issues = await paint(exportCanvas.getContext("2d"), structuredClone(current()));
  if (issues.length) throw Error(issues[0]);
  const blob = await blobOf(exportCanvas, "image/png");
  const result = await (await request("/admin/api/files/png", { method: "POST", body: blob })).json();
  const link = document.createElement("a");
  link.href = result.url;
  link.download = `card-${number}.png`;
  link.click();
  notice("PNG를 보관하고 내려받았습니다.");
});

loadProject(blank(), false);
list().then(() => {
  if ($("projects").options.length > 1 && !history.length && !project.revision && !project.title) {
    $("projects").selectedIndex = 1;
    $("load").click();
  }
}).catch(error => notice(error.message));
