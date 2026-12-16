const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");

const revised = process.argv.includes("--revised");
const suffix = revised ? "-revised" : "";
const fps = 30;
const frameCount = 30 * fps;

function ivfHeader() {
  const header = Buffer.alloc(32);
  header.write("DKIF");
  header.writeUInt16LE(32, 6);
  header.write("VP80", 8);
  header.writeUInt16LE(1080, 12);
  header.writeUInt16LE(1920, 14);
  header.writeUInt32LE(fps, 16);
  header.writeUInt32LE(1, 20);
  header.writeUInt32LE(frameCount, 24);
  return header;
}

async function exportMotion() {
  const browser = await chromium.launch({
    executablePath: process.env.MOTION_CHROMIUM,
    args: ["--no-sandbox"]
  });
  const output = path.join(__dirname, `busan-opera${suffix}.mp4`);
  const temporary = output + ".tmp.mp4";
  const intermediate = output + ".tmp.ivf";
  try {
    const page = await browser.newPage();
    const origin = process.env.MOTION_PREVIEW || "http://127.0.0.1:8080";
    await page.goto(origin + `/motion/render${suffix}.html`);
    await page.waitForFunction(() => typeof window.renderMotionFrame === "function");
    const issues = await page.evaluate(() => window.checkMotionLayout());
    if (issues.length) throw Error(JSON.stringify(issues));
    const poster = await page.evaluate(() => {
      window.renderMotionFrame(2);
      return document.querySelector("canvas").toDataURL("image/jpeg", .92).split(",")[1];
    });
    fs.writeFileSync(path.join(__dirname, `poster${suffix}.jpg`), Buffer.from(poster, "base64"));

    await page.evaluate(() => {
      window.encodedFrames = [];
      window.motionEncoder = new VideoEncoder({
        output(chunk) {
          const buffer = new Uint8Array(chunk.byteLength);
          chunk.copyTo(buffer);
          let binary = "";
          for (let i = 0; i < buffer.length; i += 16_384)
            binary += String.fromCharCode(...buffer.subarray(i, i + 16_384));
          window.encodedFrames.push({ timestamp: chunk.timestamp, data: btoa(binary) });
        },
        error(error) { window.encoderError = error.message; }
      });
      window.motionEncoder.configure({
        codec: "vp8", width: 1080, height: 1920, bitrate: 18_000_000,
        framerate: 30, latencyMode: "realtime"
      });
    });

    const file = fs.openSync(intermediate, "w");
    let written = 0;
    try {
      fs.writeSync(file, ivfHeader());
      for (let start = 0; start < frameCount; start += 30) {
        const frames = await page.evaluate(async ({ start, fps }) => {
          const surface = document.querySelector("canvas");
          const encoder = window.motionEncoder;
          for (let i = start; i < start + 30; i++) {
            window.renderMotionFrame(i / fps);
            const frame = new VideoFrame(surface, { timestamp: Math.round(i * 1_000_000 / fps) });
            encoder.encode(frame, { keyFrame: i % 60 === 0 });
            frame.close();
            if (encoder.encodeQueueSize > 3) await encoder.flush();
          }
          await encoder.flush();
          if (window.encoderError) throw Error(window.encoderError);
          return window.encodedFrames.splice(0);
        }, { start, fps });
        for (const frame of frames) {
          const bytes = Buffer.from(frame.data, "base64");
          const header = Buffer.alloc(12);
          header.writeUInt32LE(bytes.length);
          header.writeBigUInt64LE(BigInt(Math.round(frame.timestamp * fps / 1_000_000)), 4);
          fs.writeSync(file, header);
          fs.writeSync(file, bytes);
          written++;
        }
      }
    } finally {
      fs.closeSync(file);
    }
    if (written !== frameCount) throw Error(`Expected ${frameCount} frames, encoded ${written}.`);
    const encoder = spawn(process.env.MOTION_FFMPEG || require("@ffmpeg-installer/ffmpeg").path, [
      "-y", "-v", "error", "-threads", "3", "-i", intermediate, "-an",
      "-c:v", "libx264", "-threads", "3", "-pix_fmt", "yuv420p", "-preset", "veryfast",
      "-crf", "18", "-movflags", "+faststart", temporary
    ], { stdio: ["ignore", "ignore", "inherit"] });
    const [code] = await once(encoder, "exit");
    if (code !== 0) throw Error("FFmpeg exited with code " + code);
    fs.renameSync(temporary, output);
  } finally {
    fs.rmSync(intermediate, { force: true });
    fs.rmSync(temporary, { force: true });
    await browser.close();
  }
}
exportMotion().catch(error => { console.error(error); process.exitCode = 1; });
