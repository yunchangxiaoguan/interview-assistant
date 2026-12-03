# 同学更新手册

全班用同一个入口。浏览和下载源码可以直接打开链接。要报问题或提交代码，登录自己的 GitHub 账号即可。关老师负责合并和发版。[面试助手主仓库](https://github.com/yunchangxiaoguan/interview-assistant)

## 我只想用，或者反馈一个问题

使用老师发的对应系统的 ZIP，完整解压后再启动。换版本前，在旧版点「备份资料」，另存一份。备份涵盖人物、资料和问答，练习历史与服务设置仍在原电脑。新版请解压到新目录，保留旧版供核对。Mac 芯片选择、首次打开和权限见 [Mac 使用说明](MAC.md)。学生日常操作见 [学生使用说明](README-student.md)。

反馈时到 Issues 点 **New issue**。例如写「Mac 上手动问答正常，开始系统声音后电平一直为零」。附系统与芯片、软件版本、点过的按钮、预期和实际结果。用虚构人物和示例题复现。Issue、Fork、PR 和里面的附件都公开，请把真实简历、录音、历史、服务地址中的个人标识与密钥留在自己电脑。

## 我想改一处代码

1. 打开主仓库，点右上角 **Fork → Create fork**。Fork 是你自己账号下的项目副本。只需做一次。看一眼 [后续计划](ROADMAP.md)，在相关 Issue 留一句「我准备改哪一处、怎么验」，避免几个人重复做同一题。
2. 在自己的 Fork 点绿色 **Code**，复制 HTTPS 链接。安装 Git 和 Node.js 24。在准备放代码的目录打开终端，执行下面命令，将「你的账号」替换成实际用户名。

   ```sh
   git clone https://github.com/你的账号/interview-assistant.git
   cd interview-assistant
   git remote add upstream https://github.com/yunchangxiaoguan/interview-assistant.git
   git fetch upstream
   git switch -c fix/question-alias upstream/main
   npm ci
   node node_modules/electron/install.js
   npm test
   npm start
   ```

   Windows PowerShell 如果提示禁止运行 npm 脚本，把命令中的 `npm` 写作 `npm.cmd`。首次安装需要联网。以后做另一项改动时，在工作区干净的情况下重新执行 `git fetch upstream`，从 `upstream/main` 建一个新分支，给它换一个描述本项任务的名字。

3. 先用无密钥的流程认一下界面。在准备页勾「仅手动输入问题」→「前往面试」→「开始面试」，输入「为什么需要混合检索」。中栏应显示「公共题库快答」，引用应是公共题第 22 题。准备资料时使用测试人物。关掉应用后再跑桌面自检。
4. 第一次建议从一条题的口语问法入手。题库在 `common-bank.json`，分流逻辑在 `common-bank.cjs`，例子在 `common-bank.test.cjs`。先用新问法复现，再核对「为什么要重排」「我的项目为什么没用重排」「重排后留几条」分别该走哪条回答路径。第二问需本人项目依据，第三问另有条件。把测试与改动放进同一次提交。其他模块入口见 [开发交接](开发交接.md)。
5. 运行下面的检查。改语音还要跑最后一行。把系统、命令、结果和没测的场景写进 PR。桌面自检使用独立测试资料，语音提交检查使用模拟转写。

   ```sh
   npm test
   node eval-student.cjs --strict
   npm run smoke
   npm exec -- electron . --self-test --submission-check
   ```

6. 先检查差异，只添加本题改过的文件。以下文件名是改公共题时的例子。

   ```sh
   git status --short
   git diff
   git add common-bank.json common-bank.test.cjs
   git diff --cached
   git commit -m "补充重排问题的口语问法及反例"
   git push -u origin fix/question-alias
   ```

7. 在自己的 Fork 点 **Compare & pull request**。目标选 `yunchangxiaoguan/interview-assistant` 的 `main`，来源选自己的改动分支。PR 是把差异交老师核对的请求。写清如何复现、预期、实际结果及测试证据，点击 **Create pull request**。
8. 老师要求修改时，继续在原分支改、测试、提交、`git push`。同一个 PR 会更新。遇到冲突，先保存并提交自己的工作，再 `git fetch upstream`、`git merge upstream/main`，在编辑器逐处核对冲突，测试后推回自己的分支。需要撤销这次未完成的合并时用 `git merge --abort`。

## 什么时候同学们能用到我的改动

检查全绿后，关老师在最新提交上走一遍你写的场景，核对人物隔离、问答来源及相关平台，再决定是否批准和合并。有新的提交，需重新审核。合并之后，老师决定何时发布可运行包。全班以老师标明版本和平台的包为准。日常参与无需加入主仓库的协作者名单。
