const sessionName = "newsroom_admin";
const lifetime = 8 * 3600;
const idPattern = /^[a-zA-Z0-9-]{1,64}$/;
const color = /^#[a-fA-F0-9]{6}$/;
const projectPath = /^\/admin\/api\/projects\/([a-zA-Z0-9-]{1,64})$/;
const filePath = /^\/admin\/api\/files\/([a-f0-9]{64}\.(webp|png))$/;
const seedImage = /^\/admin\/ui\/seed\/card-[1-4]\.webp$/;
const editorAsset = /^\/admin\/ui\/(admin\.(js|css)|seed\/(project\.json|card-[1-4]\.webp))$/;
const encoder = new TextEncoder();

function json(value, status = 200, headers = {}) {
  return Response.json(value, { status, headers: {
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers
  } });
}
const error = (message, status = 400) => json({ error: message }, status);
const denied = () => error("관리자 로그인이 필요합니다.", 401);
const now = () => Math.floor(Date.now() / 1000);

async function digest(buffer) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", buffer))]
    .map(byte => byte.toString(16).padStart(2, "0")).join("");
}

async function sessionKey(request) {
  const cookie = request.headers.get("Cookie") || "";
  const entry = cookie.split(";").map(value => value.trim()).find(value => value.startsWith(sessionName + "="));
  const token = entry?.slice(sessionName.length + 1);
  return token && /^[a-f0-9]{64}$/.test(token) ? digest(encoder.encode(token)) : null;
}

async function authenticate(request, env) {
  const key = await sessionKey(request);
  if (!key) return false;
  return Boolean(await env.CARD_DB.prepare("SELECT 1 FROM card_admin_sessions WHERE token_hash=? AND expires>?")
    .bind(key, now()).first());
}

function cookie(request, value, age) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return { "Set-Cookie": `${sessionName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure}` };
}

async function readLimited(request, maximum) {
  const input = request.body?.getReader();
  if (!input || Number(request.headers.get("Content-Length")) > maximum) throw new RangeError();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { value, done } = await input.read();
    if (done) break;
    total += value.byteLength;
    if (total > maximum) {
      await input.cancel();
      throw new RangeError();
    }
    chunks.push(value);
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

async function jsonBody(request) {
  if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json") throw new TypeError();
  return JSON.parse(new TextDecoder().decode(await readLimited(request, 500_000)));
}

async function login(request, env) {
  if (!env.CARD_ADMIN_PASSWORD) return error("관리자 비밀번호가 설정되지 않았습니다.", 503);
  const { password } = await jsonBody(request);
  if (typeof password !== "string" || password.length > 256) return denied();
  const got = await digest(encoder.encode(password));
  const expected = await digest(encoder.encode(env.CARD_ADMIN_PASSWORD));
  let different = 0;
  for (let i = 0; i < got.length; i++) different |= got.charCodeAt(i) ^ expected.charCodeAt(i);
  if (different) return error("비밀번호를 확인해 주세요.", 401);
  const token = [...crypto.getRandomValues(new Uint8Array(32))].map(byte => byte.toString(16).padStart(2, "0")).join("");
  await env.CARD_DB.batch([
    env.CARD_DB.prepare("DELETE FROM card_admin_sessions WHERE expires<=? OR token_hash=?")
      .bind(now(), (await sessionKey(request)) || ""),
    env.CARD_DB.prepare("INSERT INTO card_admin_sessions VALUES(?,?)").bind(await digest(encoder.encode(token)), now() + lifetime)
  ]);
  return json({ ok: true }, 200, cookie(request, token, lifetime));
}

const string = (value, max) => typeof value === "string" && value.length <= max;
const isId = value => string(value, 64) && idPattern.test(value);
const isColor = value => string(value, 7) && color.test(value);

async function validate(data, id, env) {
  if (!data || data.id !== id || !string(data.title, 300) || !string(data.source, 2048)
      || !Array.isArray(data.cards) || data.cards.length !== 4) return false;
  if (data.source && (!URL.canParse(data.source) || !["https:", "http:"].includes(new URL(data.source).protocol))) return false;
  if (new Set(data.cards.map(card => card?.id)).size !== 4) return false;
  const files = new Set();
  for (const card of data.cards) {
    if (!card || !isId(card.id) || !isColor(card.background) || !Array.isArray(card.layers) || card.layers.length > 24) return false;
    if (new Set(card.layers.map(layer => layer?.id)).size !== card.layers.length) return false;
    for (const layer of card.layers) {
      if (!layer || !isId(layer.id) || !["x", "y", "w", "h"].every(key => Number.isInteger(layer[key]))
          || layer.x < 0 || layer.y < 0 || layer.w < 1 || layer.h < 1
          || layer.x + layer.w > 1080 || layer.y + layer.h > 1350) return false;
      if (layer.type === "image") {
        if (!string(layer.src, 110) || !["cover", "contain"].includes(layer.fit)) return false;
        if (!seedImage.test(layer.src)) {
          const match = filePath.exec(layer.src);
          if (!match || match[2] !== "webp") return false;
          files.add(match[1]);
        }
      } else if (layer.type !== "text" || !string(layer.label, 40) || !string(layer.text, 2000)
          || !isColor(layer.color) || !Number.isInteger(layer.size) || layer.size < 8 || layer.size > 240
          || ![400, 600, 700, 900].includes(layer.weight) || !["sans", "serif", "mono"].includes(layer.font)
          || !["left", "center", "right"].includes(layer.align)) return false;
    }
  }
  const present = await Promise.all([...files].map(file => env.CARD_FILES.head(file)));
  return present.every(Boolean);
}

async function projectRoute(request, env, id) {
  if (request.method === "GET") {
    const record = await env.CARD_DB.prepare("SELECT data FROM card_projects WHERE id=?").bind(id).first();
    return record ? json(JSON.parse(record.data)) : error("카드뉴스가 없습니다.", 404);
  }
  if (!["PUT", "DELETE"].includes(request.method)) return error("요청 방식이 올바르지 않습니다.", 405);
  const data = await jsonBody(request);
  const revision = data?.revision;
  if (!Number.isSafeInteger(revision) || revision < 0) return error("저장본 버전을 확인해 주세요.");
  let statement;
  if (request.method === "DELETE") {
    statement = env.CARD_DB.prepare("DELETE FROM card_projects WHERE id=? AND revision=?").bind(id, revision);
  } else {
    if (!await validate(data, id, env)) return error("카드 배치 또는 기사 정보를 확인해 주세요.");
    data.revision = revision + 1;
    const serialized = JSON.stringify(data);
    statement = revision
      ? env.CARD_DB.prepare("UPDATE card_projects SET title=?,data=?,revision=revision+1,updated=CURRENT_TIMESTAMP WHERE id=? AND revision=?")
        .bind(data.title, serialized, id, revision)
      : env.CARD_DB.prepare("INSERT OR IGNORE INTO card_projects(id,title,data) VALUES (?,?,?)").bind(id, data.title, serialized);
  }
  const result = await statement.run();
  return result.meta.changes ? json({ revision: revision + 1 }) : error("다른 창에서 저장본이 바뀌었습니다. 다시 불러와 주세요.", 409);
}

async function upload(request, env, extension) {
  const bytes = await readLimited(request, 10 * 1024 * 1024);
  const type = extension === "png" ? "image/png" : "image/webp";
  const text = (start, end) => String.fromCharCode(...bytes.subarray(start, end));
  const header = new DataView(bytes.buffer);
  const valid = extension === "png"
    ? bytes.length >= 24 && header.getUint32(0) === 0x89504e47 && header.getUint32(4) === 0x0d0a1a0a
      && text(12, 16) === "IHDR" && header.getUint32(16) === 1080 && header.getUint32(20) === 1350
    : text(0, 4) === "RIFF" && text(8, 12) === "WEBP";
  if (!valid || request.headers.get("Content-Type") !== type) return error("지원하는 이미지 형식을 확인해 주세요.");
  const file = await digest(bytes) + "." + extension;
  await env.CARD_FILES.put(file, bytes, { httpMetadata: { contentType: type } });
  return json({ url: "/admin/api/files/" + file }, 201);
}

async function assets(env, request, path, privateAsset = false) {
  const url = new URL(path, request.url);
  const response = await env.ASSETS.fetch(new Request(url, request));
  if (!privateAsset) return response;
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "private, no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  return new Response(response.body, { status: response.status, headers });
}

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const read = method === "GET" || method === "HEAD";
  if (path === "/api/newsroom" && read) {
    return json({ drafts: [], articles: [], records: [], new_items: [], check: {}, next_check: null, direction: false });
  }
  if (path === "/card-news/edits" && read) return json(null);
  if (!(path === "/admin" || path.startsWith("/admin/"))) {
    if (!read || path.startsWith("/private/")) return error("페이지가 없습니다.", 404);
    if (path === "/") return assets(env, request, "/index.html");
    if (path === "/card-news" || path === "/card-news/") {
      if (path === "/card-news") return Response.redirect(new URL("/card-news/", request.url), 302);
      return assets(env, request, "/card-news/index.html");
    }
    if (/^\/card-news\/(style\.css|editor\.js|defaults\.json|assets\/card-[1-4]\.webp)$/.test(path))
      return env.ASSETS.fetch(request);
    return error("페이지가 없습니다.", 404);
  }
  if (!read && ((request.headers.get("Origin") && request.headers.get("Origin") !== url.origin)
      || ![null, "same-origin"].includes(request.headers.get("Sec-Fetch-Site")))) {
    return error("같은 관리자 화면에서 요청해 주세요.", 403);
  }
  if (path === "/admin/login.css" && read) return assets(env, request, "/private/admin.css");
  if (path === "/admin/login.js" && read) return assets(env, request, "/private/login.js");
  if (path === "/admin/api/login" && method === "POST") return login(request, env);
  const allowed = await authenticate(request, env);
  if ((path === "/admin" || path === "/admin/") && read)
    return assets(env, request, allowed ? "/private/editor.html" : "/private/login.html", true);
  if (!allowed) return denied();
  if (read && editorAsset.test(path)) return assets(env, request, path.replace("/admin/ui/", "/private/"), true);
  if (method === "POST" && path === "/admin/api/logout") {
    await env.CARD_DB.prepare("DELETE FROM card_admin_sessions WHERE token_hash=?").bind(await sessionKey(request)).run();
    return json({ ok: true }, 200, cookie(request, "", 0));
  }
  if (read && path === "/admin/api/projects") {
    const result = await env.CARD_DB.prepare("SELECT id,title FROM card_projects ORDER BY updated DESC,id").all();
    return json(result.results);
  }
  const project = projectPath.exec(path);
  if (project) return projectRoute(request, env, project[1]);
  if (method === "POST" && path === "/admin/api/files/image") return upload(request, env, "webp");
  if (method === "POST" && path === "/admin/api/files/png") return upload(request, env, "png");
  const file = filePath.exec(path);
  if (read && file) {
    const object = await env.CARD_FILES.get(file[1]);
    if (!object) return error("파일이 없습니다.", 404);
    return new Response(method === "HEAD" ? null : object.body, { headers: {
      "Content-Type": file[2] === "png" ? "image/png" : "image/webp",
      "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"
    } });
  }
  return error("페이지가 없습니다.", 404);
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (cause) {
      if (cause instanceof SyntaxError || cause instanceof TypeError || cause instanceof RangeError)
        return error("입력 또는 파일 형식을 확인해 주세요.");
      console.error(cause);
      return error("저장소 요청을 처리하지 못했습니다.", 500);
    }
  }
};
