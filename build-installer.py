"""main.js などを 1 枚の Templater テンプレートに詰める（スマホの .obsidian は同期されないため）。
使い方: python build-installer.py → 「お助けを入れる.md」ができる。main.js を直したら毎回やり直す。"""
import base64, json, pathlib
here = pathlib.Path(__file__).parent
names = ["manifest.json", "main.js", "styles.css"]
ver = json.loads((here / "manifest.json").read_text(encoding="utf-8"))["version"]
data = {n: base64.b64encode((here / n).read_bytes()).decode() for n in names}
(here / "お助けを入れる.md").write_text(f"""<%*
// TaskChuteお助け {ver} をこの端末に入れる（入れ直し・更新も同じ）。build-installer.py が作る。手で直さない
const FILES = {json.dumps(data)};
const ID = "taskchute-otasuke";
const dir = `${{app.vault.configDir}}/plugins/${{ID}}`;
try {{
  const disk = app.vault.adapter;
  if (!(await disk.exists(dir))) await disk.mkdir(dir);
  for (const [name, b64] of Object.entries(FILES)) {{
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    await disk.write(`${{dir}}/${{name}}`, new TextDecoder().decode(bytes));
  }}
  if (app.plugins.plugins[ID]) await app.plugins.disablePlugin(ID);
  await app.plugins.loadManifests();
  await app.plugins.enablePluginAndSave(ID);
  new Notice(app.plugins.plugins[ID] ? "🧭 TaskChuteお助け {ver} を入れました" : "🧭 入れましたが、まだ動いていません。Obsidian を開き直して、設定 → コミュニティプラグインで ON にしてください", 10000);
}} catch (e) {{
  new Notice("🧭 入れられませんでした: " + e, 15000);
}}
tR = "";
-%>
""", encoding="utf-8", newline="\n")
print("できた", ver)
