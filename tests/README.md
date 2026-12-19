# 本地状态测试与浏览器验收

纯逻辑测试使用 Node.js 24 内置的 `node:test` 与 TypeScript 类型擦除，不新增测试框架。
`scripts/run-tests.mjs` 为测试进程解析项目的 `@/` 别名。

```powershell
npm test
npm test -- tests/field-provenance.test.ts
npm run typecheck
git diff --check
```

测试涵盖交易隔离、材料依据与确认、实付核对、事实单取值、摘要输入和过期请求。实际通过数量以命令输出为准。
这些测试不读取配置、不启动服务、不调用外部模型。

浏览器验收单独执行，复用已安装的 Playwright 或 playwright-core 与 Chromium：

```powershell
npm run dev -- --hostname 127.0.0.1 --port 3100
node tests/browser-acceptance.mjs
node tests/browser-acceptance.mjs --targeted
```

可用环境变量 `PZ_BROWSER_BASE_URL` 指定已启动的本机地址；
`PZ_PLAYWRIGHT_MODULE` 指定 Playwright 模块文件或包目录，
`PZ_CHROMIUM_EXECUTABLE` 指定浏览器可执行文件。
脚本不安装依赖或自行启动服务。所有摘要请求都由脚本模拟，所有非本机网络请求被阻断。
测试文件与图片均为合成数据，文件选择通过 Playwright 设置文件输入；
这覆盖浏览器真实文件预览流程，但不代表人工操作过系统原生文件选择窗口。

截图与机器可读结果保存到 `tests/artifacts/`，供实施报告引用。
默认执行任务单五项主要验收，结果为 `browser-acceptance.json`；
`--targeted` 单独检查未保存草稿的保留/清空及移除凭证后的失效，
结果为 `browser-targeted.json`，不覆盖主要验收证据。
后续轮次应显式设置 `PZ_BROWSER_ARTIFACT_DIR` 到独立子目录，保留以前的证据。

第三轮回归示例（先启动本机服务）：

```powershell
$env:PZ_BROWSER_BASE_URL='http://127.0.0.1:3103'
$env:PZ_BROWSER_ARTIFACT_DIR="$PWD/tests/artifacts/round3/round2-regression"
node tests/browser-acceptance.mjs
node tests/browser-acceptance.mjs --targeted
$env:PZ_BROWSER_ARTIFACT_DIR="$PWD/tests/artifacts/round3"
node tests/browser-round3.mjs --phase1
node tests/browser-round3.mjs --multi
node tests/browser-round3.mjs --multi-manual
node tests/browser-round3.mjs --multi-identity
```

`browser-round3.mjs --phase1-before` 专门记录修复前观察，结论固定标为基线而非通过；
`--phase1` 断言编辑保护、来源类别贯通、损坏文件保留旧状态和异步解码隔离。
浏览器截获的请求体会实际通过服务端纯校验与提示构造，不执行网络模型调用。

`--multi` 验证组 5 的材料归属、分项、实付冲突、原文定位、搁置、选择、
撤回和唯一金额请求，同时覆盖独立数字、同值换依据/版本、币种/编号缺口、
迟到摘要、人工补充与同一材料多身份的显式解除。
`--multi-manual` 和 `--multi-identity` 单独复现后两条路径，分别写入
`multi-manual.json`、`multi-identity.json`，不覆盖完整 B 的 `multi.json`。

人工金额候选的选区测试用浏览器 DOM `setSelectionRange` 指定原文中第二次出现的位置，
再触发 `mouseup`，随后断言实际 `selectionStart/selectionEnd`、界面选区说明和候选高亮范围一致。
这验证实际页面读取、保存和定位范围的行为，不表示人工拖动鼠标或键盘选区已验收；
文件选择同样由自动化设置合成文件。错误尝试的独立证据按原状态保留，不写成产品通过结论。
通过结论只适用于实际执行的浏览器、窗口尺寸和路径，不代表未运行的跨浏览器或真实模型验收。

## 第四轮 · 事实单导出

在项目根目录执行 `npm test -- tests/fact-sheet.test.ts` 可单独检查导出字段。浏览器测试需要上述 Playwright 和 Chromium 环境。在一个终端执行 `npm run build`，成功后执行 `npm start -- --hostname 127.0.0.1 --port 3104`。应用启动后在第二个终端执行以下命令。

```powershell
$env:PZ_BROWSER_BASE_URL='http://127.0.0.1:3104'
$env:PZ_BROWSER_ARTIFACT_DIR="$PWD/tests/artifacts/round4/recheck/export"
node tests/browser-round4.mjs
$env:PZ_BROWSER_ARTIFACT_DIR="$PWD/tests/artifacts/round4/recheck/old-main"
node tests/browser-acceptance.mjs
$env:PZ_BROWSER_ARTIFACT_DIR="$PWD/tests/artifacts/round4/recheck/old-targeted"
node tests/browser-acceptance.mjs --targeted
$env:PZ_BROWSER_ARTIFACT_DIR="$PWD/tests/artifacts/round4/recheck/multi"
node tests/browser-round3.mjs --multi
$env:PZ_BROWSER_ARTIFACT_DIR="$PWD/tests/artifacts/round4/recheck/phase1"
node tests/browser-round3.mjs --phase1
```

第四轮脚本使用合成数据，拦截外部请求和本机 API 请求。如有这两类请求，测试会失败。八组流程覆盖空白与示例、换证和字段编辑、冲突到撤回、窄屏与本人回忆、切换订单和编辑材料、保存旧商品草稿后换单、仅回忆保存及结果页之外的快捷键打印范围。冲突流程包含先确认 289，再改选 299 或只改理由，未经确认时预览和导出均禁用，恢复后重新可用。脚本会实际下载 TXT，比较预览、文件和打印视图中的文字与数字，另检查金额、来源和禁止带出的内容。

输出目录包含 `browser-round4.json`、各次下载的 TXT，以及 `deferred`、`selected`、`mobile` 三个场景的截图和 A4 PDF。再次运行时更换输出目录即可保留上一轮记录。脚本会记录 `window.print()` 调用，用 Chromium 打印样式和 PDF 渲染检查单据，未操作系统打印对话框或实体打印机。

2026 年 12 月 15 日接手后的实测：82 项逻辑测试通过，类型检查和重新生产构建成功。第四轮八组浏览器测试通过，共核对 18 次实际 TXT 下载及对应打印内容。三份新 A4 PDF 共三页，经 PyMuPDF 提取文字、渲染并逐页检查。原有 `browser-acceptance.mjs` 主 5 组与补充 1 组、`browser-round3.mjs --multi` 9 项和 `--phase1` 9 项回归通过。新记录在 `tests/artifacts/round4/takeover-20261215/`，旧 `round4/final` 没有覆盖。`browser-round3.mjs` 允许在 round3/round4 的独立子目录输出。

接手基线五组及 16 次下载先复跑通过；独立新增的打印范围检查在修复前失败，详情保留于 `review-before-fix/browser-round4.json`。CSS 修复后完整八组通过。以上均为项目内自动测试与视觉检查，没有操作系统打印对话框、实体打印机或其他浏览器验收。

2026 年 12 月 16 日交付复测保持相同实现：82 项逻辑测试、类型检查、生产构建及第四轮八组流程、18 次下载通过，记录在 `tests/artifacts/round4/closeout-20261216/`。另由项目工作区用 Chromium 自动执行独立出题的三道题，只读题面。原题商家依据步骤因仅有文本而不可用，保留原始观察；追加本地合成图片的补测另存 10 份 TXT，覆盖商家确认、编辑取消、撤回文本归属、同额换单、搁置与换版。补测条件和原题结果分别记录，不把原题标为全通过；内部题面与整批产物不随源码发布。


## 第五轮 · 三条最短路径与退款核对

无密钥启动生产构建后，执行 `node tests/browser-round5.mjs`。用 `PZ_BROWSER_BASE_URL` 指向本机服务、`PZ_BROWSER_ARTIFACT_DIR` 指向新的独立目录；Playwright模块和Chromium可按上文配置。默认服务端口3105。脚本只用合成文本和生成截图，实际保存TXT并读回，比较预览和打印文字；另有A4 PDF及窄屏截图。

覆盖：口述与物流/退款建议、截图就地确认、文字非金额原句、未保存草稿的取消恢复、多份缺号显式单份整理、跨单隔离、单一实付空理由确认、冲突搁置、退款否定/失败/待入账、分行银行摘要、相邻字段截断并保留商品规格、跨输入方式定位原文、事实单与AI共用编辑阻塞。AI测试会在浏览器截获明确授权的本机摘要请求，用实际服务端纯校验和提示构造核对字段；不调用真实模型。

原有浏览器回归保留原断言意图，通过真实点击打开“更多处理”、可选结果区和材料高级操作。第五轮统一阻塞要求编辑或检查文件时过期旧摘要；因此即使未改变字段值、或无效替换保留字段确认，也需重新核对生成摘要，不自动复活旧响应。历史失败证据保留，不改写成通过。

2026-12-19 实现前基线20e1bd5。独立题面与补题在实现稳定后执行，只读题面；原题受阻检查点照实记录，退款语义修正前后记录分开。它们是项目工作区自动化观察，不代表真人首次使用或外部模型验收，内部题面和整批产物不公开。公开重跑材料见[三条路径指南](../docs/第五轮复现指南.md)。
