# 本地状态测试与浏览器验收

纯逻辑测试使用 Node.js 24 内置的 `node:test` 与 TypeScript 类型擦除，不新增测试框架。
`scripts/run-tests.mjs` 为测试进程解析项目的 `@/` 别名。

```powershell
npm test
npm test -- tests/field-provenance.test.ts
npm run typecheck
git diff --check
```

测试涵盖交易隔离、材料依据与确认、摘要输入和过期请求；实际通过数量以命令输出为准。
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
