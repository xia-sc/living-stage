// 对话框 / 抽屉不再因点击背后遮罩而关闭，避免误触；仍需通过关闭按钮或 Esc 关闭。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("遮罩防误触：所有 dialog / 自定义 ws-overlay 与抽屉不响应点击背后遮罩关闭", () => {
  const app = fs.readFileSync(path.resolve(process.cwd(), "packages/web/src/App.tsx"), "utf8");
  const manage = fs.readFileSync(path.resolve(process.cwd(), "packages/web/src/manage.tsx"), "utf8");
  const workshop = fs.readFileSync(path.resolve(process.cwd(), "packages/web/src/workshop.tsx"), "utf8");
  assert.ok(!app.includes("e.target === ref.current"), "App Modal 不应点遮罩关闭");
  assert.ok(!app.includes("e.target === e.currentTarget"), "自定义遮罩（如重新开始确认）不应点遮罩关闭");
  assert.ok(!manage.includes("e.target === ref.current"), "manage Dlg 不应点遮罩关闭");
  assert.ok(!workshop.includes("e.target === e.currentTarget") && !workshop.includes("e.target === ref.current"), "工坊弹层不应点遮罩关闭");
  const scrim = app.slice(app.indexOf("function onScrimClick()"), app.indexOf("function onScrimClick()") + 300);
  assert.ok(scrim.includes("if (drawer) return;"), "抽屉打开时点击遮罩不关闭抽屉");
  assert.ok(!scrim.includes("setDrawer(null)"), "遮罩点击不得关闭抽屉");
  assert.ok(app.includes("onClick={onScrimClick}"), "遮罩仍保留（用于手机导航 / 窄屏右栏）");
  assert.ok(app.includes("onCancel={(e) => { e.preventDefault(); onClose(); }}") && manage.includes("onCancel={(e) => { e.preventDefault(); onClose(); }}"), "Esc 仍可关闭原生对话框");
});
