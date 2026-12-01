// dsh-commit 离线回归：list 槽位落座 + 点击把指令交给输入栏并提交 + 失败可见。
//
// 跑法：node test/offline-regression.mjs
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createChecker, createSlotsCore, loadClientPlugin, makeSlots, mount } from "./harness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const plugin = loadClientPlugin(path.join(here, "..", "lib", "client.js"));
const { check, report } = createChecker();

/** 只声明本插件要用的那一个 list 槽位。 */
function declareComposerLeft(core) {
  core.register({
    name: "root",
    children: {
      "conversation.input.left": { kind: "list", scope: "session" }
    }
  }, "ROOT");
}

/**
 * 造一个可交互的夹具。
 *
 * @param draft - 点击前输入框里的草稿，默认空。
 * @param inputActions - 自定义的输入栏动作面；传 null 表示宿主没提供（验证失败提示）。
 */
function mountButton({ draft = "", inputActions, sessionId = "session-1", locked = false } = {}) {
  const core = createSlotsCore();
  declareComposerLeft(core);
  const written = [];
  const submitted = [];
  const ctx = { slots: makeSlots(core) };
  plugin.apply(ctx);

  const entry = core.entries("conversation.input.left")[0];
  const actions = inputActions === undefined
    ? {
      setDraft: (text) => { written.push(text); },
      submit: () => { submitted.push(written[written.length - 1]); }
    }
    : inputActions;
  const props = () => ({
    sessionId,
    locked,
    useInput: (selector) => selector({ draft }),
    inputActions: actions
  });

  const fixture = mount(plugin.react, entry.component, props());
  const button = () => fixture.element.children[0];
  /* 徽标是条件渲染的兄弟节点（失败徽标在前、已填入在后），按 role=status 找。 */
  const badge = () => {
    const node = (fixture.element.children || []).slice(1)
      .find((child) => child && typeof child === "object" && child.props && child.props.role === "status");
    return node ? node.children[0] : null;
  };

  return {
    core,
    entry,
    get written() { return written; },
    get submitted() { return submitted; },
    get disabled() { return button().props.disabled === true; },
    get label() { return button().children[1].children[0]; },
    get title() { return button().props.title; },
    get badge() { return badge(); },
    click() {
      button().props.onClick();
      fixture.setProps({});
    },
    rerender() { fixture.setProps({}); }
  };
}

// ── 1. 依赖面 ──
{
  console.log("\n1. 依赖面");
  check("inject = [slots]（不依赖 remote）", JSON.stringify(plugin.inject) === JSON.stringify(["slots"]));
}

// ── 2. 落在输入栏左侧的 list 槽位 ──
{
  console.log("\n2. 槽位落座");
  const fixture = mountButton();
  check("conversation.input.left 上注册了一个条目", fixture.core.entries("conversation.input.left").length === 1);
  check("id = dsh-commit", fixture.entry.options.id === "dsh-commit");
  check("label = 提交", fixture.entry.options.label === "提交");
  check("kind 是 list（不是影子替换）", fixture.core.spec("conversation.input.left").kind === "list");
  check("两次 apply 不会抛错（重复挂载安全）", (() => {
    try {
      plugin.apply({ slots: makeSlots(createSlotsCore()) });
      return true;
    } catch (error) {
      return false;
    }
  })());
  check("样式已注入", plugin.__styleText().includes(".dsc-btn"));
}

// ── 3. 空草稿时：填入 → 提交（等价于按回车） ──
{
  console.log("\n3. 点击 = 填入并提交");
  const fixture = mountButton();
  check("初始可点击", fixture.disabled === false);
  check("按钮文案 = 提交", fixture.label === "提交");
  fixture.click();
  check("setDraft 调用了一次", fixture.written.length === 1);
  check("submit 调用了一次", fixture.submitted.length === 1);
  check("提交的正是刚填进去的指令", fixture.submitted[0] === fixture.written[0]);
  check("成功时不显示任何徽标", fixture.badge === null);
  check("title 是功能说明", String(fixture.title).includes("提交"));
}

// ── 4. 指令内容覆盖全部约定 ──
{
  console.log("\n4. 指令内容");
  const fixture = mountButton();
  fixture.click();
  const text = fixture.written[0] ?? "";
  const must = [
    ["先探测 Git", "git rev-parse --is-inside-work-tree"],
    ["再探测 SVN", "svn info"],
    ["两都不是就只回一句", "当前项目不是 Git 也不是 SVN 仓库，没有执行任何操作"],
    ["干净时只回一句", "当前没有未提交的改动"],
    ["全部改动一起暂存", "git add -A"],
    ["中文单行 ≤50 字", "不超过 50 字"],
    ["不加前缀", "feat:/fix:"],
    ["自动推送", "git push -u origin HEAD"],
    ["推不动先拉再推", "git pull --rebase"],
    ["冲突就 abort", "git rebase --abort"],
    ["沙箱阻拦时提权重试", "danger-full-access"],
    ["SVN 未版本化先 add", "svn add"],
    ["SVN 过期先 update", "svn --non-interactive update"],
    ["SVN 绝不 revert", "绝不 `svn revert`"],
    ["SVN commit 直接进服务器", "svn --non-interactive commit"],
    ["git 不卡凭据输入", "GIT_TERMINAL_PROMPT=0"],
    ["SVN 汇报用 last-changed-rev", "svn info --show-item last-changed-rev"],
    ["最后一行汇报", "只用一行汇报结果"],
    ["不做敏感文件检查", "不要做敏感文件检查"]
  ];
  for (const [label, needle] of must) check(`提到：${label}`, text.includes(needle));
  check("指令里不含占位符残留", !/TODO|<[a-z-]+>/.test(text.replace("<当前分支名>", "")));
}

// ── 5. 草稿里有内容时不覆盖、不代发 ──
{
  console.log("\n5. 有草稿时的行为");
  const fixture = mountButton({ draft: "我自己写了一半的话" });
  fixture.click();
  check("setDraft 调用了一次", fixture.written.length === 1);
  check("原草稿保留在最前面", String(fixture.written[0]).startsWith("我自己写了一半的话"));
  check("指令被追加进去", String(fixture.written[0]).includes("一键提交"));
  check("没有代为提交", fixture.submitted.length === 0);
  check("显示「已填入」提示", fixture.badge === "已填入");
  check("title 提示按回车发送", String(fixture.title).includes("按回车发送"));
}

// ── 6. 连点不会重复提交 ──
{
  console.log("\n6. 连点");
  const fixture = mountButton();
  fixture.click();
  fixture.click();
  check("每点一次提交一次（无内部状态卡顿）", fixture.submitted.length === 2);
  check("每次提交的内容都是完整指令", fixture.written.every((text) => String(text).includes("一键提交")));
}

// ── 7. 输入栏没给动作面时失败可见 ──
{
  console.log("\n7. 失败提示");
  const missing = mountButton({ inputActions: null });
  missing.click();
  check("显示「失败」徽标", String(missing.badge).startsWith("失败"));
  check("title 带真实原因", String(missing.title).includes("inputActions"));
  check("没有发出任何提交", missing.submitted.length === 0);
  check("失败后按钮仍可再试", missing.disabled === false);

  const noSubmit = mountButton({ inputActions: { setDraft: () => {} } });
  noSubmit.click();
  check("缺 submit 时也报失败", String(noSubmit.badge).startsWith("失败"));
  check("缺 submit 时 title 说明原因", String(noSubmit.title).includes("submit"));
}

// ── 8. setDraft/submit 抛错时不炸掉 UI ──
{
  console.log("\n8. 动作面抛错");
  const fixture = mountButton({
    inputActions: {
      setDraft: () => { throw new Error("editor is read-only"); },
      submit: () => {}
    }
  });
  check("点击不抛异常", (() => {
    try {
      fixture.click();
      return true;
    } catch (error) {
      return false;
    }
  })());
  check("错误显示在徽标上", String(fixture.badge).startsWith("失败"));
  check("title 带异常信息", String(fixture.title).includes("read-only"));
}

// ── 9. 没有会话 / 被锁定时不可点 ──
{
  console.log("\n9. 不可点状态");
  const noSession = mountButton({ sessionId: null });
  check("没有 sessionId 时禁用", noSession.disabled === true);
  noSession.click();
  check("没有 sessionId 时点击不写入草稿", noSession.written.length === 0);

  const locked = mountButton({ locked: true });
  check("locked 时禁用", locked.disabled === true);
  locked.click();
  check("locked 时点击不写入草稿", locked.written.length === 0);
}

// ── 10. 宿主侧入口 ──
{
  console.log("\n10. 宿主半入口");
  const host = await import(pathToFileURL(path.join(here, "..", "lib", "index.js")).href);
  check("导出 name", host.name === "dsh-commit");
  check("不注入任何宿主能力", Array.isArray(host.inject) && host.inject.length === 0);
  check("apply 可调用且不抛错", (() => {
    try {
      host.apply();
      return true;
    } catch (error) {
      return false;
    }
  })());
}

report();
