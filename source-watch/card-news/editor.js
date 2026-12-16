const get = id => document.getElementById(id);
const card = get("card");
const frame = get("frame");
const status = get("status");
const fields = ["size", "color", "weight", "align"];
const font = '"Noto Sans KR", "Noto Sans CJK KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';
const measure = document.createElement("canvas").getContext("2d");
const fontOf = box => `${box.weight} ${box.size}px ${font}`;
const limit = (value, min, max) => Math.max(min, Math.min(value, max));
const history = [];
let page = 0;
let selected = -1;
let saved;
let defaults;
let cards;

function lines(box) {
  measure.font = fontOf(box);
  const output = [];
  for (const paragraph of box.text.split("\n")) {
    let line = "";
    for (const character of paragraph) {
      if (line && measure.measureText(line + character).width > box.w) {
        output.push(line);
        line = "";
      }
      line += character;
    }
    output.push(line);
  }
  return output;
}

function remember() {
  history.push({ page, selected, boxes: structuredClone(cards[page].boxes) });
  get("undo").disabled = false;
}

function changeStatus() {
  status.textContent = JSON.stringify(cards.map(item => item.boxes)) === saved ? "" : "저장하지 않은 변경사항이 있습니다.";
}

function updateControls() {
  get("box").value = selected;
  const box = cards[page].boxes[selected];
  for (const field of fields) {
    get(field).disabled = !box;
    if (box) get(field).value = box[field];
  }
  for (const [index, element] of [...card.children].entries()) {
    element.classList.toggle("selected", selected === index);
  }
}

function paint(element, copy, box) {
  Object.assign(element.style, {
    left: box.x + "px", top: box.y + "px", width: box.w + "px",
    fontSize: box.size + "px", color: box.color, fontWeight: box.weight, textAlign: box.align
  });
  if (!copy.isContentEditable) copy.textContent = lines(box).join("\n");
}

function drag(handle, element, copy, box, index, resize) {
  handle.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    event.preventDefault();
    if (document.activeElement === copy) copy.blur();
    selected = index;
    updateControls();
    handle.setPointerCapture(event.pointerId);
    const scale = frame.clientWidth / 1080;
    const { x, y, w } = box;
    let moved = false;
    const move = current => {
      const dx = Math.round((current.clientX - event.clientX) / scale);
      const dy = Math.round((current.clientY - event.clientY) / scale);
      if (!moved && Math.abs(dx) + Math.abs(dy) < 5) return;
      if (!moved) remember();
      moved = true;
      if (resize) box.w = limit(w + dx, 80, 1080 - box.x);
      else {
        box.x = limit(x + dx, 0, 1080 - w);
        box.y = limit(y + dy, 0, Math.max(0, 1920 - element.offsetHeight));
      }
      paint(element, copy, box);
      changeStatus();
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("lostpointercapture", () => handle.removeEventListener("pointermove", move), { once: true });
  });
}

function render() {
  card.replaceChildren();
  const { image, boxes } = cards[page];
  card.style.backgroundImage = `url("./assets/${image}")`;
  get("page").textContent = `${page + 1} / ${cards.length}`;
  get("prev").disabled = page === 0;
  get("next").disabled = page === cards.length - 1;
  get("box").replaceChildren(new Option("글자 상자 선택", "-1"));
  boxes.forEach((box, index) => {
    get("box").add(new Option(box.label, index));
    const element = document.createElement("div");
    element.className = "box";
    const border = document.createElement("button");
    border.type = "button";
    border.className = "border";
    border.setAttribute("aria-label", box.label + " 위치 이동");
    const copy = document.createElement("div");
    copy.className = "copy";
    copy.tabIndex = 0;
    copy.setAttribute("aria-label", box.label);
    const grip = document.createElement("button");
    grip.type = "button";
    grip.className = "grip";
    grip.setAttribute("aria-label", box.label + " 너비 조절");
    element.append(border, copy, grip);
    card.append(element);
    paint(element, copy, box);
    function beginEdit() {
      if (copy.isContentEditable) return;
      selected = index;
      updateControls();
      copy.contentEditable = "plaintext-only";
      copy.textContent = box.text;
    }
    copy.addEventListener("focus", beginEdit);
    function focusCopy() {
      beginEdit();
      copy.focus();
    }
    copy.addEventListener("click", focusCopy);
    let touchStart;
    copy.addEventListener("touchstart", event => {
      touchStart = event.changedTouches[0];
    }, { passive: true });
    copy.addEventListener("touchend", event => {
      const touch = event.changedTouches[0];
      if (!touchStart || Math.hypot(touch.clientX - touchStart.clientX, touch.clientY - touchStart.clientY) > 10) return;
      if (!copy.isContentEditable) {
        event.preventDefault();
        focusCopy();
      }
    });
    function edit() {
      const text = copy.innerText.replace(/\r/g, "").slice(0, 2000);
      if (text !== box.text) {
        remember();
        box.text = text;
        changeStatus();
      }
    }
    copy.addEventListener("blur", () => {
      edit();
      copy.removeAttribute("contenteditable");
      paint(element, copy, box);
    });
    drag(border, element, copy, box, index, false);
    drag(grip, element, copy, box, index, true);
  });
  updateControls();
}

function navigate(offset) {
  const target = limit(page + offset, 0, cards.length - 1);
  if (target === page) return;
  document.activeElement.blur();
  page = target;
  selected = -1;
  render();
}

async function download() {
  document.activeElement.blur();
  const item = structuredClone(cards[page]);
  const number = page + 1;
  const image = new Image();
  image.src = "./assets/" + item.image;
  await image.decode();
  await document.fonts.ready;
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1920;
  const ctx = canvas.getContext("2d");
  const scale = Math.max(1080 / image.width, 1920 / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  ctx.drawImage(image, (1080 - width) / 2, (1920 - height) / 2, width, height);
  const shade = ctx.createLinearGradient(0, 0, 0, 1920);
  shade.addColorStop(0, "#06101ccb");
  shade.addColorStop(.55, "#06101c12");
  shade.addColorStop(1, "#06101ce8");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, 1080, 1920);
  for (const box of item.boxes) {
    ctx.font = fontOf(box);
    ctx.fillStyle = box.color;
    ctx.textAlign = box.align;
    ctx.shadowColor = "#000b";
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 4;
    const metrics = ctx.measureText("가A");
    const lineHeight = box.size * 1.2;
    const baseline = (lineHeight + metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 2;
    const x = box.x + { left: 0, center: box.w / 2, right: box.w }[box.align];
    lines(box).forEach((line, index) => ctx.fillText(line, x, box.y + baseline + index * lineHeight));
  }
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("PNG");
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `busan-opera-${number}.png`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function load() {
  const [initial, edits] = await Promise.all([
    fetch("./defaults.json").then(response => response.json()),
    fetch("./edits").then(response => {
      if (!response.ok) throw new Error("edits");
      return response.json();
    })
  ]);
  defaults = initial;
  cards = structuredClone(defaults);
  if (edits) cards.forEach((item, index) => { item.boxes = edits[index]; });
  saved = JSON.stringify(cards.map(item => item.boxes));
  render();
  new ResizeObserver(() => {
    card.style.transform = `scale(${frame.clientWidth / 1080})`;
  }).observe(frame);
  get("prev").onclick = () => navigate(-1);
  get("next").onclick = () => navigate(1);
  let swipe;
  frame.addEventListener("touchstart", event => {
    swipe = event.target === card ? event.changedTouches[0] : null;
  }, { passive: true });
  frame.addEventListener("touchend", event => {
    if (!swipe) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - swipe.clientX;
    if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(touch.clientY - swipe.clientY)) navigate(dx > 0 ? -1 : 1);
    swipe = null;
  }, { passive: true });
  get("box").onchange = event => {
    selected = Number(event.target.value);
    updateControls();
  };
  for (const field of fields) get(field).onchange = event => {
    const box = cards[page].boxes[selected];
    if (!box) return;
    remember();
    const value = event.target.value;
    box[field] = field === "size" ? limit(Number(value), 18, 180) : field === "weight" ? Number(value) : value;
    render();
    get(field).focus();
    changeStatus();
  };
  get("undo").onclick = () => {
    const previous = history.pop();
    ({ page, selected } = previous);
    cards[page].boxes = previous.boxes;
    get("undo").disabled = history.length === 0;
    render();
    changeStatus();
  };
  get("reset").onclick = () => {
    remember();
    cards[page] = structuredClone(defaults[page]);
    render();
    changeStatus();
  };
  get("save").onclick = async () => {
    document.activeElement.blur();
    const button = get("save");
    button.disabled = true;
    const body = JSON.stringify(cards.map(item => item.boxes));
    try {
      const response = await fetch("./edits", { method: "POST", headers: { "Content-Type": "application/json" }, body });
      if (response.status === 401) {
        status.textContent = "뉴스룸 관리자 화면에서 로그인한 뒤 저장해 주세요.";
        return;
      }
      if (!response.ok) throw new Error("save");
      saved = body;
      changeStatus();
      if (!status.textContent) status.textContent = "파일에 저장했습니다.";
    } catch {
      status.textContent = "저장에 실패했습니다. 다시 시도해 주세요.";
    } finally {
      button.disabled = false;
    }
  };
  get("download").onclick = () => download().catch(() => { status.textContent = "PNG를 만들 수 없습니다."; });
  get("undo").disabled = true;
}

load().catch(() => { status.textContent = "카드 또는 편집 파일을 불러올 수 없습니다."; });
