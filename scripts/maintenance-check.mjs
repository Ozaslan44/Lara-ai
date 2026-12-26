import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const html = readFileSync("index.html", "utf8");
const api = readFileSync("api/chat.js", "utf8");
const health = readFileSync("api/health.js", "utf8");

function fail(message) {
  console.error("✕ " + message);
  process.exitCode = 1;
}
function pass(message) {
  console.log("✓ " + message);
}
function syntaxCheck(label, source) {
  const result = spawnSync(process.execPath, ["--check", "--input-type=module"], {
    input: source,
    encoding: "utf8"
  });
  if (result.status !== 0) fail(label + " sözdizimi hatası:\n" + (result.stderr || result.stdout));
  else pass(label + " sözdizimi");
}

const moduleScript = html.match(/<script type="module">([\s\S]*?)<\/script>/i);
if (!moduleScript) fail("index.html içinde modül script'i bulunamadı.");
else syntaxCheck("Tarayıcı modülü", moduleScript[1]);

syntaxCheck("api/chat.js", api);
syntaxCheck("api/health.js", health);

const ids = [...html.matchAll(/\bid=["']([^"']+)["']/g)].map((match) => match[1]);
const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
if (duplicates.length) fail("Tekrarlanan HTML id değerleri: " + [...new Set(duplicates)].join(", "));
else pass("HTML id değerleri benzersiz");

const knownIds = new Set(ids);
const referencedIds = [...html.matchAll(/\$\(["']([^"']+)["']\)/g)].map((match) => match[1]);
const missingIds = [...new Set(referencedIds.filter((id) => !knownIds.has(id)))];
if (missingIds.length) fail("JavaScript tarafından çağrılan ama HTML'de bulunmayan id'ler: " + missingIds.join(", "));
else pass("JavaScript DOM id referansları");

for (const required of ["maintenanceBtn", "maintenanceModal", "runSelfTest", "checkForUpdates", "LARA_UPDATE_MANIFEST"]) {
  if (!html.includes(required)) fail("Bakım merkezi bileşeni eksik: " + required);
}
if (!health.includes("requiredEnvironment") || !health.includes("VERCEL_GIT_COMMIT_SHA")) {
  fail("Sağlık uç noktası beklenen kontrolleri içermiyor.");
} else pass("Sağlık uç noktası alanları");

if (!api.includes("Authorization:") || !api.includes("/auth/v1/user")) {
  fail("Sohbet API kimlik doğrulama denetimi bulunamadı.");
} else pass("Sohbet API kimlik doğrulama kontrolü");

if (process.exitCode) {
  console.error("\nBakım denetimi başarısız.");
} else {
  console.log("\nLARA bakım denetimi başarılı.");
}
