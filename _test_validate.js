/**
 * _test_validate.js — validation script (delete after use)
 * Run: node _test_validate.js
 */
const fs   = require("fs");
const vm   = require("vm");
const path = require("path");

// ---- Load prompt-layers.js ----
let plSrc = fs.readFileSync(path.join(__dirname, "prompt-layers.js"), "utf8");
// Replace top-level const/let with var so vm.runInThisContext can expose them
plSrc = plSrc.replace(/^const /gm, "var ").replace(/^let /gm, "var ");
vm.runInThisContext(plSrc);

// ---- Basic assertions ----
function assert(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); process.exitCode = 1; }
  else         console.log("PASS:", msg);
}

assert(typeof PROMPT_LAYERS === "object",     "PROMPT_LAYERS is object");
assert(typeof PROMPT_LAYERS.persona === "object", "persona layer exists");
assert(typeof PROMPT_LAYERS.instruction === "object", "instruction layer exists");
assert(typeof PROMPT_LAYERS.chaining === "object", "chaining layer exists");
assert(typeof PROMPT_LAYERS.fewShot === "object", "fewShot layer exists");
assert(typeof PROMPT_LAYERS.guardrail === "object", "guardrail layer exists");

// fmt helper
assert(fmt(50000) === "50.000", "fmt(50000) = '50.000'");

// formula compute
const kas = PROMPT_LAYERS.instruction.formula.compute(500000, 220000, 200000);
assert(kas === 520000, "formula.compute(500000,220000,200000) = 520000, got " + kas);

// selisihLabel — LEBIH
const selLebih = PROMPT_LAYERS.instruction.selisihLabel(520000, 870000);
assert(selLebih.label === "LEBIH", "selisihLabel LEBIH");
assert(selLebih.diff === 350000, "selisihLabel diff = 350000");

// selisihLabel — KURANG
const selKurang = PROMPT_LAYERS.instruction.selisihLabel(520000, 400000);
assert(selKurang.label === "KURANG", "selisihLabel KURANG");
assert(selKurang.diff === -120000, "selisihLabel diff = -120000");

// selisihLabel — PAS
const selPas = PROMPT_LAYERS.instruction.selisihLabel(520000, 520000);
assert(selPas.label === "PAS", "selisihLabel PAS");

// few-shot examples
assert(PROMPT_LAYERS.fewShot.examples.length >= 2, "fewShot has >=2 examples");

// guardrail
assert(PROMPT_LAYERS.guardrail.outOfScopeKeywords.includes("investasi"), "guardrail has 'investasi'");
assert(PROMPT_LAYERS.guardrail.outOfScopeKeywords.includes("pajak"), "guardrail has 'pajak'");
assert(typeof PROMPT_LAYERS.guardrail.disclaimer === "string" && PROMPT_LAYERS.guardrail.disclaimer.length > 10, "disclaimer set");

// ---- Simulate core app.js logic without DOM ----
// Inline key functions to test them in isolation
const RE_NOMINAL = /\b(\d[\d.,]*)\b/;
const RE_SENSITIVE = /\b\d{8,}\b/g;
const KEYWORDS = {
  cashIn:  ["tunai","cash"],
  qrisIn:  ["qris","transfer","tf","gopay","ovo","dana","shopeepay"],
  bon:     ["bon","hutang","utang","piutang","belum bayar","kredit"],
  kulakan: ["kulakan","belanja","beli stok","stok","modal belanja","beli"]
};

function parseNominal(str) {
  if (!str) return NaN;
  const clean = str.replace(/\./g,"").replace(",",".");
  return parseFloat(clean);
}

function sanitizeLine(line) {
  return line.replace(RE_SENSITIVE, "****TERSEMBUNYI****");
}

function detectCategory(line) {
  const lower = line.toLowerCase();
  if (KEYWORDS.bon.some(k => lower.includes(k)))     return "bon";
  if (KEYWORDS.kulakan.some(k => lower.includes(k))) return "kulakan";
  if (KEYWORDS.qrisIn.some(k => lower.includes(k)))  return "qrisIn";
  if (KEYWORDS.cashIn.some(k => lower.includes(k)))  return "cashIn";
  return null;
}

// parseNominal
assert(parseNominal("50000") === 50000,  "parseNominal('50000')");
assert(parseNominal("50.000") === 50000, "parseNominal('50.000')");
assert(isNaN(parseNominal("")),          "parseNominal('') is NaN");

// sanitizeLine
const san = sanitizeLine("transfer dari 085123456789 hari ini");
assert(san.includes("****TERSEMBUNYI****"), "sanitize masks phone number");
assert(!san.includes("085123456789"),       "original phone removed");

// Not sanitize short numbers (normal amounts)
const san2 = sanitizeLine("tunai 50000 beras");
assert(san2 === "tunai 50000 beras", "short nominal not masked");

// detectCategory
assert(detectCategory("tunai 50000 beras") === "cashIn",  "detect cashIn");
assert(detectCategory("qris 75000 sabun")  === "qrisIn",  "detect qrisIn");
assert(detectCategory("bon 40000 Pak Budi belum bayar") === "bon", "detect bon");
assert(detectCategory("kulakan 150000 stok") === "kulakan", "detect kulakan");
assert(detectCategory("bon ambil rokok")   === "bon",     "detect bon (no nominal)");
assert(detectCategory("tiba-tiba saja")    === null,      "unknown category → null");

console.log("\nAll checks complete. Exit code:", process.exitCode || 0);
