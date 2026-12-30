// UI i18n：词表完整性 / 占位符一致 / 源码 __t 覆盖 / 手动引用常量覆盖 / 运行时语言切换与插值 / JSX 与 CSS 残留中文扫描。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { t, setLang, getLang, hasEnglish, englishOf } from "../packages/web/src/i18n.ts";
import { EN_MESSAGES } from "../packages/web/src/i18n-en.ts";
import { QUICK_DIRECTIONS, PERFORMANCE_TEMPLATES } from "../packages/web/src/polish.ts";
import { BACKGROUND_PRESETS, AMBIENT_PRESETS } from "../packages/web/src/atmosphere.ts";

test("M3 i18n ① 词表完整性与占位符：英文条目 ≥ 950、非空、占位符一一对应；所有 __t 字面量 key 均有英文；快捷指令 / 演出模板 / 氛围预设 / 模块级映射 / view / 语言切换 key 覆盖", () => {
  const keys = Object.keys(EN_MESSAGES);
  assert.ok(keys.length >= 950, "英文词表条数应为 " + keys.length);
  for (const [k, v] of Object.entries(EN_MESSAGES)) {
    assert.equal(typeof v, "string", k); assert.ok(v.trim().length > 0, "空译文 / 纯空白译文：" + k);
    const phK = (k.match(/\{\d+\}/g) || []).sort().join(","); const phV = (v.match(/\{\d+\}/g) || []).sort().join(",");
    assert.equal(phV, phK, "占位符应一致：" + k + " => " + v);
    if (/[\u4e00-\u9fff]/.test(v)) assert.ok(["幕", "幕间", "加载幕间…"].includes(k), "不应有未翻译中文：" + k + " => " + v);
  }
  const dir = path.resolve(process.cwd(), "packages/web/src");
  const files = fs.readdirSync(dir).filter(f => (f.endsWith(".ts") || f.endsWith(".tsx")) && !["i18n.ts", "i18n-en.ts", "polish.ts", "atmosphere.ts", "ambient.ts"].includes(f));
  const missing: string[] = []; let literalCount = 0;
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), "utf8"); const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, f.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "__t") { const a = node.arguments[0]; if (a && (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a))) { literalCount++; if (!hasEnglish(a.text)) missing.push(f + ": " + a.text); } }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  assert.ok(literalCount > 800, "源码 __t 字面量调用数：" + literalCount);
  assert.deepEqual(missing, [], "所有 __t 字面量 key 都应有英文：\n" + missing.slice(0, 20).join("\n"));
  for (const q of QUICK_DIRECTIONS) { assert.ok(hasEnglish(q.label), "快捷指令标签：" + q.label); assert.ok(hasEnglish(q.text), "快捷指令文案：" + q.text); }
  for (const tpl of PERFORMANCE_TEMPLATES) { for (const v of [tpl.label, tpl.hint, tpl.style, tpl.narratorTone]) assert.ok(hasEnglish(v), "演出模板字段缺英文：" + v); }
  for (const p of BACKGROUND_PRESETS) assert.ok(hasEnglish(p.label), "背景预设：" + p.label);
  for (const p of AMBIENT_PRESETS) assert.ok(hasEnglish(p.label), "环境音预设：" + p.label);
  for (const k of ["你", "场记", "对{0}的信任（{1} → {2}）", "切换界面语言", "界面语言", "切换界面语言只影响界面标签与提示；剧本内容、AI 输出与后端错误消息保持原文。设置保存在本机浏览器。", "主演", "常驻", "章节", "场次", "正常", "受伤", "昏迷", "死亡", "失踪", "已归档", "未在场", "计划中", "情绪", "位置", "状态", "得知事实", "遗忘事实", "新增事实", "线索", "新增目标", "移除目标", "状况", "移除状况", "携带", "移除物品", "关系", "新人物", "删除事实", "解除状况", "物品", "删除线索", "引入人物", "提升为章节", "提升为常驻", "提升为主演", "证据：", "必带", "不可撤销", "该操作不可撤销", "JSON（CCv3）", "PNG（ccv3）", "CHARX（CCv3）"]) assert.ok(hasEnglish(k), "手动引用 key 缺英文：" + k);
});

test("M3 i18n ② t()/语言切换：默认中文与占位符插值；英文查表 + 保留 / 替换占位符、前置 / 尾随空格与冒号空格；未知 key 回退原文；切回中文；空译条目不回退", () => {
  setLang("zh"); assert.equal(getLang(), "zh");
  assert.equal(t("保存"), "保存");
  assert.equal(t("对{0}的信任（{1} → {2}）", ["米拉", "中立", "戒备"]), "对米拉的信任（中立 → 戒备）");
  assert.equal(t("读取设置失败：") + "中文错误", "读取设置失败：中文错误");
  assert.equal(t("环境音：{0}", [t("关")]), "环境音：关");
  setLang("en"); assert.equal(getLang(), "en");
  assert.equal(t("保存"), "Save");
  assert.equal(t("对{0}的信任（{1} → {2}）", ["Mira", "neutral", "wary"]), "Trust in Mira (neutral → wary)");
  assert.equal(t("环境音：{0}", [t("关")]), "Ambient sound: Off");
  assert.equal(t("我 · ") + "雷伊", "Me · 雷伊", "保留尾随空格");
  assert.equal(t("已导入 ") + "X" + t(" · 设定条目 ") + 2 + t(" 条"), "Imported X · lore: 2 entries", "片段拼接");
  assert.equal(t("读取设置失败：") + "server error", "Failed to load settings: server error", "冒号后空格");
  assert.equal(t("第 ") + 2 + "/" + 3 + t(" 次评估"), "# 2/3 evaluation", "评估计数片段");
  assert.equal(t("第 ") + 1 + t(" 块类型"), "# 1 block type", "块序号片段");
  assert.equal(t("不存在的 key"), "不存在的 key", "未知 key 回退中文原文");
  assert.equal(t("对{0}的信任（{1} → {2}）"), "对{0}的信任（{1} → {2}）".replace("对{0}的信任（{1} → {2}）", "Trust in {0} ({1} → {2})"), "无 vars 不替换占位符");
  assert.equal(hasEnglish("幕间"), true); assert.equal(englishOf("幕间"), "幕间", "品牌保留");
  setLang("zh"); assert.equal(getLang(), "zh"); assert.equal(t("保存"), "保存");
});

test("M3 i18n ③ 静态覆盖扩展：JSX 文本/属性无未包裹中文、CSS content 无中文、译文保留首尾换行、无空白译文、显示映射常量只在 __t 内使用", () => {
  const dir = path.resolve(process.cwd(), "packages/web/src");
  const ALLOW_JSX = new Set(["中文"]); // 语言名称固定显示（AGENTS i18n 规矩）
  const files = fs.readdirSync(dir).filter(f => (f.endsWith(".ts") || f.endsWith(".tsx")) && !["i18n.ts", "i18n-en.ts", "sprite.ts"].includes(f));
  const jsxIssues: string[] = [];
  const LABEL_MAPS = new Set(["TIER_LABEL", "ALIVE_LABEL", "NEXT_TIER_SHORT", "LIFECYCLE_LABEL", "KIND_LABEL", "OP_MINI"]);
  const mapIssues: string[] = [];
  const cjk = /[\u4e00-\u9fff]/;
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), "utf8");
    const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, f.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node: ts.Node, inT: boolean): void => {
      let insideT = inT;
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "__t") insideT = true;
      if (ts.isJsxText(node) && cjk.test(node.text) && !insideT) { const txt = node.text.trim(); if (!ALLOW_JSX.has(txt)) { const p = sf.getLineAndCharacterOfPosition(node.getStart()); jsxIssues.push(f + ":" + (p.line + 1) + " JSX 文本未用 __t：" + JSON.stringify(txt)); } }
      if (ts.isJsxAttribute(node) && node.initializer && ts.isStringLiteral(node.initializer) && cjk.test(node.initializer.text) && !insideT) { const p = sf.getLineAndCharacterOfPosition(node.getStart()); jsxIssues.push(f + ":" + (p.line + 1) + " JSX 属性未用 __t：" + JSON.stringify(node.initializer.text)); }
      if ((ts.isElementAccessExpression(node) || ts.isPropertyAccessExpression(node)) && ts.isIdentifier(node.expression) && LABEL_MAPS.has(node.expression.text)) {
        let p: ts.Node | undefined = node.parent;
        while (p && (ts.isElementAccessExpression(p) || ts.isPropertyAccessExpression(p) || ts.isBinaryExpression(p) || ts.isParenthesizedExpression(p) || ts.isConditionalExpression(p))) p = p.parent;
        const wrapped = !!p && ts.isCallExpression(p) && ts.isIdentifier(p.expression) && p.expression.text === "__t";
        if (!wrapped) { const lc = sf.getLineAndCharacterOfPosition(node.getStart()); mapIssues.push(f + ":" + (lc.line + 1) + " 映射常量未用 __t：" + node.getText(sf).slice(0, 80)); }
      }
      ts.forEachChild(node, c => visit(c, insideT));
    };
    visit(sf, false);
  }
  assert.deepEqual(jsxIssues, [], "JSX 文本 / 属性中的中文必须走 __t：\n" + jsxIssues.slice(0, 20).join("\n"));
  assert.deepEqual(mapIssues, [], "显示映射常量必须在 __t(...) 中使用：\n" + mapIssues.slice(0, 20).join("\n"));
  const css = fs.readFileSync(path.join(dir, "styles.css"), "utf8");
  const cssHits = [...css.matchAll(/content:\s*(["'])([^"']*[\u4e00-\u9fff][^"']*)\1/g)].map(m => m[0]);
  assert.deepEqual(cssHits, [], "CSS content 中的中文必须改成 JSX + __t：\n" + cssHits.join("\n"));
  for (const [k, v] of Object.entries(EN_MESSAGES)) {
    assert.ok(v.trim().length > 0, "空译文：" + k);
    const leadK = (k.match(/^\n*/) || [""])[0].length; const leadV = (v.match(/^\n*/) || [""])[0].length;
    const trailK = (k.match(/\n*$/) || [""])[0].length; const trailV = (v.match(/\n*$/) || [""])[0].length;
    assert.equal(leadV, leadK, "译文应保留前导换行（Markdown 块前缀）：" + JSON.stringify(k) + " => " + JSON.stringify(v));
    assert.equal(trailV, trailK, "译文应保留尾随换行：" + JSON.stringify(k) + " => " + JSON.stringify(v));
  }
});