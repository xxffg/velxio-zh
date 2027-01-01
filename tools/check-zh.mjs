#!/usr/bin/env node
/**
 * check-zh.mjs — 汉化质量门禁。
 *
 * 检查项：
 *   C1 覆盖率：en 有的键，zh 必须有（--strict 时缺一个就失败）
 *   C2 占位符：{{name}} 的数量与名字必须一致
 *   C3 语言：默认语言必须是 zh-cn（--require-default）
 *   C4 残留英文：en 与 zh 完全相同、且像英文句子的条目（警告，--strict-identical 时失败）
 *   C5 空译文：zh 值为空（失败）
 *
 * 用法：
 *   node tools/check-zh.mjs [--root .] [--strict] [--require-default] [--json out.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const getArg = (n, d) => {
  const i = argv.indexOf(n);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d;
};
const ROOT = path.resolve(getArg('--root', path.resolve(here, '..')));
const STRICT = argv.includes('--strict');
const REQUIRE_DEFAULT = argv.includes('--require-default');
const STRICT_IDENTICAL = argv.includes('--strict-identical');
const JSON_OUT = getArg('--json', null);

const LOCALES = path.join(ROOT, 'frontend/src/i18n/locales');
// 语言包文件列表从上游 en/ 目录实时发现：上游会增删命名空间
// （2026-12 之后 docs/seo/releases 被合并掉了，只剩 common/common2），
// 写死列表会直接 ENOENT 让发版失败。
function listNamespaces() {
  const dir = path.join(LOCALES, 'en');
  if (!fs.existsSync(dir)) throw new Error(`找不到 ${dir}，先跑 apply-zh.mjs`);
  return fs
    .readdirSync(dir)
    .filter((n) => n.endsWith('.json'))
    .map((n) => n.slice(0, -'.json'.length))
    .sort();
}
const FILES = listNamespaces();

// 品牌、技术词、代码片段：英文原样是正确译法
const KEEP_AS_IS = [
  /^(Velxio|Arduino|ESP32|ESP32-S3|ESP32-C3|ESP32-C6|RP2040|RP2350|ATtiny85|Raspberry Pi|Raspberry Pi Pico|GitHub|Discord|AGPLv3|MIT|SPICE|Monaco|wokwi|avr8js|rp2040js|ngspice-WASM|QEMU|FQBN|GPIO|UART|USART|I2C|SPI|ADC|DAC|PWM|CPU|RAM|DRAM|IRAM|Flash|PSRAM|WiFi|BLE|USB|OTG|TFT|LCD|LED|RGB LED|OLED|NeoPixel|ATmega\w+|RV32IMC.*|Xtensa.*|ARM.*)$/,
  /^[\w.+#/-]+(\(\))?$/,
  /^(Make|Pro|Maker|Free)$/,
];

const norm = (s) => String(s ?? '');

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj || {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}

function placeholders(s) {
  const out = [];
  for (const m of norm(s).matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)) out.push(m[1]);
  return out.sort();
}

function load(file, optional = false) {
  const p = path.join(LOCALES, file);
  if (!fs.existsSync(p)) {
    // 新增命名空间时 zh-cn 可能还没有对应文件，按「整份缺失」报告，不崩
    if (optional) return {};
    throw new Error(`找不到 ${p}，先跑 apply-zh.mjs`);
  }
  return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
}

const report = {
  coverage: [],
  missing: [],
  empty: [],
  placeholder: [],
  english: [],
  defaultLocale: null,
};

let totalEn = 0;
let totalZh = 0;

for (const f of FILES) {
  const en = flatten(load(`en/${f}.json`));
  const zh = flatten(load(`zh-cn/${f}.json`, true));
  const enKeys = Object.keys(en);
  const zhKeys = Object.keys(zh);
  totalEn += enKeys.length;
  let hit = 0;
  for (const k of enKeys) {
    const has = Object.prototype.hasOwnProperty.call(zh, k);
    if (!has) {
      report.missing.push({ file: f, key: k, en: en[k] });
      continue;
    }
    hit++;
    const v = zh[k];
    // 英文原文本来就是空串的键（例如「<code>」前缀占位）不要求译文
    if (norm(v).trim() === '' && norm(en[k]).trim() !== '') report.empty.push({ file: f, key: k });
    const pe = placeholders(en[k]);
    const pz = placeholders(v);
    if (pe.join('|') !== pz.join('|')) {
      report.placeholder.push({ file: f, key: k, en: en[k], zh: v, expect: pe, got: pz });
    }
    if (
      norm(v).trim() === norm(en[k]).trim() &&
      /[A-Za-z]{3}/.test(norm(v)) &&
      !KEEP_AS_IS.some((re) => re.test(norm(v).trim()))
    ) {
      report.english.push({ file: f, key: k, value: v });
    }
  }
  totalZh += zhKeys.length;
  report.coverage.push({ file: f, en: enKeys.length, zh: zhKeys.length, missing: enKeys.length - hit });
}

// 默认语言
const cfgPath = path.join(ROOT, 'frontend/src/i18n/config.ts');
if (fs.existsSync(cfgPath)) {
  const m = fs.readFileSync(cfgPath, 'utf8').match(/DEFAULT_LOCALE:\s*Locale\s*=\s*["']([^"']+)["']/);
  report.defaultLocale = m ? m[1] : null;
}

const pct = totalEn ? ((totalZh / totalEn) * 100).toFixed(2) : '0.00';
console.log('== Velxio 中文版 · 汉化门禁 ==');
for (const c of report.coverage) {
  const flag = c.missing > 0 ? '缺 ' + c.missing : 'ok';
  console.log(`  ${c.file.padEnd(9)} en=${String(c.en).padStart(4)} zh=${String(c.zh).padStart(4)}  ${flag}`);
}
console.log(`  合计 en=${totalEn} zh=${totalZh}  覆盖率 ${pct}%`);
console.log(`  默认语言：${report.defaultLocale ?? '未找到'}`);

if (report.missing.length) {
  console.log(`\n[C1] 缺少 ${report.missing.length} 条译文（示例最多 15 条）：`);
  for (const m of report.missing.slice(0, 15)) console.log(`  - ${m.key} = ${JSON.stringify(m.en)}`);
}
if (report.empty.length) {
  console.log(`\n[C5] 空译文 ${report.empty.length} 条：`);
  for (const m of report.empty.slice(0, 10)) console.log(`  - ${m.key}`);
}
if (report.placeholder.length) {
  console.log(`\n[C2] 占位符不一致 ${report.placeholder.length} 条：`);
  for (const m of report.placeholder.slice(0, 10))
    console.log(`  - ${m.key}: 期望 ${m.expect.join(',')} 实际 ${m.got.join(',')}`);
}
if (report.english.length) {
  console.log(`\n[C4] 疑似未译（与英文完全相同）${report.english.length} 条（警告）：`);
  for (const m of report.english.slice(0, 12)) console.log(`  - ${m.key} = ${JSON.stringify(m.value)}`);
}

if (JSON_OUT) fs.writeFileSync(JSON_OUT, JSON.stringify(report, null, 2), 'utf8');

let failed = false;
const fatal = (msg) => {
  console.error('  失败：' + msg);
  failed = true;
};
if (STRICT && report.missing.length) fatal(`缺 ${report.missing.length} 条译文（--strict）`);
if (STRICT_IDENTICAL && report.english.length) fatal(`疑似未译 ${report.english.length} 条（--strict-identical）`);
if (report.empty.length) fatal(`${report.empty.length} 条空译文`);
if (report.placeholder.length) fatal(`${report.placeholder.length} 条占位符不一致`);
if (REQUIRE_DEFAULT && report.defaultLocale !== 'zh-cn') fatal(`默认语言是 ${report.defaultLocale}，应为 zh-cn`);

console.log(failed ? '\n结果：不通过' : '\n结果：通过');
process.exit(failed ? 1 : 0);
