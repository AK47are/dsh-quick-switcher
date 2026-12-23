---
name: release-quick-switcher
description: "在本仓库准备、审查或执行发版时使用，包括发版前检查、根据改动建议版本号、准备 Release Notes、发布 npm 正式版、更新市场索引、创建 GitHub Release 与发布后核验。只覆盖 dsh-quick-switcher 的 npm 正式版路线。"
---
本 skill 规定 `dsh-quick-switcher` 从发版决策到发布后核验的操作顺序、证据标准和人工确认点。它面向仓库维护者与协助发版的代理，默认在仓库根目录执行，示例命令使用 PowerShell。下文用 `<version>` 表示不带 `v` 的版本号，用 `v<version>` 表示对应标签。

## 适用边界

本仓库只从 npm 正式版发布，再更新市场索引，最后创建以 `v` 开头的标签与 GitHub Release。当前分发决定见 [ADR 0044](../../docs/adr/0044%20恢复%20npm%20源分发.md) 与 [ADR 0027](../../docs/adr/0027%20发布到%20npm%20与市场索引.md)，实际执行前以仓库中的最新决定为准。

1. 覆盖主版本、次版本与补丁版本，只发布 npm `latest` 正式版与 GitHub 正式 Release
2. 不覆盖 npm 预发行、其它 dist-tag、GitHub prerelease、从旧标签维护热修复分支或自动 backport
3. 发版任务只准备版本号、Release Notes、市场索引与获准更新的 GitHub 展示字段，不夹带业务代码、行为文档或发布脚本的缺陷修复
4. 发现阻断项就记录证据并停下，修复另起任务；修好后再从事实基线与验证闸门重新开始
5. 本机若保留被 Git 忽略的 `.agents/publish-runbook.md`，它只是 1.8.0 的历史操作单，其中写死的版本、检查值与步骤不得照抄执行；旧发布笔记也只是结构样例

## 事实基线

开始准备前先从仓库、GitHub 与 npm 读取现状，不改文件、不切分支、不清理工作树。发版事实必须以本次调用时的输出为准，不能沿用本 skill 里的示例数字或历史结论。

```powershell
git status --short --branch
git remote -v
git log --oneline --decorate -15
git tag --sort=-v:refname
git ls-remote origin refs/heads/main "refs/tags/v*"
npm view dsh-quick-switcher version dist-tags --json
gh release list --repo AK47are/dsh-quick-switcher --limit 10
gh api repos/AK47are/dsh-quick-switcher --jq "{description,homepage,topics,default_branch,license:.license.spdx_id}"
```

确认以下基线，任何一项不符都先停下来说明：

1. 当前分支是主线，受跟踪工作树完全干净，`git status --porcelain` 无输出；被忽略的构建产物与本机笔记不算改动
2. 本地与远端没有意外分叉，本地领先的提交正是候选范围；远端已有比本地更新的正式标签或 Release 时不得继续
3. 最近正式标签、npm `latest`、GitHub 最新正式 Release 与市场索引最新条目指向同一个已发布版本；若不等在开始前作为既有不一致报告
4. 读取 [package.json](../../../package.json)、[package-lock.json](../../../package-lock.json)、[market/index.json](../../../market/index.json)、[README.md](../../../README.md)、[README.en.md](../../../README.en.md) 与 [CONTEXT.md](../../CONTEXT.md)，确认当前声明、最低运行环境与分发路线
5. 读取与本次改动直接相关的 ADR、使用指南和扩展指南；候选范围用 `git log --oneline <上一个正式标签>..HEAD` 与 `git diff --stat <上一个正式标签>..HEAD` 列出

## 发版前审查

审查覆盖上一个正式标签之后的全部候选提交及其对外影响。用户采用严格闸门，任何已证实的对外不一致都阻断，即使只是过期的版本数字、旧截图或一个未同步的描述；纯措辞偏好与可维护性建议另列，不混作事实错误。

1. 逐个提交阅读改动及测试，按用户可见行为、升级兼容、数据迁移、界面生命周期、权限边界和内部 DSH 接口依赖评估回归
2. 对照实现核验中文与英文 [使用指南](../../docs/使用指南.md)、[使用指南英文版](../../docs/使用指南.en.md)、扩展指南、[词表](../../CONTEXT.md)、相关 ADR、语言包与包描述；当前对外说明必须一致，历史 ADR 只记录当时决定，被后续 ADR 取代不算过期
3. 对本次新增或改名功能，检查 README 的中英文功能表、安装与升级说明、限制、隐私与界面截图；GitHub 实际展示的 README、About、社交预览与当前正式版本或即将发布版本不得矛盾
4. 核对版本安装要求：`engines.node`、`engines.dsh`、README、Release Notes 与 CI 必须一致；旧版 DSH 的降级行为若被宣称支持，必须有实现或明确验证边界
5. 区分自动化测试与真实集成验证。桩测试通过只证明测试覆盖的契约；依赖真实 DSH 内部服务、宿主路由或浏览器焦点行为的改动，若未在对应 DSH 版本实际验证，要在结论中列为未验证，不能写成已证实可用

### GitHub 展示面

GitHub 展示面由默认分支实际内容决定，不由本地工作树决定。发版前用只读 API 与页面核对 About 的简介、topics、主页链接、许可证、默认分支 README 的 blob、最新 Release 与语言切换；仓库页面的 `og:description` 与 `og:image` 也要查，定制社交预览当前对应 [social-preview.png](../../docs/assets/social-preview.png)。GitHub 的 REST 仓库对象不提供是否上传过定制预览的可靠值，必须看实际页面元数据与图片内容。

1. 简介要准确概括当前或下一版已发布内容，不在默认分支仍展示旧版时提前写入未发布声明
2. topics 与包关键词语义一致，没有失效或误指其它产品的词；主页链接缺失不自动算错误，但若补链接，目标必须真实可访问
3. README 的默认分支 blob 与远端实际返回一致；发版前本地领先是正常状态，发布完成后的公开面必须更新到新版本
4. 社交预览或正文截图若仍展示已改名的界面、旧标签或已删除行为，就是对外不一致；预览图不能用 README 已更新来代替重新上传
5. GitHub About 的文字更新放在 npm 发布成功且对应提交已推送之后，并单独等待确认；社交预览的上传若只能由维护者在网页完成，提供需替换的素材与位置，确认上传生效后再放行

### 发布工具检查

市场生成器是本仓库最容易出现静默漂移的发布工具，现行脚本只发布 npm，并拒绝覆盖索引中已有版本。[scripts/market-index.js](../../../scripts/market-index.js) 用模板重建当前插件条目并写回索引，校验模式会检查当前版本的 npm 记录、发布时间顺序、旧 git pin 可达性与插件描述是否与模板一致。

1. 生成器默认且只支持 npm source，不再生成 git pin；旧版本已有的 git 条目只作为历史保留，不转换也不删除
2. 模板的中英文描述已覆盖插件子页与 `??` 跨工作区侧问记录，并随当前对外功能维护；发布前仍要核对上一版之后新增的能力是否同步进模板
3. 生成时必须提供 npm 的实际发布时间，时间不得取本机时钟、提交时间或旧版本时间戳
4. 生成器拒绝覆盖索引中已有版本的条目；遇到该错误时不要改旧条目、手改生成结果或绕过校验，停下报告并按版本规则处理
5. 若未来再次出现来源退回 git pin、描述模板丢失能力或其它生成结果漂移，立即停下并另起修复任务，修复后确认默认行为与模板不会让旧条目回归
6. 检查 npm 元数据的实际可读性；[package.json](../../../package.json) 的长描述在 npm registry 可能被截断，新增能力应放在摘要前部或压缩到可读长度，缩进等格式问题与事实不一致分开记录

## 版本与发布材料

先审查候选改动再建议版本。目标版本由代理依据语义化版本规则提出理由，维护者确认后才可修改版本文件。

1. 只有修复、文档或发布工具更新，且没有新增对外能力时建议补丁版本
2. 新增用户可见模式、能力或向后兼容的接口时建议次版本；提交标题里的 `feat` 只是线索，要看实际行为
3. 破坏已有接口、存储格式、配置路径或提高最低运行环境且无法兼容时建议主版本
4. 以已发布最高正式版本为基线，建议版本必须严格高于它；存在不确定的兼容影响时先说明并询问，不猜

版本确认后执行以下步骤准备本地材料，此时仍不提交、不发布：

1. 用 `npm version <version> --no-git-tag-version` 更新 [package.json](../../../package.json) 与 [package-lock.json](../../../package-lock.json)，不创建标签
2. 检查三处版本值都是目标版本且差异只包含预期版本字段
3. 新建被 Git 忽略的 `.agents/release-notes-<version>.md`，不强制加入版本库
4. 发布笔记以中文为主并在末尾附英文摘要；开头概述本版主题，再按适用情况写新增与改进、修复、升级须知、安装与升级、文档
5. 每条说明必须对应用户可见事实或实际兼容边界，包括计费、并发、最低 DSH 版本、数据保留与需要重新绑定或迁移的事项，不堆提交标题

验证三处版本：

```powershell
node -e "const p=require('./package.json'),l=require('./package-lock.json'); console.log(p.version,l.version,l.packages[''].version)"
```

## 验证闸门

在干净检出上按 [CI 配置](../../../.github/workflows/ci.yml) 与实际发布流程运行验证，并记录 Node、npm 与运行环境。发布前的本地验证可以用当前安装的 Node，但 CI 承诺的是 Ubuntu 与 Windows 上的 Node 22 和 24，本地通过不能冒充远端矩阵已通过。

```powershell
npm ci
npm run build
npm run check
npm test
npm run check:client
npm run pack:check
```

这些命令各有边界：`npm run check` 只比较构建产物是否与源码一致，不是 lint；`npm test` 会故意走进失败分支并打印预期错误日志，以退出码和最终失败数为准；`npm run check:client` 只做客户端产物加载烟测，`npm run pack:check` 只解包并加载宿主入口，都不等于真实 DSH 集成测试。再运行 `npm pack --dry-run` 核对清单包含许可证、两份 README、两个构建入口、`module.js`、补丁清单、语言包、图标、包清单与市场索引，且不包含源码或 `.agents`。

版本提交尚未更新市场索引时，`npm run market:check` 预期会因索引缺少新版本而失败，这是中间状态，不能据此推送或声称全部通过。索引更新提交之后，这项必须与其它闸门一起重新通过。任何非预期失败都停止，不把跳过、重试到绿或放宽断言当作修复。

## 提交与对外确认

代理可以做只读调查、在本地准备已获批的发版材料并运行验证，但每次提交、推送、打标签、npm 发布、创建 GitHub Release、更新市场索引与修改 GitHub About 都要分别获得明确确认。最初一句「准备发版」不是这些动作的通用授权。

每次请求确认时先给出待执行的具体命令或提交、将改变的路径、验证结果与仍然存在的风险，然后停下等待。只获批一项就只做一项，不把版本提交的许可复用于 npm 发布，也不把推送主线的许可复用于打标签或创建 Release。版本提交建议沿用 `build: bump the version to <version>`，索引提交建议沿用 `build: list <version> in the market index`，实际提交前以 `git diff --cached` 核对暂存内容。

## npm 发布

版本提交已完成、工作树干净、上述本地验证通过且发布笔记已确认后，才准备 npm 发布。先运行 `npm whoami` 确认是维护者账号，再运行 `npm pack --dry-run` 复核定稿；不得在对话、文件或命令输出中记录密码、令牌或一次性验证码。

向维护者说明版本、提交、验证结果与发布包清单，获得单独确认后才可执行 `npm publish`。登录与 2FA 由维护者本人在可信终端或浏览器完成，代理不得代填验证码。发布命令失败或结果不明时先检查 npm 状态，不盲目重发。

成功条件是新版本已出现在 npm 且 `latest` 指向它：

```powershell
npm view dsh-quick-switcher version dist-tags --json
npm view dsh-quick-switcher time --json
```

从 npm 的真实发布时间读取 `<version>` 对应的 Unix 秒，不取本机时钟或提交时间：

```powershell
node -e "const t=require('child_process').execSync('npm view dsh-quick-switcher time --json',{encoding:'utf8'}); console.log(Math.floor(Date.parse(JSON.parse(t)['<version>'])/1000))"
```

若版本已发布但后续步骤失败，这个版本号就已被占用。不要重发同一版本或自行改标签，停下报告并让维护者决定补丁版本或是否满足紧急撤销条件；`npm unpublish` 是破坏性动作，必须另有明确授权。

## 市场索引

市场索引只在新版本 npm 发布成功后更新，时间戳只取上一步从 npm 读到的真实 Unix 秒。发布前先向维护者说明将要写入的版本、来源、时间戳与风险并获得单独确认，再运行生成器：

```powershell
$env:MARKET_PUBLISH_TIME = "<实际 Unix 秒>"
npm run market
npm run market:check
git diff -- market/index.json
```

`MARKET_PUBLISH_TIME` 是必填项，必须是 npm 实际发布时间对应的 Unix 秒；不要取本机时钟、提交时间或估算值，也不要沿用旧版本时间戳。来源由生成器固定为 npm，不再提供其它来源选项。

检查差异是否满足全部条件：只新增目标版本条目，不覆盖既有版本；旧版本号、顺序、来源类型、时间戳与 git pin 不变；目标来源是 npm；时间戳等于 npm 的实际发布时间；DSH 运行要求与包一致；中英文描述仍包含当前全部对外能力，尤其是上一版之后新增的能力。若生成器因索引已存在目标版本而拒绝，不要修改旧条目、手工编辑索引或绕过校验，停下报告并让维护者按版本规则处理。若未来再次出现来源或描述漂移，例如生成结果写入 git pin、描述模板漏项或改动旧条目，立即停下并另起修复任务，不提交也不手改索引掩盖问题。

生成结果正确后，再次请求提交确认；获批后只暂存并提交 `market/index.json`，不推送。此时重新运行完整验证，包括 `npm run market:check`、`npm test`、`npm run check:client`、`npm run pack:check` 与构建新鲜度检查，并确认工作树干净。

## 推送与发布

最终提交与验证都完成后，先请求推送主线的确认，再执行 `git push origin main`，不使用强制推送。随后等待远端 CI，并核对它运行的提交正是刚推送的 HEAD、结论是成功。

```powershell
git rev-parse HEAD
gh run list --repo AK47are/dsh-quick-switcher --branch main --limit 5 --json databaseId,headSha,status,conclusion,name,url
gh run watch <run-id> --repo AK47are/dsh-quick-switcher --exit-status
```

CI 失败、取消或 SHA 不匹配就停下，不创建标签与 Release。CI 绿灯后，单独请求打标签确认，在最终索引提交上创建带注释的 `v<version>` 标签并只推送该标签：

```powershell
git tag -a v<version> -m "v<version>"
git push origin v<version>
```

标签存在且指向正确提交后，再单独请求创建 Release 确认。确认发布笔记文件、标题与标签，执行：

```powershell
gh release create v<version> --repo AK47are/dsh-quick-switcher --title v<version> --notes-file .agents/release-notes-<version>.md
```

GitHub About 的简介、topics 或主页若需要更新，另行给出拟定值与 `gh repo edit` 或 API 修改，再由维护者确认后执行；这些字段不得提前宣传尚未在 npm 与默认分支公开的功能。任何删除标签、移动公开标签或撤回 Release 的决定都交还维护者，不自动执行。

## 发布后核验

发布完成不代表流程结束。分别从 npm、Git 远端、GitHub API 与市场索引原始 URL 读取公开状态，而不是只看本机命令是否成功。

```powershell
npm view dsh-quick-switcher version dist-tags --json
npm view dsh-quick-switcher@<version> gitHead dist.tarball --json
git ls-remote origin refs/heads/main "refs/tags/v<version>" "refs/tags/v<version>^{}"
gh release view v<version> --repo AK47are/dsh-quick-switcher --json name,tagName,isDraft,isPrerelease,body,url,publishedAt
$index = Invoke-RestMethod "https://raw.githubusercontent.com/AK47are/dsh-quick-switcher/main/market/index.json"
$index.plugins | Where-Object { $_.name -eq "dsh-quick-switcher" } | ForEach-Object { $_.versions | Select-Object -First 3 | ConvertTo-Json -Depth 6 }
```

通过标准是 npm 当前版本与 `latest` 都是目标版本，发布包的 `gitHead` 指向版本提交；远端主线指向最终索引提交，标签解引用后指向同一提交；Release 已发布、不是草稿或预发行，正文与已确认笔记一致；原始市场索引把目标版本列为 npm source、时间戳与实际发布时间一致且旧条目未变。随后核对 GitHub 页面已展示新版本 README、语言切换正常、正文截图可加载，About 若获准更新也已反映新版本，社交预览没有残留旧界面。最后确认本地 `git status` 干净，只报告实际核验过的结果、版本、提交与链接，并单列仍未能验证的边界。

## 失败与回滚

任何一步失败都先停在该步并保留证据，不在后续阶段掩盖前一步的问题。已对外发布的包、标签与 Release 具有公共可见性，回滚不是重跑脚本的默认分支。

1. 索引写错且尚未推送时，修复生成器或输入后重新生成并重跑校验，不提交错误文件
2. 索引已推送但内容有误时，用新的普通提交修正并由维护者决定是否额外 revert；已安装用户不会因索引回退而降级
3. npm 已发布但索引或 CI 失败时，保留已发布版本，不重复发布同一版本号；是否在 npm 允许的窗口内撤回或改发补丁版本由维护者明确决定
4. 标签或 Release 错指、缺正文或状态错误时，先报告正确与现状；删除远端标签、覆盖已有 Release 或强制推送都必须另有明确确认

## 长期维护

本 skill 只固化稳定发布路线与操作纪律，不重复抄写易变的完整功能清单。分发 ADR、CI、版本文件、市场生成器、发布说明结构或 GitHub 展示字段发生变化时同步更新本文件；已修复的已知陷阱及时删去，旧的本机操作单不升级为第二套规范。
