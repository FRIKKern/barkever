import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeHTML, decodeHTMLAttribute } from "entities";
import { SaxesParser } from "saxes";
import { readmeElements, readmeHeadings } from "./check-repo.mjs";

const root = realpathSync(new URL("..", import.meta.url));
const namespace = "http://www.w3.org/2000/svg";
const forbidden = /\b(?:TBD|TODO|FIXME|Claude|GPT\d*|ChatGPT|Gemini|Astra|Opus|Fable|Neon|Codex|Sonnet|Haiku)\b|\/Users\//i;
const elements = new Set("svg title desc style defs g use clipPath pattern path rect circle ellipse line polygon polyline text tspan linearGradient radialGradient stop".split(" "));

function requireThat(condition, message) {
  if (!condition) throw new Error(message);
}

function safeStyle(value) {
  const local = value.replace(/url\(\s*(["']?)(?:#[\w.-]+|data:font\/woff2;base64,[a-zA-Z0-9+/]+=*)\1\s*\)/gi, "");
  requireThat(!/url\s*\(|@import|image-set\s*\(|\\|\/\*|(?:https?:|file:|\/\/)/i.test(local), "external or unsupported SVG resource");
  for (const [_, count] of local.matchAll(/steps\(\s*([^,)]*)/gi)) {
    requireThat(/^[1-9]\d*$/.test(count.trim()), "steps() needs a positive integer");
  }
}

export function checkSvg(xml) {
  requireThat(!/https?:\/\//i.test(xml.replaceAll(namespace, "")), "external URL in SVG");
  const parser = new SaxesParser({ xmlns: true });
  const stack = [];
  const ids = new Set();
  const content = { title: "", desc: "", style: "" };
  parser.on("doctype", () => { throw new Error("SVG doctype"); });
  parser.on("processinginstruction", () => { throw new Error("SVG processing instruction"); });
  parser.on("opentag", ({ name, uri, attributes }) => {
    requireThat(uri === namespace && elements.has(name), "unsupported SVG element " + name);
    if (!stack.length) {
      requireThat(name === "svg" && /^0 0 830 [1-9]\d*$/.test(attributes.viewBox?.value), "expected viewBox 0 0 830 H");
    }
    stack.push(name);
    if (attributes.id) ids.add(attributes.id.value);
    for (const attr of Object.values(attributes)) {
      if (attr.name === "xmlns" && attr.value === namespace) continue;
      requireThat(!attr.prefix && !/^on/i.test(attr.name), "unsafe SVG attribute " + attr.name);
      if (attr.name === "href") requireThat(/^#[\w.-]+$/.test(attr.value), "external SVG reference");
      safeStyle(attr.value);
    }
  });
  parser.on("closetag", () => stack.pop());
  const collect = value => {
    const name = stack.at(-1);
    if (name === "style" || (stack.length === 2 && (name === "title" || name === "desc"))) content[name] += value;
    if (name !== "style") requireThat(!forbidden.test(value), "placeholder, model name or local path in SVG");
  };
  parser.on("text", collect);
  parser.on("cdata", collect);
  parser.write(xml).close();
  requireThat(content.title.trim() && content.desc.trim(), "missing SVG title or description");
  safeStyle(content.style);
  requireThat(/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{\s*\*\s*\{\s*animation\s*:\s*none\s*!important\s*;?\s*\}/i.test(content.style), "missing reduced motion override");
  return ids;
}

function anchors(markdown) {
  const ids = new Set();
  for (const heading of readmeHeadings(markdown)) {
    const text = heading.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/<[^>]+>/g, "");
    const slug = decodeHTML(text).toLowerCase().replace(/[^\p{L}\p{M}\p{N} _-]/gu, "").replaceAll(" ", "-");
    let id = slug;
    for (let n = 1; ids.has(id); n++) id = slug + "-" + n;
    ids.add(id);
  }
  for (const { name, attributes } of readmeElements(markdown)) {
    if (attributes?.has("id")) ids.add(decodeHTMLAttribute(attributes.get("id")));
    if (name === "a" && attributes?.has("name")) ids.add(decodeHTMLAttribute(attributes.get("name")));
  }
  return ids;
}

export function checkReadme(readme) {
  requireThat(!forbidden.test(readme), "placeholder, model name or local path in README");
  const svgs = new Set();
  const fragments = new Map();
  let picture;
  for (const { name, closing, attributes, targets } of readmeElements(readme)) {
    if (name === "picture") {
      if (closing) {
        requireThat(picture?.dark && picture.light && picture.dark !== picture.light && picture.alt, "picture needs dark and light sources and alt text");
        picture = undefined;
      } else {
        requireThat(!picture, "nested picture");
        picture = {};
      }
    }
    if (picture && !closing && name === "source" && targets.length) {
      const scheme = attributes.get("media")?.match(/prefers-color-scheme:\s*(dark|light)\s*\)/i);
      if (scheme) picture[scheme[1].toLowerCase()] = targets[0];
    }
    if (picture && !closing && name === "img") {
      picture.alt = attributes.get("src")?.trim() && decodeHTMLAttribute(attributes.get("alt") ?? "").trim();
    }
    for (const target of targets) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) {
        requireThat(name === "a" && /^(https?:|mailto:)/i.test(target), "expected a local image or web link");
        continue;
      }
      const local = name === "a" && target.startsWith("#");
      const path = local ? "README.md" : decodeURIComponent(target.split(/[?#]/, 1)[0]).replace(/^\//, "");
      requireThat(path && !path.split("/").includes(".."), "invalid relative path " + target);
      const file = realpathSync(resolve(root, path));
      const rel = relative(root, file);
      requireThat(rel !== ".." && !rel.startsWith(".." + sep), "link leaves the repository");
      requireThat(name === "a" || statSync(file).isFile(), "expected an image file at " + path);
      if (/\.svg$/i.test(path)) svgs.add(rel);
      const hash = target.indexOf("#");
      if ((name === "a" || svgs.has(rel)) && hash >= 0 && hash < target.length - 1) {
        if (!fragments.has(rel)) fragments.set(rel, []);
        fragments.get(rel).push({ target, id: decodeURIComponent(target.slice(hash + 1)) });
      }
    }
  }
  requireThat(!picture, "unclosed picture");
  for (const path of new Set([...svgs, ...fragments.keys()])) {
    const body = path === "README.md" ? readme : readFileSync(resolve(root, path), "utf8");
    try {
      const ids = svgs.has(path) ? checkSvg(body) : anchors(body);
      for (const { target, id } of fragments.get(path) ?? []) requireThat(ids.has(id), "missing anchor " + target);
    } catch (error) { throw new Error(path + " — " + error.message); }
  }
  return svgs;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    execFileSync(process.execPath, ["scripts/generate-hero.mjs", "--check"], { cwd: root, stdio: "inherit" });
    const svgs = checkReadme(readFileSync(resolve(root, "README.md"), "utf8"));
    for (const hero of ["hero.svg", "brand/hero-light.svg", "brand/hero-dark.svg"]) {
      requireThat(svgs.has("docs/images/" + hero), "missing README hero " + hero);
    }
    console.log(`README links and ${svgs.size} SVGs passed`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
