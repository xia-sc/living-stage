// 回合状态变化面板不再自动弹出：关闭时在回合「状态变化」按钮上显示红点，展开时自动刷新到新回合。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("状态变化面板：关闭只标红点不弹抽屉，展开时自动刷新；入口按钮渲染 unread 红点", () => {
  const app = fs.readFileSync(path.resolve(process.cwd(), "packages/web/src/App.tsx"), "utf8");
  const css = fs.readFileSync(path.resolve(process.cwd(), "packages/web/src/styles.css"), "utf8");
  assert.ok(!/if \(n > 0\) setDrawer\(\{ kind: "diff", turnId: res\.turn\.id \}\)/.test(app), "回合结束不得自动打开 diff 抽屉");
  assert.ok(app.includes("handleTurnDiff(res.turn.id, n)"), "回合结束应走 handleTurnDiff");
  assert.ok(app.includes("drawerRef.current?.kind === \"diff\"") && app.includes("setDrawer({ kind: \"diff\", turnId })"), "抽屉已展开时应自动刷新到新回合");
  assert.ok(app.includes("else if (visibleCount > 0) setUnseenDiffTurnId(turnId)"), "抽屉关闭且有可见变化时只记录未读回合");
  assert.ok(app.includes("openDiffDrawer(turn.id)") && app.includes("function openDiffDrawer"), "点击回合入口时清除红点并打开抽屉");
  assert.ok(app.includes("(unseenDiffTurnId === turn.id ? \" unread\" : \"\")"), "新回合入口按钮带 unread 类");
  assert.ok(/\.turn-diff\.unread::after[^{]*\{[^}]*background:\s*var\(--danger\)/.test(css), "unread 红点样式应使用 danger 色");
});
