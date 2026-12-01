// Run after npm run build: node check-admin-frontend.cjs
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
vm.runInNewContext(compiled, {
  exports: exported,
  require: name => name === '../api' ? { apiAdmin: {} } : require(name),
});
assert.equal(exported.formatAuditTime(null), '尚无记录');
assert.equal(exported.formatAuditTime('invalid'), 'invalid');
assert.equal(exported.formatAuditTime('2026-09-13 01:02:03'), new Date('2026-09-13T01:02:03Z').toLocaleString('zh-CN', {timeZone:'Asia/Shanghai', hour12:false}));
assert.equal(exported.formatAuditTime('2026-09-13T09:02:03+08:00'), new Date('2026-09-13T01:02:03Z').toLocaleString('zh-CN', {timeZone:'Asia/Shanghai', hour12:false}));
const previousTZ = process.env.TZ;
const localTimes = new Set();
for (const zone of ['UTC', 'Asia/Singapore', 'America/Los_Angeles']) {
  process.env.TZ = zone;
  for (const utc of ['2026-01-13T01:02:03Z', '2026-09-13T01:02:03Z']) {
    assert.equal(exported.formatAuditTime(utc.slice(0, -1).replace('T', ' ')), new Date(utc).toLocaleString('zh-CN', {timeZone:'Asia/Shanghai', hour12:false}));
    assert.equal(exported.formatAuditTime(utc), new Date(utc).toLocaleString('zh-CN', {timeZone:'Asia/Shanghai', hour12:false}));
  }
  const expected = new Date('2026-09-13T01:02:03Z').toLocaleString('zh-CN', {timeZone:'Asia/Shanghai', hour12:false});
  assert.equal(exported.formatAuditTime('2026-09-13 09:02:03+0800'), expected);
  assert.equal(exported.formatAuditTime('2026-09-13T09:02:03+08:00'), expected);
  localTimes.add(expected);
}
assert.equal(localTimes.size, 1, 'Audit timestamps must consistently use the displayed Beijing timezone');
if (previousTZ === undefined) delete process.env.TZ; else process.env.TZ = previousTZ;
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props));
const user = { id: 2, username: '<script>fixture</script>', role: 'user', is_banned: false };
const html = render(exported.AdminUserAudit, { user, onClose() {}, onChanged() {} });
assert.ok(html.includes('AI 聊天记录') && html.includes('登录 IP 与历史') && html.includes('封禁账号'));
assert.ok(html.includes('&lt;script&gt;fixture&lt;/script&gt;') && !html.includes('<script>'));
assert.ok(html.includes('<dialog') && html.includes('aria-label'));
const banned = render(exported.AdminUserAudit, { user: { ...user, is_banned: true, ban_reason: 'fixture' }, onClose() {}, onChanged() {} });
assert.ok(banned.includes('解封账号') && banned.includes('账号已封禁'));
const admin = render(exported.AdminUserAudit, { user: { ...user, role: 'admin' }, onClose() {}, onChanged() {} });
assert.ok(!admin.includes('>封禁账号<'));
const preview = render(exported.AdminReferencePreview, { task: { id: 'test', username: 'synthetic', type: 'video', result_url: 'https://tracker.invalid/' }, onClose() {} });
assert.ok(preview.includes('图生视频参考图') && !preview.includes('tracker.invalid'));
assert.ok(render(exported.AdminAccessPanel).includes('IP 封禁列表'));
assert.ok(render(exported.AdminAccessPanel).includes('已封禁账号'));
assert.ok(source.includes('apiAdmin.setAccountBan(account.id, false)'));
assert.ok(source.includes("u.is_banned && u.role !== 'admin'"));
assert.ok(source.includes('URL.revokeObjectURL') && source.includes('apiAdmin.referenceBlob(task.id)'));
assert.ok(!source.includes('dangerouslySetInnerHTML'));
const panel = fs.readFileSync('src/components/AdminPanel.tsx', 'utf8');
for (const key of ['AdminUserAudit', 'AdminReferencePreview', 'AdminAccessPanel', 'has_reference_image', 'last_login_ip', '查看上传参考图', '聊天 / 登录 / 封禁']) assert.ok(panel.includes(key), key);
for (const item of ['rt', 'item', 'lightboxItem']) assert.ok(panel.includes(`formatAuditTime(${item}.created_at)`));
for (const key of ['text_to_image_model', 'image_to_image_model', '文生图模型', '图生图模型']) assert.ok(panel.includes(key), key);
assert.ok(!panel.includes('force_image_model:'));
const studio = fs.readFileSync('src/components/ImageStudio.tsx', 'utf8');
assert.ok(studio.includes('referenceImage ? imageToImageModel : textToImageModel'));
assert.ok(!studio.includes('当前分辨率') && !studio.includes('currentSizeCalc'));
const editor = fs.readFileSync('src/components/VideoEditor.tsx', 'utf8');
for (const value of ['本地上传视频', 'handleUploadVideo', 'onChange={handleUploadVideo}', '裁切并加入合成轨道']) assert.ok(editor.includes(value), value);
for (const file of ['src/App.tsx', 'src/components/AuthModal.tsx']) assert.ok(fs.readFileSync(file, 'utf8').includes('数据使用说明'));
assert.ok(fs.readFileSync('src/App.tsx', 'utf8').includes('<AdminPanel key={user.id}'));
console.log('PASS: banned-account tab, independent model controls, Beijing timestamps, protected audit views, hidden resolution tag and direct Storyboard upload regression checks.');
