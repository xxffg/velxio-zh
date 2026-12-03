# Velxio 中文版（Windows）

[Velxio](https://github.com/davidmonterocrespo24/velxio) 是一个开源的 Arduino / ESP32 / 树莓派在线电路仿真器：
左边写代码，右边在画布上连电路，按下运行就能看到 LED 闪烁、串口输出、示波器波形。

本仓库是它的**非官方简体中文 Windows 版**：把上游的 Web 应用打包成一个双击即装的 `.exe`，
界面默认简体中文，并由 GitHub Actions **每 15 天**检查一次上游，只有上游真的更新了才重新构建、发布。

- 仓库：<https://github.com/xxffg/velxio-zh>
- 发布页：<https://github.com/xxffg/velxio-zh/releases>
- Docker 中文镜像（ESP32 可用）：`ghcr.io/xxffg/velxio-zh:latest`

> 上游是 AGPLv3 + 商业双许可。本仓库只是按 AGPLv3 分发修改后的构建，不提供任何商业授权；
> 需要闭源商用请找上游购买商业许可。

![中文界面](zh/ui-zh.png)

_本地构建实拍：菜单、新建项目、工具栏、串口/示波器面板都是中文。_

---

## 下载与使用

到本仓库的 [Releases](https://github.com/xxffg/velxio-zh/releases) 下载最新的：

```
Velxio-<版本>-zh-Windows-x64-Setup.exe
```

双击安装（每个用户安装，不需要管理员权限），装完从桌面或开始菜单启动「Velxio 中文版」。
第一次启动会把随包的 Arduino 内核复制到 `%APPDATA%\velxio-zh`（约 10 秒），之后每次启动 3~5 秒。

- **界面语言**：默认简体中文。右上角语言菜单可以在 9 种语言之间切换（英语、日语、德语……）。
- **项目文件**：`.vlx` 格式，用「保存 / 打开」导出导入，不依赖服务器。
- **用户数据**：`%APPDATA%\velxio-zh\`（Arduino 内核、库、日志、项目）。
- **日志**：`%APPDATA%\velxio-zh\logs\backend.log`，菜单「帮助 → 打开日志目录」。

### 能跑什么

| 板型 | 状态 | 说明 |
| --- | --- | --- |
| Arduino Uno / Nano / Mega 2560 | ✅ 开箱即用 | 内置 `arduino:avr` 内核，离线编译 |
| ATtiny85 | ✅ 开箱即用 | 需要 ATTinyCore，首次编译时自动安装（联网） |
| Raspberry Pi Pico / Pico W | ⚠️ 首次需联网 | RP2040 工具链约 300 MB，没有随包；第一次编译时自动下载 |
| ESP32 / ESP32-S3 / ESP32-C3 | ❌ 不支持 | 上游的 ESP32 仿真依赖授权版 QEMU `.so`（Linux 库），Windows 版拿不到 |
| STM32 / 树莓派 Linux | ❌ 不支持 | 同上，属于上游付费运行时 |

**为什么 ESP32 不行**：上游把 ESP32 的 QEMU 运行时放在 velxio.dev 的授权接口后面，
只提供 Linux 的 `libqemu-xtensa.so` / `libqemu-riscv32.so`。Windows 版不包含这些文件，
也不会绕过授权。

### 想要 ESP32？装 Docker 版（中文界面，同样自动构建）

同一个仓库还有一条 `zh-docker` 流水线，产出中文界面的 Linux 镜像，里面是**完整的上游运行时**
（ESP32 的 QEMU + ESP-IDF、arduino-cli、STM32 编译链）。Windows 上用 Docker Desktop/WSL2 跑：

1. 装 [Docker Desktop](https://www.docker.com/products/docker-desktop/)（WSL2 后端）。
2. 双击 `tools\win\start-docker.cmd`。
3. 脚本会拉 `ghcr.io/xxffg/velxio-zh:latest`、起容器、等就绪、打开 <http://localhost:3080>。

首次启动容器要装 Arduino 内核，可能要几分钟；数据、内核、ccache 都在命名卷里，之后重启很快。
停止：`tools\win\start-docker.cmd -Stop`。

- 这个镜像基于上游官方镜像换中文前端，**ESP32 可用**；STM32/树莓派 Linux 仍然受上游授权限制（镜像里没有 `libqemu-arm`）。
- 想版本完全对齐（而不是“官方最新镜像 + 我们的前端”），给仓库加一个 `VELXIO_LICENSE_KEY` secret
  （[免费 personal key](https://velxio.dev/license/signup)），流水线会自动改成从源码全量构建。

---

## 这个仓库怎么工作

仓库默认分支 `zh` 的内容 = **上游源码原样** + 本仓库自己的三样东西：

```
zh/                      汉化资产（唯一事实来源）
├── locale-zh-cn.patch.json   中文补丁：缺的键、译错的键
├── state.json                上次成功构建的 Windows 包对应的上游 sha
├── docker-state.json         上次成功构建的 Docker 镜像对应的上游 sha
├── ui-zh.png                 中文界面截图
└── 维护手册.md
tools/                   构建与汉化工具
├── apply-zh.mjs             应用补丁 + 把默认语言切成 zh-cn
├── check-zh.mjs             汉化门禁（覆盖率 / 占位符 / 默认语言）
├── translate-zh.mjs         用 DeepSeek 补译上游新增文案（可选）
├── docker/Dockerfile.zh     中文前端 + 官方镜像（ESP32 可用）
└── win/                     Windows 打包（Electron + Python + arduino-cli）
    ├── start-docker.cmd     双击启动 Docker 中文版
    └── ...
.github/workflows/
├── zh-windows-release.yml   每 15 天：Windows 安装包
└── zh-docker.yml            每 15 天：中文 Docker 镜像（ESP32）
README-zh.md             本文件
```

上游文件**一个字节都不改**，所以 `git merge upstream/master` 永远不会因为汉化而冲突；
补丁只在构建时应用到工作区。

### 流水线（每 15 天）

```
cron 0 2 1,16 * *   （UTC，= 北京 10:00，1 日和 16 日）
        │
        ▼
check ── 上游 master 的 sha 和 zh/state.json 一样？── 一样 ──▶ 直接结束（不构建）
        │ 不一样
        ▼
sync ─── 合并上游 + 补译新文案 + 门禁 + 提交
        │
        ▼
build ── Windows runner：
         前端 npm run build:docker
         + Python 3.12 嵌入式 + FastAPI 依赖
         + arduino-cli + arduino:avr 内核
         + Electron 壳（本地起服务、开窗口）
         → Velxio-<版本>-zh-Windows-x64.exe
         → 自检：Python 服务跑通、首页有中文、exe 能启动
        │
        ▼
release ─ 发布 Release（exe + SHA256 + 中文说明），成功后写回 zh/state.json
```

只有 `release` 成功才会写 `state.json`，所以构建失败不会「假装更新过了」。

### 汉化怎么做的

上游自带 9 种语言的 i18n（`frontend/src/i18n/locales/`），简体中文包本来就有，但：
- 比英文少 80 条（新功能文案没人译）
- 有 20 多条键的值还是英文（`Switch to light theme`、`Appearance` 之类）

所以汉化分三层：

1. **补丁**：`zh/locale-zh-cn.patch.json` 深合并进 `zh-cn` 语言包，补齐并修正。
2. **默认语言**：构建时把 `DEFAULT_LOCALE` 从 `en` 改成 `zh-cn`，并把启动时内联的资源包换成中文包。
3. **增量补译**：上游以后新增的英文键，`translate-zh.mjs` 调 DeepSeek 翻译，
   带着术语表和占位符校验写回补丁；没有配置密钥时跳过，界面回退英文，不影响发布。

门禁 `check-zh.mjs` 会拦下：空译文、`{{占位符}}` 对不上、默认语言不是中文；
覆盖率不足只警告，发布说明里会写明「缺 N 条」。

---

## 部署到自己的 GitHub（首次）

前提：一个 GitHub 账号，仓库有 Actions 权限。

1. **Fork 上游**：打开 <https://github.com/davidmonterocrespo24/velxio>，点 Fork。
   想用组织或别的名字，就新建空仓库再把上游 push 进去。
2. **检出并建分支**：

   ```bash
   git clone https://github.com/<你的账号>/velxio.git velxio-zh
   cd velxio-zh
   git checkout -b zh
   ```

3. **把本目录的 `zh/`、`tools/`、`.github/`、`README-zh.md` 拷进去**，提交并推送：

   ```bash
   git add zh tools .github README-zh.md
   git commit -m "feat(zh): 中文版构建流水线"
   git push -u origin zh
   ```

4. **把默认分支改成 `zh`**：仓库 Settings → Branches → Default branch → `zh`。
   GitHub 的 `schedule` 只在默认分支上运行，这一步不能省。
5. **（可选）配置翻译密钥**：Settings → Secrets and variables → Actions → New repository secret，
   名字 `DEEPSEEK_API_KEY`，值是你的 DeepSeek API key。不配也能构建，只是新增文案会回退英文。
6. **停用上游自带的工作流**：Actions 页面里上游还有 12 个（CLAU、Docker 发布、Discord 通知、
   前后端测试等），它们在本仓库没有意义，会白跑或报错。逐个点 Disable，或者：

   ```bash
   for id in $(curl -s -H "Authorization: token $GITHUB_TOKEN" \
       https://api.github.com/repos/<你>/velxio-zh/actions/workflows \
       | jq -r '.workflows[] | select(.path|test("zh-")|not) | .id'); do
     curl -s -X PUT -H "Authorization: token $GITHUB_TOKEN" \
       "https://api.github.com/repos/<你>/velxio-zh/actions/workflows/$id/disable"
   done
   ```
7. **手动跑一次**：Actions → `zh-windows-release` → Run workflow → 勾上 `force` → Run。
   第一次会完整构建一次（约 12 分钟），成功后产生第一个 Release。
   Docker 镜像同理，跑 `zh-docker`（约 15 分钟，需要 `packages: write` 权限）。

### 关于 Actions 额度

- 公开仓库：GitHub 免费提供标准 runner，不消耗私有额度。
- 私有仓库：Windows runner 按 2 倍分钟计费，一次构建约 30 分钟 ≈ 60 分钟额度；
  每 15 天一次，一个月约 120 分钟。上游没更新时 `check` 只跑 1 分钟。

> GitHub 会在仓库 60 天没有任何提交时暂停定时工作流，届时到 Actions 页面点一下 Enable 即可。
> `release` 成功后会自动提交 `state.json`，所以正常发版不会触发这条规则。

---

## 常见问题

**Q：为什么不用上游的 Tauri 桌面版？**
A：上游桌面壳（含授权、QEMU 解包）不开源，只随 Pro 订阅分发。本仓库按上游文档的建议，
自己写了一个最小的 Electron 壳：本地起 Python 服务 → 开窗口，其余全部复用上游 OSS 代码。

**Q：Windows 提示「未知发布者 / SmartScreen 已阻止」怎么办？**
A：安装包没有代码签名证书（一张证书一年几百美元，非官方项目不划算）。点「更多信息 → 仍要运行」即可。
介意的话可以自己下载源码，用 `tools/win` 里的配置本地构建。

**Q：构建失败了怎么办？**
A：看 Actions 日志里第一个红叉。常见原因：上游改了 `frontend/package.json` 的脚本名、
Python 依赖在 Windows 上装不上、Electron 版本不兼容。`zh/维护手册.md` 有逐项排查步骤。

**Q：能出绿色版（免安装）吗？**
A：可以。把 `tools/win/electron-builder.yml` 的 `win.target` 改成 `portable`，
产物就是单个 exe；代价是每次启动都要先解压 300 MB，第一次打开约 20 秒。

**Q：能加 macOS / Linux 版吗？**
A：能，但 Electron 的构建要在对应系统上跑。加两个 job，`runs-on` 换成 `macos-latest` / `ubuntu-latest` 即可。

**Q：ESP32 真的没办法吗？**
A：除非拿到上游的授权 QEMU Windows 版（目前没有），或者自己按 `docs/BUILD-QEMU.md` 从源码交叉编译
`libqemu-xtensa` 的 Windows DLL —— 后者工作量大且未经验证，本仓库不做。

---

## 许可与署名

- 上游：Velxio，作者 David Montero Crespo，AGPLv3（另有商业许可）。
- 本仓库：同样以 AGPLv3 分发；`zh/` 与 `tools/` 的改动同样按 AGPLv3 提供。
- 保留上游 `LICENSE`、`README.md` 与作者署名；本仓库不删除、不替换它们。
- 本构建**不是**官方版本，问题请提到本仓库，不要打扰上游。


