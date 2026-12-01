// Run in frontend: node check-editor-audit.cjs (installed dependencies only).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const source = fs.readFileSync('src/components/AdminUserAudit.tsx', 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
} }).outputText;
const exported = {};
vm.runInNewContext(compiled, { exports: exported, require: name => name === '../api' ? { apiAdmin: {} } : require(name) });
const html = renderToStaticMarkup(React.createElement(exported.AdminUserAudit, {
  user: { id: 2, username: 'synthetic-user', role: 'user', is_banned: 0 }, onClose() {}, onChanged() {},
}));
for (const label of ['AI 聊天记录', '登录 IP 与历史', '图片巡检', '视频巡检']) assert.ok(html.includes(label), label);
assert.ok(!html.includes('>0<div'), 'SQLite is_banned=0 must not render a stray zero');
assert.ok(source.includes("user_id: user.id, type: tab === 'images' ? 'image' : 'video'"));
assert.ok(source.includes('page: tPage, page_size: 12'));
assert.ok(source.includes('if (alive) setTasks(data)'));
const nav = fs.readFileSync('src/components/Navbar.tsx', 'utf8');
assert.ok(nav.includes("onTabChange('editor')") && nav.includes("onTabChange('video')"));
assert.ok(!nav.includes("onTabChange('product')"));
console.log('PASS: media audit views and editor navigation');
