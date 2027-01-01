// 已重新生成的旧版本回合折叠显示，并统一「重新生成」文案（不再误以为旧版本进入上下文）。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("已重新生成回合：默认折叠、标注不进入上下文、可展开；文案使用「重新生成」", () => {
  const app = fs.readFileSync(path.resolve(process.cwd(), "packages/web/src/App.tsx"), "utf8");
  const manage = fs.readFileSync(path.resolve(process.cwd(), "packages/web/src/manage.tsx"), "utf8");
  const css = fs.readFileSync(path.resolve(process.cwd(), "packages/web/src/styles.css"), "utf8");
  assert.ok(app.includes("const isReplaced = status === \"replaced\""), "应识别 replaced 状态");
  assert.ok(app.includes("const collapsed = isReplaced && !expandedReplaced[turn.id]"), "旧版本应默认折叠（展开表为空）");
  assert.ok(app.includes("replaced-turn") && app.includes("is-collapsed"), "折叠状态挂到回合 article");
  assert.ok(app.includes("已重新生成（旧版本）"), "状态文案补上「新」字");
  assert.ok(app.includes("不进入上下文"), "明确标注旧版本不进入上下文");
  assert.ok(app.includes("展开旧版本") && app.includes("收起旧版本"), "提供展开 / 收起切换");
  assert.ok(app.includes("重新生成上回合"), "快捷按钮文案补上「新」字");
  assert.ok(manage.includes("重新生成上回合") && manage.includes("重新生成完成，但本轮未通过校验"), "弹层与提示文案同步");
  assert.ok(!app.includes("已重生成") && !app.includes("重生成上回合") && !manage.includes("重生成上回合"), "不得残留旧措辞");
  assert.ok(/\.turn\.replaced-turn\.is-collapsed/.test(css), "折叠样式存在");
});
