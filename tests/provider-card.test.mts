// 设置弹层供应商卡片：id 与 protocol 相同时不重复展示（避免默认供应商出现两个 openai-compatible）。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("供应商卡片：id 与 protocol 相同时只显示一个 code", () => {
  const app = fs.readFileSync(path.resolve(process.cwd(), "packages/web/src/App.tsx"), "utf8");
  assert.ok(app.includes("{p.protocol !== p.id ? <code>{p.protocol}</code> : null}"), "protocol 与 id 相同时不重复显示");
  assert.ok(!app.includes("<code>{p.id}</code><code>{p.protocol}</code>"), "不得同时渲染两个相同 code");
});

test("供应商创建：统一入口选择协议 + 勾选启用模型（不再按协议分按钮创建）", () => {
  const app = fs.readFileSync(path.resolve(process.cwd(), "packages/web/src/App.tsx"), "utf8");
  assert.ok(!app.includes('addProvider("openai-compatible")') && !app.includes('addProvider("openai-responses")') && !app.includes('addProvider("anthropic")') && !app.includes('addProvider("gemini")'), "不再按协议分别创建供应商");
  assert.ok(!app.includes("新增 Responses 供应商") && !app.includes("新增 Anthropic 供应商") && !app.includes("新增 Gemini 供应商"), "不再显示按协议命名的创建按钮");
  assert.ok(app.includes("openCreateProvider") && app.includes('__t("新增供应商")'), "单入口新增供应商");
  assert.ok(app.includes("changeDraftProtocol") && app.includes("PROVIDER_PROTOCOLS.map"), "创建时可选择协议");
  assert.ok(app.includes("ProviderModelSelector") && app.includes("draftAvailableModels") && app.includes("选择启用的模型"), "创建/编辑时可选择启用模型");
  assert.ok(app.includes("testDraftProvider") && app.includes("测试连接并获取模型"), "创建时可测试连接获取模型列表");
  assert.ok(app.includes("defaultModels: models.length ? models : undefined"), "启用模型写入供应商 defaultModels");
  assert.ok(app.includes('const enabled = providers.find(p => p.id === providerId)?.defaultModels || [];') && app.includes("if (enabled.length) return suggestedModels([cur, ...enabled]);"), "模型档位优先使用启用模型");
  const server = fs.readFileSync(path.resolve(process.cwd(), "packages/server/src/server.ts"), "utf8");
  assert.ok(server.includes('["openai-compatible", "openai-responses", "anthropic", "gemini"]'), "连接测试路由允许创建时选择的新协议（含 openai-responses）");
  const saveStart = app.indexOf("async function save()");
  const saveEnd = app.indexOf("async function test(", saveStart);
  const saveBody = app.slice(saveStart, saveEnd > saveStart ? saveEnd : saveStart + 2500);
  assert.ok(saveBody.includes('showToast(__t("模型配置已保存到本机"))'), "保存成功后弹出提示");
  assert.ok(!saveBody.includes("onClose()"), "设置保存后不关闭弹框");
  assert.ok(app.includes('const providerInUse =') && app.includes("该供应商仍有模型档位在使用，无法删除"), "删除供应商前检查模型档位占用");
  assert.ok(app.includes("disabled={providerInUse(p.id)}") && app.includes('__t("使用中")'), "被模型档位使用的供应商删除按钮禁用并显示使用中");
  const personaStart = app.indexOf("async function savePersona()");
  const personaEnd = app.indexOf("const tabBtn", personaStart);
  const personaBody = app.slice(personaStart, personaEnd > personaStart ? personaEnd : personaStart + 1500);
  assert.ok(personaBody.includes('__t("用户档案已保存（跨剧本共用；导出剧本包会携带）")'), "用户档案保存成功提示");
  assert.ok(!personaBody.includes("onClose()"), "保存用户档案后不关闭弹框");
});
