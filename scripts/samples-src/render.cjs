const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1000, height: 760 }, deviceScaleFactor: 1 });
  const out = process.argv[2];
  const sched = fs.readFileSync(path.join(__dirname, "schedule.html"), "utf8");
  await p.setContent(sched.replace("BODYCLASS", ""));
  await p.screenshot({ path: path.join(out, "clean.jpg"), type: "jpeg", quality: 82 });
  await p.setContent(sched.replace("BODYCLASS", "blur"));
  await p.screenshot({ path: path.join(out, "blurry.jpg"), type: "jpeg", quality: 70 });
  await p.setContent(fs.readFileSync(path.join(__dirname, "other.html"), "utf8"));
  await p.screenshot({ path: path.join(out, "not-a-schedule.jpg"), type: "jpeg", quality: 80 });
  await b.close();
})();
