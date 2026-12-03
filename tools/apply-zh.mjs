#!/usr/bin/env node
/**
 * apply-zh.mjs — 把中文补丁应用到构建树，并把默认语言切成简体中文。
 *
 * 只改「工作区里的构建副本」，上游源码本身一个字节也不动（补丁是唯一事实来源）。
 * 幂等：重复执行结果相同。
 *
 * 用法：
 *   node tools/apply-zh.mjs [--root .] [--dry-run]
 *
 * 做了三件事：
 *   1. 把 zh/locale-zh-cn.patch.json 深合并进 frontend/src/i18n/locales/zh-cn/*.json
 *   2. frontend/src/i18n/config.ts: DEFAULT_LOCALE = "en" -> "zh-cn"
 *   3. frontend/src/i18n/index.ts: 内联资源键 en -> [DEFAULT_LOCALE]，
 *      使启动时预载的正好是中文包（无需等异步加载）
 *   4. frontend/index.html: <html lang="en"> -> <html lang="zh-CN">
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const getArg = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const ROOT = path.resolve(getArg('--root', process.cwd()));
const DRY = argv.includes('--dry-run');
const PATCH_FILE = path.join(ROOT, 'zh', 'locale-zh-cn.patch.json');

const log = (...a) => console.log('[apply-zh]', ...a);

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

/** 深合并：patch 覆盖 base，对象递归，数组/标量整体替换。 */
function deepMerge(base, patch, stats, trail = '') {
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    const key = trail ? `${trail}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const prev = out[k];
      if (prev && typeof prev === 'object' && !Array.isArray(prev)) {
        out[k] = deepMerge(prev, v, stats, key);
      } else {
        out[k] = deepMerge({}, v, stats, key);
      }
    } else {
      if (!(k in out)) stats.added++;
      else if (JSON.stringify(out[k]) !== JSON.stringify(v)) stats.changed++;
      out[k] = v;
    }
  }
  return out;
}

function applyLocalePatch(patch) {
  const targetDir = path.join(ROOT, 'frontend/src/i18n/locales', patch.locale);
  const stats = { files: 0, added: 0, changed: 0 };
  for (const [file, body] of Object.entries(patch.files || {})) {
    const target = path.join(targetDir, file);
    const base = fs.existsSync(target) ? readJson(target) : {};
    const merged = deepMerge(base, body, stats);
    stats.files++;
    const text = JSON.stringify(merged, null, 2) + '\n';
    if (!DRY) fs.writeFileSync(target, text, 'utf8');
    log(`locale/${patch.locale}/${file}: 合并 ${Object.keys(body).length} 个顶层键`);
  }
  log(`译文单元：新增 ${stats.added}，修正 ${stats.changed}，覆盖 ${stats.files} 个文件`);
  return stats;
}

function patchFile(relPath, replacer) {
  const file = path.join(ROOT, relPath);
  if (!fs.existsSync(file)) throw new Error(`找不到文件：${relPath}`);
  const before = fs.readFileSync(file, 'utf8');
  const after = replacer(before);
  if (after === before) {
    log(`${relPath}: 已是目标状态，跳过`);
    return false;
  }
  if (!DRY) fs.writeFileSync(file, after, 'utf8');
  log(`${relPath}: 已更新`);
  return true;
}

function main() {
  if (!fs.existsSync(PATCH_FILE)) throw new Error(`找不到补丁：${PATCH_FILE}`);
  const patch = readJson(PATCH_FILE);
  const locale = patch.locale || 'zh-cn';
  const def = patch.defaultLocale || locale;
  log(`仓库根目录：${ROOT}`);
  log(`目标语言：${locale}，默认语言：${def}`);

  applyLocalePatch(patch);

  patchFile('frontend/src/i18n/config.ts', (s) =>
    s.replace(
      /export const DEFAULT_LOCALE:\s*Locale\s*=\s*["'][a-z-]+["'];?/,
      `export const DEFAULT_LOCALE: Locale = "${def}";`,
    ),
  );

  patchFile('frontend/src/i18n/index.ts', (s) => {
    // 1) 启动时内联的资源包换成中文包（只改 import 路径，不动结构）
    let out = s.replaceAll('./locales/en/', `./locales/${locale}/`);
    // 2) 资源键用 DEFAULT_LOCALE，保证 i18next init 的 lng 与资源键一致
    out = out.replace(/resources:\s*\{\s*\r?\n\s*en:\s*\{/, `resources: {\n      [DEFAULT_LOCALE]: {`);
    return out;
  });

  patchFile('frontend/index.html', (s) => {
    let out = s.replace(/<html\s+lang="[^"]*"/, `<html lang="${locale === 'zh-cn' ? 'zh-CN' : locale}"`);
    // 桌面窗口标题 / 分享卡片用中文；运行时组件仍会按语言覆盖
    out = out.replace(/<title>[\s\S]*?<\/title>/, '<title>Velxio 中文版 — Arduino 电路仿真器</title>');
    out = out.replace(
      /(<meta\s+name="description"\s+content=")[^"]*(")/,
      '$1Velxio 中文版：在浏览器里编写、编译并仿真 Arduino、ESP32 与树莓派的电路，无需硬件。$2',
    );
    return out;
  });

  if (DRY) log('dry-run：未写入任何文件');
  log('完成');
}

try {
  main();
} catch (e) {
  console.error('[apply-zh] 失败：', e.message);
  process.exit(1);
}
