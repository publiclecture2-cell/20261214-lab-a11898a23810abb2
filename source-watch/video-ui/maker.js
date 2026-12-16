const $ = id => document.getElementById(id);
const canvas = $("canvas");
const ctx = canvas.getContext("2d", { alpha: false });
const W = canvas.width;
const H = canvas.height;
const seed = await fetch("/video/seed.json").then(response => response.json());
const font = '"Noto Sans CJK KR","Apple SD Gothic Neo","Malgun Gothic",sans-serif';
const illustrations = new Map();
await Promise.all(seed.scenes.map(async scene => {
  const image = new Image();
  image.src = scene.image;
  try { await image.decode(); illustrations.set(scene.image, image); } catch {}
}));

let project = structuredClone(seed);
let selected = 0;
let animation = 0;
let recording = false;
let importing = false;
const timing = () => project.scenes.reduce((sum, scene) => sum + scene.seconds, 0);
const sceneAt = index => project.scenes[index];
const example = {
  title: "수변도서관, 저녁 열람실 시범 운영",
  sourceTitle: "", url: "", fiction: true,
  scenes: [
    { heading: "저녁 열람실\n시범 운영", script: "가상의 수변도서관이 저녁 열람실을 시범 운영합니다.", caption: "퇴근 후에도 열람실을 이용할 수 있습니다.", seconds: 5 },
    { heading: "운영 시간", script: "시범 기간에는 평일 오후 9시까지 열람실을 엽니다.", caption: "평일 오후 9시까지 운영", seconds: 5 },
    { heading: "이용 방법", script: "시범 운영 중에는 안내 데스크에서 방문 기록을 남깁니다.", caption: "방문 기록은 안내 데스크에서 작성", seconds: 5 }
  ]
};

function status(message) { $("status").textContent = message; }
function clock(seconds) { return Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0"); }
function wrap(text, width) {
  const output = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const char of paragraph) {
      if (line && ctx.measureText(line + char).width > width) {
        output.push(line);
        line = "";
      }
      line += char;
    }
    output.push(line);
  }
  return output;
}

function textBlock(text, weight, size, maxWidth, maxHeight, x, y, color) {
  let lines;
  while (size >= 10) {
    ctx.font = `${weight} ${size}px ${font}`;
    lines = wrap(text, maxWidth);
    if (lines.length * size * 1.24 <= maxHeight || size === 10) break;
    size--;
  }
  ctx.textBaseline = "top";
  ctx.fillStyle = color;
  const visible = Math.floor(maxHeight / (size * 1.24));
  if (lines.length > visible && visible > 0) {
    lines = lines.slice(0, visible);
    let last = lines[visible - 1];
    while (last && ctx.measureText(last + "…").width > maxWidth) last = last.slice(0, -1);
    lines[visible - 1] = last + "…";
  }
  lines.forEach((line, n) => ctx.fillText(line, x, y + n * size * 1.24));
}

function draw(index, elapsed) {
  const scene = sceneAt(index);
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#0d1c2a";
  ctx.fillRect(0, 0, W, H);
  const image = illustrations.get(scene.image);
  if (image) {
    const scale = Math.max(W / image.width, H / image.height) * (1 + .035 * elapsed / scene.seconds);
    const w = image.width * scale;
    const h = image.height * scale;
    ctx.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
  }
  const shade = ctx.createLinearGradient(0, 0, 0, H);
  shade.addColorStop(0, "#091626dd");
  shade.addColorStop(.55, "#09162605");
  shade.addColorStop(1, "#091626fa");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);
  const fade = value => 1 - (1 - Math.min(1, Math.max(0, value))) ** 3;
  ctx.globalAlpha = fade(elapsed / .5);
  textBlock(project.fiction ? "실습용 가상 기사" : project.title, 700, 28, 600, 84, 60, 70, "#f9ce91");
  textBlock(scene.heading, 900, 72, 600, 320, 60, 165 + 20 * (1 - fade(elapsed / .5)), "#ffffff");
  ctx.globalAlpha = fade((elapsed - .23) / .55);
  textBlock(scene.caption, 700, 45, 600, 220, 60, 865, "#ffffff");
  ctx.globalAlpha = 1;
  if (image) textBlock("AI 삽화", 600, 23, 600, 30, 60, 1158, "#cebca5");
  if (index === project.scenes.length - 1 && !project.fiction) {
    textBlock(project.sourceTitle, 700, 24, 600, 76, 60, 1080, "#f9ce91");
    textBlock(project.url, 400, 20, 600, 62, 60, 1192, "#e6edf3");
  }
}

function at(time) {
  let offset = time;
  for (let index = 0; index < project.scenes.length; index++) {
    const scene = sceneAt(index);
    if (offset < scene.seconds || index === project.scenes.length - 1) {
      draw(index, Math.min(offset, scene.seconds));
      return;
    }
    offset -= scene.seconds;
  }
}

function stop() {
  cancelAnimationFrame(animation);
  animation = 0;
  $("play").textContent = "미리보기 재생";
}

function resetFrame() {
  stop();
  draw(selected, 2);
  $("time").textContent = clock(timing());
}

function renderScenes() {
  $("scenes").replaceChildren(...project.scenes.map((scene, index) => {
    const button = document.createElement("button");
    button.textContent = `${index + 1}장면`;
    button.disabled = recording;
    if (index === selected) button.setAttribute("aria-current", "true");
    button.onclick = () => { selected = index; renderScenes(); };
    return button;
  }));
  const scene = sceneAt(selected);
  for (const field of ["heading", "script", "caption", "seconds"]) $(field).value = scene[field];
  $("earlier").disabled = recording || selected === 0;
  $("later").disabled = recording || selected === project.scenes.length - 1;
  $("remove").disabled = recording || project.scenes.length === 1;
  $("add").disabled = recording || project.scenes.length >= 6;
  resetFrame();
}

function setProject(data) {
  project = structuredClone(data);
  selected = 0;
  $("articleUrl").value = project.url;
  for (const field of ["title", "sourceTitle", "url"]) $(field).value = project[field];
  $("fictionFlag").checked = project.fiction;
  renderScenes();
}

function derived(title, url, excerpts) {
  const scenes = [{ heading: title, script: excerpts[0], caption: excerpts[0], seconds: 6 }];
  excerpts.slice(1).forEach((line, n) => {
    scenes.push({ heading: n === 0 ? "주요 내용" : "이어지는 내용", script: line, caption: line, seconds: 6 });
  });
  if (scenes.length === 1) scenes.push({ heading: "기사 출처", script: title, caption: "원문에서 자세한 내용을 확인할 수 있습니다.", seconds: 5 });
  return { title, sourceTitle: title, url, fiction: false, scenes };
}

function fromText(value, url) {
  const rows = value.trim().split(/\n+/).map(row => row.trim()).filter(Boolean);
  const titleRow = rows.length > 1 && rows[0].length <= 120 && !/[.!?]$/.test(rows[0]);
  const body = titleRow ? rows.slice(1) : rows;
  const sentences = body.flatMap(row => row.split(/(?<=[.!?。])\s+/)).filter(Boolean);
  const title = titleRow ? rows[0] : (sentences[0] || "").slice(0, 100);
  return derived(title, url, sentences.slice(0, 4).map(sentence => sentence.length > 160 ? sentence.slice(0, 159) + "…" : sentence));
}

async function checked(response) {
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "요청을 처리할 수 없습니다.");
  return data;
}

$("import").onclick = async () => {
  if (importing || recording) return;
  const body = $("articleBody").value.trim();
  const url = $("articleUrl").value.trim();
  if (url && !/^(https?):\/\//i.test(url)) return status("http 또는 https 기사 주소를 입력해 주세요.");
  if (!body && !url) return status("기사 주소나 본문을 입력하거나 가상 기사 예시를 골라 주세요.");
  importing = true;
  $("import").disabled = true;
  try {
    if (body) setProject(fromText(body, url));
    else if (url === seed.url) setProject(seed);
    else {
      status("기사 본문을 읽고 있습니다.");
      const imported = await checked(await fetch("/video/api/article", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url })
      }));
      setProject(derived(imported.title, imported.url, imported.excerpts));
    }
    status("기사 초안을 만들었습니다. 제목, 대본과 자막을 확인해 주세요.");
  } catch (error) { status(error.message); }
  finally { importing = false; $("import").disabled = false; }
};
$("example").onclick = () => { $("articleBody").value = ""; setProject(seed); status(""); };
$("fiction").onclick = () => { $("articleBody").value = ""; setProject(example); status(""); };
for (const field of ["title", "sourceTitle", "url"]) $(field).oninput = event => { project[field] = event.target.value; resetFrame(); };
$("fictionFlag").onchange = event => { project.fiction = event.target.checked; resetFrame(); };
for (const field of ["heading", "script", "caption"]) $(field).oninput = event => { sceneAt(selected)[field] = event.target.value; resetFrame(); };
$("seconds").onchange = event => {
  sceneAt(selected).seconds = Math.min(12, Math.max(2, Math.round(Number(event.target.value)) || 5));
  renderScenes();
};
$("useScript").onclick = () => {
  const script = sceneAt(selected).script.trim();
  if (!script || script.length > 230) return status("자막에 넣을 대본을 230자 이하로 작성해 주세요.");
  sceneAt(selected).caption = script;
  renderScenes();
  status("대본을 화면 자막에 적용했습니다.");
};
$("add").onclick = () => {
  project.scenes.splice(++selected, 0, { heading: "새 장면", script: "", caption: "", seconds: 5 });
  renderScenes();
};
$("remove").onclick = () => {
  if (project.scenes.length < 2) return;
  project.scenes.splice(selected, 1);
  selected = Math.min(selected, project.scenes.length - 1);
  renderScenes();
};
function move(offset) {
  const target = selected + offset;
  if (!sceneAt(target)) return;
  [project.scenes[selected], project.scenes[target]] = [project.scenes[target], project.scenes[selected]];
  selected = target;
  renderScenes();
}
$("earlier").onclick = () => move(-1);
$("later").onclick = () => move(1);

function play(done) {
  stop();
  const duration = timing();
  $("play").textContent = recording ? "영상 저장 중" : "재생 정지";
  let origin;
  const frame = time => {
    origin ??= time;
    const elapsed = Math.min((time - origin) / 1000, duration);
    at(elapsed);
    $("time").textContent = clock(elapsed) + " / " + clock(duration);
    if (elapsed < duration) animation = requestAnimationFrame(frame);
    else { stop(); done?.(); }
  };
  animation = requestAnimationFrame(frame);
}
$("play").onclick = () => { if (animation) resetFrame(); else play(); };

$("save").onclick = async () => {
  if (recording || importing) return;
  if (!$("url").reportValidity()) return;
  const type = ["video/mp4;codecs=avc1.420028", "video/mp4", "video/webm;codecs=vp8"]
    .find(mime => window.MediaRecorder?.isTypeSupported(mime));
  if (!type || !canvas.captureStream) return status("이 브라우저는 영상 저장을 지원하지 않습니다.");
  const controls = [...document.querySelectorAll("input, textarea, button")].filter(item => !item.disabled);
  recording = true;
  controls.forEach(item => { item.disabled = true; });
  stop();
  at(0);
  $("output").hidden = true;
  const stream = canvas.captureStream(30);
  try {
    const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 4_000_000 });
    const chunks = [];
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    const blob = await new Promise((resolve, reject) => {
      recorder.onerror = () => reject(Error("영상 인코딩에 실패했습니다."));
      recorder.onstop = () => resolve(new Blob(chunks, { type: type.split(";")[0] }));
      recorder.start();
      status("미리보기와 같은 화면을 녹화합니다. 탭을 열어 두세요.");
      play(() => recorder.stop());
    });
    const data = await checked(await fetch("/video/api/save", { method: "POST", body: blob }));
    $("watch").href = data.url;
    $("download").href = data.download;
    $("output").hidden = false;
    status("영상 파일을 저장했습니다.");
  } catch (error) { status(error.message); }
  finally {
    stream.getTracks().forEach(track => track.stop());
    recording = false;
    controls.forEach(item => { item.disabled = false; });
    renderScenes();
  }
};

setProject(seed);
