const express = require("express");
const ytSearch = require("yt-search");
const { execFile } = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");

const app = express();
let busy = false; // ফ্রি সার্ভারে একসাথে একটাই ডাউনলোড

// yt-dlp না থাকলে সার্ভার নিজেই নামিয়ে নেবে
const YTDLP = path.join(os.tmpdir(), "yt-dlp");
const YTDLP_URL = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux";
let ytdlpReady = null;

function ensureYtDlp() {
  if (ytdlpReady) return ytdlpReady;
  ytdlpReady = (async () => {
    if (fs.existsSync(YTDLP) && fs.statSync(YTDLP).size > 1000000) return;
    const r = await fetch(YTDLP_URL, { redirect: "follow" });
    if (!r.ok) throw new Error("yt-dlp নামানো যায়নি (HTTP " + r.status + ")");
    fs.writeFileSync(YTDLP, Buffer.from(await r.arrayBuffer()));
    fs.chmodSync(YTDLP, 0o755);
    console.log("yt-dlp প্রস্তুত");
  })().catch(e => {
    ytdlpReady = null; // পরেরবার আবার চেষ্টা করবে
    throw e;
  });
  return ytdlpReady;
}
ensureYtDlp().catch(e => console.log("yt-dlp এরর:", e.message));

function auth(req, res) {
  const keys = (process.env.MY_KEY || "")
    .split(",").map(k => k.trim()).filter(Boolean);
  if (!keys.includes(req.query.key)) {
    res.status(401).json({ error: "ভুল key" });
    return false;
  }
  return true;
}

// ১) সার্চ: /api/search?key=...&q=গান
app.get("/api/search", async (req, res) => {
  if (!auth(req, res)) return;
  const q = (req.query.q || "").trim();
  if (!q) return res.status(400).json({ error: "q দিন" });

  try {
    const r = await ytSearch(q);
    const list = r.videos.slice(0, 6).map(v => ({
      id: v.videoId,
      title: v.title,
      duration: v.timestamp,
      channel: v.author && v.author.name,
      views: v.views,
      thumbnail: v.thumbnail
    }));
    res.json({ author: "MR JUWEL", results: list });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ২) ভিডিও: /api/video?key=...&id=VIDEO_ID
app.get("/api/video", async (req, res) => {
  if (!auth(req, res)) return;
  const id = req.query.id || "";
  if (!/^[\w-]{11}$/.test(id))
    return res.status(400).json({ error: "ভুল ভিডিও id" });
  if (busy)
    return res.status(429).json({ error: "সার্ভার ব্যস্ত, একটু পরে চেষ্টা করুন" });

  try {
    await ensureYtDlp();
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }

  busy = true;
  const out = path.join(os.tmpdir(), `${id}_${Date.now()}.mp4`);
  const args = [
    "-f", "best[height<=360][ext=mp4]/best[ext=mp4]/best",
    "--max-filesize", "25M",
    "--match-filter", "duration<600",
    "--no-playlist",
    "--extractor-args", "youtube:player_client=ios,tv,web_safari",
    "-o", out,
    `https://www.youtube.com/watch?v=${id}`
  ];

  execFile(YTDLP, args, { timeout: 170000 }, (err, stdout, stderr) => {
    busy = false;
    if (err || !fs.existsSync(out)) {
      const msg = String(stderr || err?.message || "ডাউনলোড হয়নি").slice(-300);
      return res.status(500).json({ error: msg });
    }
    res.sendFile(out, () => fs.unlink(out, () => {}));
  });
});

app.listen(process.env.PORT || 3000);
