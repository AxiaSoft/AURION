/* The native window may only ask for appearances that exist.
 *
 * The window is built in C#, with no XAML, and its C# cannot be
 * compiled here - CI does that, on Windows. What CI cannot tell us is
 * whether `Theme.Colour(theme, "Ink")` finds anything: a token that is
 * not in the generated dictionary compiles perfectly and throws when
 * the window opens, or worse, quietly paints a panel the wrong colour.
 *
 * So this reads the source of the native window and the surface layer
 * and checks every appearance they name against the dictionaries the
 * stylesheet compiled. It is a cheap check and it runs on every
 * machine, which is exactly what the rest of this migration's
 * verification is not.
 */
const fs = require("node:fs");

let fails = 0;
const ok = (c, m, d) => {
  if (!c) { fails++; console.log("FAIL " + m + (d ? "  — " + d : "")); }
  else console.log("ok   " + m + (d ? "  — " + d : ""));
};

/* Every file of the native window, found rather than listed.
   A list is a thing to forget to add a page to - and the page nobody
   added is the page whose colours and keys were never checked. */
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(dir + "/" + e.name)
    : e.name.endsWith(".cs") ? [dir + "/" + e.name] : []);

const SOURCES = [
  ...walk("native/AurionDesk.App"),
  ...walk("native/AurionDesk.Ui"),
].filter((f) => !f.includes("/obj/") && !f.includes("/bin/"));

const src = SOURCES.map((f) => ({ file: f, text: fs.readFileSync(f, "utf8") }));
const all = src.map((s) => s.text).join("\n");

const dark = fs.readFileSync("installer/window/Theme/Tokens.Dark.xaml", "utf8");
const light = fs.readFileSync("installer/window/Theme/Tokens.Light.xaml", "utf8");
const glass = fs.readFileSync("installer/window/Theme/Glass.xaml", "utf8");

const colourKeys = (xaml) =>
  new Set([...xaml.matchAll(/<Color x:Key="(\w+)Color">/g)].map((m) => m[1]));
const metricKeys = (xaml) =>
  new Set([...xaml.matchAll(/<sys:Double x:Key="(\w+)">/g)].map((m) => m[1]));

const colours = colourKeys(dark);
const metrics = metricKeys(dark);
const recipes = new Set(
  [...metricKeys(glass)]
    .filter((k) => k.endsWith("Blur") && k !== "GlassBaseBlur")
    .map((k) => k.slice(0, -"Blur".length)),
);

/* ------------------------------------------------------------- colours */

{
  const asked = new Set();
  for (const { text } of src) {
    for (const m of text.matchAll(/Colour\(\s*(?:_theme|theme|"[a-z]+")\s*,\s*"(\w+)"\s*\)/g)) {
      asked.add(m[1]);
    }
    /* The shell's own one-argument helper. */
    for (const m of text.matchAll(/(?:^|[^.\w])Colour\("(\w+)"\)/g)) asked.add(m[1]);
    for (const m of text.matchAll(/Brush\(\s*theme\s*,\s*"(\w+)"\s*\)/g)) asked.add(m[1]);
  }
  /* Tokens chosen by a switch - the engine light picks one of three -
     are not written as Colour("Ok") anywhere, so the literals inside
     such an expression are collected too. Without this the one place
     a colour is chosen at runtime is the one place unchecked. */
  for (const m of all.matchAll(/Colour\(\s*\w+\s+switch\s*{([^}]*)}/g)) {
    for (const t of m[1].matchAll(/=>\s*"(\w+)"/g)) asked.add(t[1]);
  }

  const missing = [...asked].filter((k) => !colours.has(k));
  ok(asked.size > 4, "the window really does take its colours from the theme",
    `${asked.size} tokens: ${[...asked].sort().join(", ")}`);
  ok(missing.length === 0,
    "every colour the window asks for exists in the generated dictionary",
    missing.length ? "missing: " + missing.join(", ") : "all found");

  const onlyDark = [...asked].filter((k) => !colourKeys(light).has(k));
  ok(onlyDark.length === 0,
    "and in the light one too, so the window can be switched without a hole in it",
    onlyDark.length ? "missing from light: " + onlyDark.join(", ") : "both themes");
}

/* ------------------------------------------------------------- metrics */

{
  const asked = new Set(
    [...all.matchAll(/Theme\.Metric\([^,]+,\s*"(\w+)"/g)].map((m) => m[1]));
  const missing = [...asked].filter((k) => !metrics.has(k));
  ok(asked.size > 0 && missing.length === 0,
    "every metric it lays itself out with is one the stylesheet defines",
    missing.length ? "missing: " + missing.join(", ") : [...asked].sort().join(", "));
}

/* --------------------------------------------------------------- glass */

{
  const asked = new Set(
    [...all.matchAll(/"(Glass\d+(?:p\d+)?(?:Sat\d+)?)"/g)].map((m) => m[1]));
  const missing = [...asked].filter((k) => !recipes.has(k));
  ok(asked.size >= 3,
    "the window wears the glass, not a flat approximation of it",
    [...asked].sort().join(", "));
  ok(missing.length === 0,
    "and every recipe it names is one the stylesheets actually ask for",
    missing.length ? "missing: " + missing.join(", ") : "all found");
}

/* ------------------------------------------------- nothing hand-picked */

{
  /* A hex colour in this layer is the beginning of the drift the whole
     generated-theme arrangement exists to prevent: the window would
     stop following the stylesheet and nothing in CI would notice. */
  const literals = [];
  for (const { file, text } of src) {
    for (const m of text.matchAll(/#[0-9A-Fa-f]{6,8}\b/g)) {
      const line = text.slice(0, m.index).split("\n").length;
      const body = text.split("\n")[line - 1].trim();
      /* A comment quoting a token is documentation, not a decision. */
      if (body.startsWith("//") || body.startsWith("*") || body.startsWith("/*")) continue;
      literals.push(`${file}:${line}`);
    }
  }
  ok(literals.length === 0,
    "no colour is written by hand in the native window - they all come from the theme",
    literals.length ? literals.join(", ") : "none");

  /* Same argument for the strings a trader reads. */
  const english = [];
  for (const { file, text } of src) {
    for (const m of text.matchAll(/Text\s*=\s*"([^"]{4,})"/g)) {
      if (/^[A-Z]{2,6}$/.test(m[1])) continue;        // AURION, MT5 - names, not prose
      const line = text.slice(0, m.index).split("\n").length;
      english.push(`${file}:${line} ${JSON.stringify(m[1])}`);
    }
  }
  ok(english.length === 0,
    "and no sentence is written in English in it either - the desk speaks three languages",
    english.length ? english.join(" / ") : "none");
}

/* --------------------------------------------- the labels really exist */

{
  const en = JSON.parse(fs.readFileSync("lang/en.json", "utf8"));
  const dotted = [...all.matchAll(/Say\("([\w.]+)"\)/g)].map((m) => m[1]);

  /* The rail builds its keys - Say("nav." + key) - so the list itself
     has to be read, otherwise the one place where a typo is most
     likely is the one place this check cannot see. */
  const navBlock = /NavKeys\s*=\s*{([^}]*)}/.exec(all);
  for (const m of (navBlock ? navBlock[1] : "").matchAll(/"(\w+)"/g)) {
    dotted.push("nav." + m[1]);
  }
  /* Not every key reaches I18n through Say(): a confirmation passes
     its question on to the dialog helper, and that argument is
     exactly the kind of string nobody re-reads. So anything in the
     native sources shaped like a key is required to be one. The
     shape is narrow enough - lower-case, one dot, no slash - that a
     path or a mime type cannot wander in. A library named to
     DllImport is the one thing that does fit the shape - "user32.dll"
     is lower-case with one dot - so file extensions are named out. */
  const notKeys = /\.(dll|exe|json|js|mjs|cjs|xaml|log|txt|ico|png)$/;
  for (const m of all.matchAll(/"([a-z][a-z0-9_]*\.[a-z0-9_]+)"/g)) {
    if (!dotted.includes(m[1]) && !notKeys.test(m[1])) dotted.push(m[1]);
  }

  const missing = dotted.filter((key) =>
    key.split(".").reduce((node, part) => (node ?? {})[part], en) === undefined);
  ok(dotted.length > 5 && missing.length === 0,
    "every label it shows is a key the language packs define",
    missing.length ? "missing: " + missing.join(", ") : `${dotted.length} keys`);
}

/* The window reads its labels off disk, from `lang` beside the
   executable. A publish that does not carry them throws on the first
   label and shows nothing at all - which is how this was found. */
{
  const proj = fs.readFileSync("native/AurionDesk.App/AurionDesk.App.csproj", "utf8");
  const copied = [...proj.matchAll(/<Content\s+Include="([^"]+)"/g)].map((m) => m[1]);
  const wants = ["lang\\*.json", "installer\\window\\Theme\\*.xaml"];
  const absent = wants.filter((w) =>
    !copied.some((c) => c.endsWith(w)) || !/CopyToOutputDirectory="PreserveNewest"/.test(proj));
  ok(absent.length === 0,
    "the published window carries the files it reads off disk at run time",
    absent.length ? "nothing copies " + absent.join(", ") : wants.join(", ") + ", PreserveNewest");
}

/* There is no App.xaml in this window, so the line that every other
   WinUI app gets from its markup has to be written out. Without it a
   templated control has no template and the window dies on the first
   one. */
{
  const app = fs.readFileSync("native/AurionDesk.App/AurionApp.cs", "utf8");
  const loaded = /MergedDictionaries\.Add\(new XamlControlsResources\(\)\)/.test(app);
  ok(loaded, "the window loads the default control styles, which no App.xaml is doing for it",
    loaded ? "XamlControlsResources" : "nothing merges XamlControlsResources");

  /* And the parser has to be able to read the dictionary it is given:
     without a metadata provider the types in it resolve to nothing,
     which reads as a missing resource rather than as a missing
     parser. */
  const asks = /class AurionApp : Application, IXamlMetadataProvider/.test(app)
    && /XamlControlsXamlMetaDataProvider/.test(app);
  ok(asks, "and it can tell the parser what the types in those styles are",
    asks ? "IXamlMetadataProvider" : "the application implements no metadata provider");
}

console.log(fails ? `\nnative shell: ${fails} FAILED` : "\nnative shell: all checks passed");
process.exit(fails ? 1 : 0);
