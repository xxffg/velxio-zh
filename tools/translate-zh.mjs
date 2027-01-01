#!/usr/bin/env node
/**
 * translate-zh.mjs — 用 DeepSeek 补译新增文案（可选步骤）。
 *
 * 上游每次发版都可能新增 10~100 条英文文案。这个脚本只翻「en 有、zh 没有」的键，
 * 输出成与 locale-zh-cn.patch.json 同构的补丁；--merge 时直接并进补丁文件，
 * 由工作流提交（[skip ci]），下一轮构建即生效。
 *
 * 环境变量：
 *   DEEPSEEK_API_KEY   必填（GitHub Actions 里用 secrets.DEEPSEEK_API_KEY）
 *   DEEPSEEK_BASE_URL  可选，默认 https://api.deepseek.com
 *   DEEPSEEK_MODEL     可选，默认 deepseek-chat
 *
 * 用法：
 *   node tools/translate-zh.mjs [--root .] [--merge] [--dry-run] [--limit 80]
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
const MERGE = argv.includes('--merge');
const DRY = argv.includes('--dry-run');
const LIMIT = Number(getArg('--limit', '200'));
const OUT = path.resolve(ROOT, getArg('--out', 'zh/locale-zh-cn.auto.json'));

const LOCALES = path.join(ROOT, 'frontend/src/i18n/locales');
// 从上游 en/ 实时发现命名空间，不写死（上游会增删文件）
const FILES = fs
  .readdirSync(path.join(LOCALES, 'en'))
  .filter((n) => n.endsWith('.json'))
  .map((n) => n.slice(0, -'.json'.length))
  .sort();
const GLOSSARY = {
  board: '开发板',
  sketch: '草稿',
  firmware: '固件',
  wire: '导线',
  pin: '引脚',
  component: '元件',
  circuit: '电路',
  canvas: '画布',
  compile: '编译',
  build: '构建',
  run: '运行',
  simulation: '仿真',
  serial: '串口',
  library: '库',
  flash: '烧录',
  'board manager': '开发板管理器',
};

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj || {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}

function unflatten(flat) {
  const out = {};
  for (const [k, v] of Object.entries(flat)) {
    const parts = k.split('.');
    let cur = out;
    for (let i = 0; i < parts.length - 1; i++) {
      cur[parts[i]] = cur[parts[i]] && typeof cur[parts[i]] === 'object' ? cur[parts[i]] : {};
      cur = cur[parts[i]];
    }
    cur[parts[parts.length - 1]] = v;
  }
  return out;
}

function deepMerge(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v)) out[k] = deepMerge(out[k] || {}, v);
    else out[k] = v;
  }
  return out;
}

function placeholders(s) {
  return [...String(s).matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]).sort().join(',');
}

async function callDeepSeek(prompt) {
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) throw new Error('没有 DEEPSEEK_API_KEY');
  const res = await fetch((process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com') + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: process.env.DEEPSEEK_MODEL || 'deepseek-chat',
      temperature: 0,
      max_tokens: 8192,
      response_format: { type: 'json_object' },
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!res.ok) throw new Error(`DeepSeek HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new Error('DeepSeek 返回空内容');
  return content;
}

function buildPrompt(batch) {
  return `你是 Velxio（Arduino/ESP32 在线电路仿真器）的简体中文界面译者。
把下面的 JSON 从英文翻成简体中文。

规则：
1. 只翻译 JSON 的值，键名原样保留；输出同样结构的 JSON，不要代码块，不要解释。
2. 保留 {{name}} 这类占位符，数量与名字必须一致。
3. 保留品牌与技术词：Velxio、Arduino、ESP32、ESP32-S3、ESP32-C3、RP2040、Raspberry Pi、Pico、
   GitHub、Discord、SPICE、QEMU、Monaco、wokwi、avr8js、rp2040js、GPIO、UART、I2C、SPI、ADC、PWM、
   CPU、RAM、Flash、PSRAM、WiFi、BLE、USB、TFT、LCD、LED、SSD1306、NeoPixel。
4. 全角标点（，。：；、（）），中文与英文之间不加空格；句子短，界面标签不超过 12 个汉字。
5. 术语统一：${Object.entries(GLOSSARY).map(([k, v]) => `${k}=${v}`).join('，')}。
6. 代码片段、命令行、文件名、URL 原样保留。

待翻译 JSON：
${JSON.stringify(batch, null, 2)}`;
}

function extractJson(raw) {
  let t = raw.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/m.exec(t);
  if (fence) t = fence[1].trim();
  return JSON.parse(t);
}

async function main() {
  if (process.argv.includes('--self-test')) {
    // 只验证 key 与网络，不读写任何语言包；工作流每个周期跑一次做健康检查
    if (!process.env.DEEPSEEK_API_KEY) {
      console.error('[self-test] 没有 DEEPSEEK_API_KEY');
      process.exit(1);
    }
    const t0 = Date.now();
    const raw = await callDeepSeek('输出 JSON：{"ok":"你好"}');
    console.log(`[self-test] DeepSeek 连通：${String(raw).trim().slice(0, 20)}（${Date.now() - t0} ms）`);
    return;
  }

  const pending = {};
  for (const f of FILES) {
    const en = flatten(JSON.parse(fs.readFileSync(path.join(LOCALES, 'en', `${f}.json`), 'utf8')));
    const zhPath = path.join(LOCALES, 'zh-cn', `${f}.json`);
    const zh = fs.existsSync(zhPath)
      ? flatten(JSON.parse(fs.readFileSync(zhPath, 'utf8')))
      : {};
    const miss = {};
    for (const [k, v] of Object.entries(en)) if (!(k in zh)) miss[k] = v;
    if (Object.keys(miss).length) pending[f] = miss;
  }

  const total = Object.values(pending).reduce((a, b) => a + Object.keys(b).length, 0);
  console.log(`[translate-zh] 待译 ${total} 条`);
  if (!total) return;

  if (!process.env.DEEPSEEK_API_KEY) {
    console.log('[translate-zh] 没有 DEEPSEEK_API_KEY，跳过（保留英文回退）');
    return;
  }

  const patch = { locale: 'zh-cn', defaultLocale: 'zh-cn', files: {} };
  let done = 0;
  for (const [f, miss] of Object.entries(pending)) {
    const keys = Object.keys(miss).slice(0, LIMIT);
    const translated = {};
    for (let i = 0; i < keys.length; i += 30) {
      const chunk = Object.fromEntries(keys.slice(i, i + 30).map((k) => [k, miss[k]]));
      const raw = await callDeepSeek(buildPrompt(chunk));
      const got = extractJson(raw);
      for (const [k, enVal] of Object.entries(chunk)) {
        const zhVal = got[k];
        if (typeof zhVal !== 'string' || !zhVal.trim()) {
          console.warn(`  ! ${k} 未返回译文，保留英文`);
          continue;
        }
        if (placeholders(enVal) !== placeholders(zhVal)) {
          console.warn(`  ! ${k} 占位符不一致，丢弃：${zhVal}`);
          continue;
        }
        translated[k] = zhVal;
        done++;
      }
      console.log(`  ${f}: ${Math.min(i + 30, keys.length)}/${keys.length}`);
    }
    // 补丁的键是文件名（common2.json），不是命名空间（common2）——
    // apply-zh.mjs 直接拿它拼 locales/zh-cn/<file> 的路径。
    if (Object.keys(translated).length) patch.files[`${f}.json`] = unflatten(translated);
  }

  if (!DRY) fs.writeFileSync(OUT, JSON.stringify(patch, null, 2) + '\n', 'utf8');
  console.log(`[translate-zh] 完成 ${done}/${total} 条 -> ${path.relative(ROOT, OUT)}`);

  if (MERGE) {
    const patchFile = path.join(ROOT, 'zh/locale-zh-cn.patch.json');
    const base = JSON.parse(fs.readFileSync(patchFile, 'utf8'));
    for (const [file, body] of Object.entries(patch.files)) {
      base.files[file] = deepMerge(base.files[file] || {}, body);
    }
    if (!DRY) fs.writeFileSync(patchFile, JSON.stringify(base, null, 2) + '\n', 'utf8');
    console.log('[translate-zh] 已合并进 zh/locale-zh-cn.patch.json');
  }
}

main().catch((e) => {
  console.error('[translate-zh] 失败：', e.message);
  process.exit(1);
});
