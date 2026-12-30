// M3 状态栏宽度：默认 / 夹取 / 视口上限 / localStorage 解析（保证左栏与舞台留白）。
import test from "node:test";
import assert from "node:assert/strict";
import { RAIL_WIDTH_DEFAULT, RAIL_WIDTH_MIN, RAIL_WIDTH_MAX, clampRailWidth, parseStoredRailWidth, railWidthMaxFor } from "../packages/web/src/rail-width.ts";

test("M3 状态栏宽度 ① 默认 344px、范围 280–680、按视口给舞台留空间，存储值非法回退默认", () => {
  assert.equal(RAIL_WIDTH_DEFAULT, 344);
  assert.equal(railWidthMaxFor(1920), RAIL_WIDTH_MAX);
  assert.equal(railWidthMaxFor(1440), 606);
  assert.equal(railWidthMaxFor(1241), 407);
  assert.equal(clampRailWidth(9999, 1440), 606);
  assert.equal(clampRailWidth(100, 1440), RAIL_WIDTH_MIN);
  assert.equal(clampRailWidth(400, 1920), 400);
  assert.equal(clampRailWidth(Number.NaN, 1440), RAIL_WIDTH_DEFAULT);
  assert.equal(clampRailWidth(120, 1241), RAIL_WIDTH_MIN);
  assert.equal(parseStoredRailWidth(null), RAIL_WIDTH_DEFAULT);
  assert.equal(parseStoredRailWidth(""), RAIL_WIDTH_DEFAULT);
  assert.equal(parseStoredRailWidth("abc"), RAIL_WIDTH_DEFAULT);
  assert.equal(parseStoredRailWidth("0"), RAIL_WIDTH_DEFAULT);
  assert.equal(parseStoredRailWidth("9999"), RAIL_WIDTH_MAX);
  assert.equal(parseStoredRailWidth("50"), RAIL_WIDTH_MIN);
  assert.equal(parseStoredRailWidth("420.4"), 420);
});
